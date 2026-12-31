//! Project-scoped issue requests and write receipts shared by the desktop and CLI.

use super::{
    atomic, label_path, label_valid, migration_history, resolve_named, scope, settings,
    settings_lock, valid_id, Github, Request, Scope,
};
use crate::db::Database;
use serde_json::{json, Value};
use std::{
    fs,
    hash::{Hash, Hasher},
    path::Path,
};

impl Github {
    fn owns(&self, issue: &Value, label: &str) -> bool {
        scoped(issue, label)
            && !issue["labels"].as_array().is_some_and(|labels| {
                labels.iter().any(|l| {
                    l["name"].as_str().is_some_and(|name| {
                        self.reserved_labels
                            .iter()
                            .any(|other| name.eq_ignore_ascii_case(other))
                    })
                })
            })
    }
}

pub(super) fn scoped(issue: &Value, label: &str) -> bool {
    issue.get("pull_request").is_none()
        && issue["labels"].as_array().is_some_and(|labels| {
            !labels.iter().any(|l| {
                l["name"].as_str().is_some_and(|v| {
                    v.to_ascii_lowercase().starts_with("project:") && !v.eq_ignore_ascii_case(label)
                })
            }) && labels.iter().any(|l| {
                l["name"]
                    .as_str()
                    .is_some_and(|v| v.eq_ignore_ascii_case(label))
            })
        })
}
fn checked_issue(api: &Github, number: u64, label: &str) -> Result<Value, String> {
    if number == 0 {
        return Err("Choose an issue number".into());
    }
    let issue = api.get(&format!("/issues/{number}"), &[])?;
    if !api.owns(&issue, label) {
        return Err("This issue is outside this project's feedback scope".into());
    }
    Ok(issue)
}
fn public_issue(v: &Value) -> Value {
    json!({"number":v["number"],"title":v["title"],"body":v["body"],"state":v["state"],"url":v["html_url"],"createdAt":v["created_at"],"updatedAt":v["updated_at"],"labels":v["labels"].as_array().map(|a|a.iter().filter_map(|l|l["name"].as_str()).collect::<Vec<_>>()).unwrap_or_default()})
}
pub fn execute(
    root: &Path,
    db: &Database,
    id: &str,
    r: Request,
    read_only: bool,
) -> Result<Value, String> {
    // Hold the shared lock through the request so a rename cannot change its scope.
    let _settings_lock = settings_lock(root, false)?;
    if root.join("issue-feedback-migration.json").exists() {
        return Err("A feedback rename is incomplete. Open Feedback settings and retry Save with the same name to resume migration".into());
    }
    let s = scope(root, db, id)?.ok_or("Configure Feedback for this project first")?;
    let mut api = Github::new(&s)?;
    let settings = settings(root)?;
    let mut reserved = Vec::new();
    for project in db.list()? {
        if project.id != id {
            if let Some(other) = resolve_named(
                &settings,
                &project.id,
                project.identity.as_ref().map(|i| i.id.as_str()),
                &project.display_name,
            ) {
                if other.repository.eq_ignore_ascii_case(&s.repository) {
                    reserved.push(other.label);
                }
            }
        }
    }
    if r.labels.iter().any(|label| {
        reserved
            .iter()
            .any(|other| label.eq_ignore_ascii_case(other))
    }) {
        return Err("Another project's scope label cannot be added".into());
    }
    api.reserved_labels = reserved;
    execute_in_scope(root, id, &s, r, read_only, &api)
}
pub(super) fn execute_in_scope(
    root: &Path,
    id: &str,
    s: &Scope,
    r: Request,
    read_only: bool,
    api: &Github,
) -> Result<Value, String> {
    if read_only
        && !matches!(
            r.action.as_str(),
            "list" | "read" | "comments" | "status" | "summary"
        )
    {
        return Err("Analyze mode permits only reading feedback".into());
    }
    if r.body.len() > 60_000 || r.title.len() > 240 {
        return Err("Feedback content exceeds GitHub limits".into());
    }
    if r.action == "status" {
        let info = api.get("", &[])?;
        if info["has_issues"] == false {
            return Err("Enable Issues on the feedback repository".into());
        }
        return Ok(
            json!({"scope":s,"private":info["private"],"canWrite":info["permissions"]["push"]}),
        );
    }
    if r.action == "summary" {
        api.get(&label_path(&s.label), &[])?;
        let search = Github {
            http: api.http.clone(),
            secret: api.secret.clone(),
            base: api
                .base
                .split_once("/repos/")
                .map(|parts| parts.0)
                .unwrap_or(&api.base)
                .into(),
            reserved_labels: Vec::new(),
        };
        let result = search.get(
            "/search/issues",
            &[
                (
                    "q",
                    format!(
                        "repo:{} is:issue is:open label:{}",
                        s.repository,
                        serde_json::to_string(&s.label).unwrap()
                    ),
                ),
                ("per_page", "1".into()),
            ],
        )?;
        if result["incomplete_results"] == true {
            return Err("GitHub issue count is temporarily incomplete; retry later".into());
        }
        let count = result["total_count"]
            .as_u64()
            .ok_or("Invalid GitHub issue count")?;
        return Ok(json!({"openCount":count,"labelConfigured":true}));
    }
    if r.action == "list" {
        let state = if r.state.is_empty() {
            "open"
        } else {
            r.state.as_str()
        };
        if !["open", "closed", "all"].contains(&state) || r.page > 100 {
            return Err("Invalid feedback list parameters".into());
        }
        let values = api.get(
            "/issues",
            &[
                ("labels", s.label.clone()),
                ("state", state.into()),
                ("sort", "updated".into()),
                ("direction", "desc".into()),
                ("per_page", "50".into()),
                ("page", r.page.max(1).to_string()),
            ],
        )?;
        return Ok(Value::Array(
            values
                .as_array()
                .ok_or("Invalid issue list")?
                .iter()
                .filter(|v| api.owns(v, &s.label))
                .map(public_issue)
                .collect(),
        ));
    }
    if r.action == "read" {
        return Ok(public_issue(&checked_issue(&api, r.number, &s.label)?));
    }
    if r.action == "comments" {
        checked_issue(&api, r.number, &s.label)?;
        if r.page > 100 {
            return Err("Invalid comment page".into());
        }
        let rows = api.get(
            &format!("/issues/{}/comments", r.number),
            &[
                ("per_page", "50".into()),
                ("page", r.page.max(1).to_string()),
            ],
        )?;
        return Ok(Value::Array(rows.as_array().ok_or("Invalid comments response")?.iter().map(|c|json!({"id":c["id"],"body":c["body"],"createdAt":c["created_at"],"url":c["html_url"]})).collect()));
    }
    if !matches!(r.action.as_str(), "create" | "comment" | "update") {
        return Err("Unknown feedback action".into());
    }
    if !valid_id(&r.operation_id) {
        return Err(
            "A stable operationId is required for feedback changes; reuse it when retrying".into(),
        );
    }
    if r.action == "create" && r.title.trim().is_empty() {
        return Err("Enter an issue title".into());
    }
    if r.action == "comment" && r.body.trim().is_empty() {
        return Err("Enter a comment".into());
    }
    if !r.state.is_empty() && !["open", "closed"].contains(&r.state.as_str()) {
        return Err("State must be open or closed".into());
    }
    if r.labels.len() > 20
        || r.labels.iter().any(|l| {
            !label_valid(l) || l.starts_with("project:") && !l.eq_ignore_ascii_case(&s.label)
        })
    {
        return Err("Invalid classification label; project scope cannot be changed".into());
    }
    // Serialize cross-process side effects. Receipts contain fingerprints and references, never bodies.
    let dir = root.join("issue-feedback-operations").join(id);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(dir.join("operations.lock"))
        .map_err(|e| e.to_string())?;
    lock.lock().map_err(|e| e.to_string())?;
    let mut hash = std::collections::hash_map::DefaultHasher::new();
    serde_json::to_string(&r).unwrap().hash(&mut hash);
    s.repository.hash(&mut hash);
    s.label.hash(&mut hash);
    let signature = hash.finish().to_string();
    let file = format!("{}.json", r.operation_id);
    if dir.join(&file).exists() {
        let old: Value =
            serde_json::from_slice(&fs::read(dir.join(&file)).map_err(|e| e.to_string())?)
                .map_err(|_| "Cannot read feedback operation receipt")?;
        let old_signature_matches = migration_history(root)?
            .iter()
            .filter(|m| m.project == id && m.repository.eq_ignore_ascii_case(&s.repository))
            .any(|m| {
                let mut hash = std::collections::hash_map::DefaultHasher::new();
                serde_json::to_string(&r).unwrap().hash(&mut hash);
                s.repository.hash(&mut hash);
                m.from.hash(&mut hash);
                old["signature"] == hash.finish().to_string()
            });
        if old["signature"] != signature && !old_signature_matches {
            return Err("This operationId was already used for different feedback input".into());
        }
        if let Some(result) = old.get("result") {
            return Ok(result.clone());
        }
        return Err("Previous feedback write has an uncertain outcome. Inspect GitHub before starting a new operation; this retry will not duplicate it.".into());
    }
    let (method, path, body) = if r.action == "create" {
        let mut labels = r.labels.clone();
        labels.retain(|l| !l.eq_ignore_ascii_case(&s.label));
        labels.push(s.label.clone());
        (
            reqwest::Method::POST,
            "/issues".into(),
            json!({"title":r.title,"body":r.body,"labels":labels}),
        )
    } else {
        let issue = checked_issue(&api, r.number, &s.label)?;
        if r.action == "comment" {
            (
                reqwest::Method::POST,
                format!("/issues/{}/comments", r.number),
                json!({"body":r.body}),
            )
        } else {
            let mut body = json!({});
            if !r.title.is_empty() {
                body["title"] = json!(r.title);
            }
            if !r.body.is_empty() {
                body["body"] = json!(r.body);
            }
            if !r.state.is_empty() {
                body["state"] = json!(r.state);
            }
            if !r.labels.is_empty() {
                let mut labels: Vec<String> = issue["labels"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter_map(|l| l["name"].as_str().map(String::from))
                    .collect();
                for label in &r.labels {
                    if !labels.iter().any(|v| v.eq_ignore_ascii_case(label)) {
                        labels.push(label.clone());
                    }
                }
                body["labels"] = json!(labels);
            }
            if body.as_object().unwrap().is_empty() {
                return Err("No feedback changes supplied".into());
            }
            (
                reqwest::Method::PATCH,
                format!("/issues/{}", r.number),
                body,
            )
        }
    };
    if r.action == "create" {
        let repo = api.get("", &[])?;
        if repo["has_issues"] == false {
            return Err("Enable Issues on the feedback repository".into());
        }
        let label_path = format!(
            "/labels/{}",
            url::form_urlencoded::byte_serialize(s.label.as_bytes()).collect::<String>()
        );
        if let Err(error) = api.get(&label_path, &[]) {
            if !error.contains("HTTP 404") {
                return Err(error);
            }
            api.call(reqwest::Method::POST,"/labels",Some(&json!({"name":s.label,"color":"8b7cf6","description":"Project feedback scope managed by Cerberus"})),&[])?;
        }
    }
    atomic(
        &dir,
        &file,
        &json!({"signature":signature,"state":"pending"}),
    )?;
    let changed = match api.call(method, &path, Some(&body), &[]) {
        Ok(value) => value,
        Err(error) => {
            // Definite validation/auth failures did not create an issue/comment. Keep
            // transport/server/parse failures pending because their outcome is uncertain.
            if [400, 401, 403, 404, 405, 410, 422]
                .iter()
                .any(|code| error.starts_with(&format!("GitHub feedback HTTP {code}.")))
            {
                let _ = fs::remove_file(dir.join(&file));
            }
            return Err(error);
        }
    };
    let result = if r.action == "comment" {
        json!({"number":r.number,"url":changed["html_url"],"commentId":changed["id"]})
    } else {
        public_issue(&changed)
    };
    // Keep only references on disk. Issue bodies stay in GitHub/session memory.
    let receipt = json!({"number":result["number"],"url":result["url"],"commentId":result.get("commentId"),"recorded":true});
    atomic(
        &dir,
        &file,
        &json!({"signature":signature,"result":receipt}),
    )?;
    Ok(result)
}
