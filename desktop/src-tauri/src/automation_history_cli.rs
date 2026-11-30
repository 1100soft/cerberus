use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Request {
    id: String,
    action: Action,
    automation_id: String,
    repository_id: String,
    run_id: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Action {
    Retry,
    Delete,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

fn queue(root: &Path) -> std::path::PathBuf {
    root.join("automation-history-commands")
}

pub fn pending(root: &Path) -> Result<Option<Request>, String> {
    let dir = queue(root);
    let files = match fs::read_dir(&dir) {
        Ok(files) => files,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    let mut paths: Vec<_> = files
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .collect();
    paths.sort();
    for path in paths {
        let Some(id) = path
            .file_name()
            .and_then(|name| name.to_str())
            .and_then(|name| name.strip_suffix(".request.json"))
            .filter(|id| valid_id(id))
        else {
            continue;
        };
        if !path
            .symlink_metadata()
            .is_ok_and(|metadata| metadata.is_file() && metadata.len() <= 4096)
        {
            continue;
        }
        let claimed = dir.join(format!("{id}.running.json"));
        if fs::rename(&path, &claimed).is_err() {
            continue;
        }
        let request = fs::read(&claimed)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Request>(&bytes).ok());
        if let Some(request) = request.filter(|request| {
            request.id == id
                && valid_id(&request.automation_id)
                && valid_id(&request.repository_id)
                && valid_id(&request.run_id)
        }) {
            return Ok(Some(request));
        }
        finish(root, id, Some("Invalid automation history command"))?;
    }
    Ok(None)
}

pub fn finish(root: &Path, id: &str, error: Option<&str>) -> Result<(), String> {
    if !valid_id(id) {
        return Err("Invalid command ID".into());
    }
    let dir = queue(root);
    let claimed = dir.join(format!("{id}.running.json"));
    if !claimed.is_file() {
        return Err("Command is not running".into());
    }
    let result = serde_json::json!({"id":id,"ok":error.is_none(),"error":error});
    let temporary = dir.join(format!("{id}.result.tmp"));
    fs::write(&temporary, result.to_string()).map_err(|error| error.to_string())?;
    fs::rename(temporary, dir.join(format!("{id}.result.json")))
        .map_err(|error| error.to_string())?;
    fs::remove_file(claimed).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claim_once_and_record_result() {
        let root = tempfile::tempdir().unwrap();
        let dir = queue(root.path());
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("one.request.json"), r#"{"id":"one","action":"delete","automationId":"job","repositoryId":"project","runId":"run"}"#).unwrap();
        assert_eq!(pending(root.path()).unwrap().unwrap().id, "one");
        assert!(pending(root.path()).unwrap().is_none());
        finish(root.path(), "one", None).unwrap();
        assert!(dir.join("one.result.json").is_file());
        assert!(!dir.join("one.running.json").exists());
    }
}
