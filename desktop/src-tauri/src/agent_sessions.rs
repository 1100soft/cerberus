use crate::{agents::Profile, codex::CodexService};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{io::{BufRead, BufReader}, path::{Path, PathBuf}};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumeTarget { pub session_id: String, pub provider: String, pub source: String }
#[derive(Serialize)]
pub struct ResumeStatus { pub available: bool, pub reason: String }
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRecord { pub session_id: String, pub provider: String, pub profile_id: String, pub repository: PathBuf, pub home: PathBuf }
fn valid_id(id: &str) -> bool { id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric) && id.len() <= 128 && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') }
fn record_path(root: &Path, profile: &str, id: &str) -> Result<PathBuf, String> {
    if !valid_id(profile) || !valid_id(id) { return Err("Invalid session identifier".into()); }
    Ok(root.join("agent-sessions").join(profile).join(format!("{id}.json")))
}
pub fn save(root: &Path, record: &SessionRecord) -> Result<(), String> {
    let path = record_path(root, &record.profile_id, &record.session_id)?;
    std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    let temporary = path.with_extension(format!("{}.pending", uuid::Uuid::new_v4()));
    std::fs::write(&temporary, serde_json::to_vec(record).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    std::fs::rename(temporary, path).map_err(|e| e.to_string())
}
pub fn session_event(text: &str) -> Option<String> {
    let value: Value = serde_json::from_str(text).ok()?;
    let id = if value["type"] == "thread.started" { value["thread_id"].as_str()? }
      else if value["type"] == "system" && value["subtype"] == "init" { value["session_id"].as_str()? }
      else { return None; };
    valid_id(id).then(|| id.to_string())
}
pub fn validate_rollout(file: &Path, id: &str, repository: &Path) -> Result<(), String> {
    let line = BufReader::new(std::fs::File::open(file).map_err(|_| "The stored Codex session is unavailable")?).lines().next().ok_or("Empty Codex session")?.map_err(|e| e.to_string())?;
    let value: Value = serde_json::from_str(&line).map_err(|_| "Unreadable Codex session")?;
    let cwd = value["payload"]["cwd"].as_str().ok_or("The session has no repository location")?;
    if value["type"] != "session_meta" || value["payload"]["id"].as_str() != Some(id) || Path::new(cwd).canonicalize().ok() != Some(repository.canonicalize().map_err(|e| e.to_string())?) {
        return Err("This session does not belong to the selected repository".into());
    }
    Ok(())
}
fn find_rollout(dir: &Path, id: &str, depth: u8) -> Option<PathBuf> {
    if depth == 0 { return None; }
    for entry in std::fs::read_dir(dir).ok()?.flatten() {
        let kind = entry.file_type().ok()?;
        if kind.is_dir() { if let Some(path) = find_rollout(&entry.path(), id, depth-1) { return Some(path); } }
        else if kind.is_file() && entry.file_name().to_string_lossy().ends_with(&format!("{id}.jsonl")) { return Some(entry.path()); }
    }
    None
}
pub fn rollout_path(home:&Path,id:&str,repository:&Path)->Result<PathBuf,String>{
 let file=find_rollout(&home.join("sessions"),id,6).or_else(||find_rollout(&home.join("archived_sessions"),id,6)).ok_or("Stored conversation unavailable")?;
 validate_rollout(&file,id,repository)?;Ok(file)
}
pub fn copy_for_account(source: &Path, destination: &Path, id: &str, repository: &Path) -> Result<(),String> {
    if source == destination { return Ok(()); }
    if let Some(existing)=find_rollout(&destination.join("sessions"),id,6) { return validate_rollout(&existing,id,repository); }
    let file=find_rollout(&source.join("sessions"),id,6).or_else(||find_rollout(&source.join("archived_sessions"),id,6)).ok_or("Stored conversation is unavailable")?;
    validate_rollout(&file,id,repository)?;
    let target=destination.join("sessions").join(file.file_name().ok_or("Invalid session path")?);
    std::fs::create_dir_all(target.parent().unwrap()).map_err(|e|e.to_string())?;
    let temporary=target.with_extension("pending");std::fs::copy(&file,&temporary).map_err(|e|e.to_string())?;
    std::fs::rename(temporary,target).map_err(|e|e.to_string())
}
/// Keep authentication private, but let both clients discover the same history index.
pub fn shared_history_home() -> Result<PathBuf,String> {
    if let Some(path)=std::env::var_os("CODEX_SQLITE_HOME"){return Ok(PathBuf::from(path));}
    codex_home()
}
pub fn codex_home() -> Result<PathBuf,String> {
    if let Some(path)=std::env::var_os("CODEX_HOME"){return Ok(PathBuf::from(path));}
    std::env::var_os(if cfg!(windows){"USERPROFILE"}else{"HOME"}).map(|home|PathBuf::from(home).join(".codex")).ok_or("Cannot find the Codex history folder".into())
}
/// Codex resolves migrated history bases under CODEX_HOME, separately from sqlite_home.
/// Copy only those immutable bases, never the active rollout or account credentials.
pub fn prepare_history_bases(source:&Path,account:&Path,rollout:&Path,repository:&Path)->Result<(),String>{
    if source==account{return Ok(());}
    let mut current=rollout.to_path_buf();
    let mut visited=std::collections::HashSet::new();
    for _ in 0..32 {
        let line=BufReader::new(std::fs::File::open(&current).map_err(|e|e.to_string())?).lines().next().ok_or("Empty Codex history")?.map_err(|e|e.to_string())?;
        let meta:Value=serde_json::from_str(&line).map_err(|e|e.to_string())?;
        let Some(id)=meta["payload"]["history_base"]["thread_id"].as_str() else{return Ok(());};
        if !valid_id(id)||!visited.insert(id.to_owned()){return Err("Invalid Codex history lineage; the original conversation was preserved".into());}
        let base=find_rollout(&source.join("sessions"),id,6).or_else(||find_rollout(&source.join("archived_sessions"),id,6)).ok_or("The original Codex history base is unavailable. Restore its session files before continuing".to_owned())?;
        // Segment filenames use storage IDs; metadata keeps the logical conversation ID.
        let conversation_id = meta["payload"]["id"].as_str().filter(|id| valid_id(id))
            .ok_or("Invalid Codex conversation identity")?;
        validate_rollout(&current, conversation_id, repository)?;
        validate_rollout(&base, conversation_id, repository)?;
        if base==current{return Err("Codex history base points to its active rollout".into());}
        let target=account.join("sessions").join(base.file_name().ok_or("Invalid history base path")?);
        std::fs::create_dir_all(target.parent().unwrap()).map_err(|e|e.to_string())?;
        let temporary=target.with_extension(format!("{}.pending",uuid::Uuid::new_v4()));
        std::fs::copy(&base,&temporary).map_err(|e|e.to_string())?;
        std::fs::rename(temporary,target).map_err(|e|e.to_string())?;
        current=base;
    }
    Err("Codex history lineage is too deep to validate".into())
}
pub fn model_at(file:&Path)->Option<String>{
    let reader=BufReader::new(std::fs::File::open(file).ok()?);
    model_from_lines(reader.lines().map_while(Result::ok))
}
pub fn recorded_model(home: &Path, id: &str) -> Option<String> {
    let file = find_rollout(&home.join("sessions"), id, 6).or_else(|| find_rollout(&home.join("archived_sessions"), id, 6))?;
    let reader = BufReader::new(std::fs::File::open(file).ok()?);
    model_from_lines(reader.lines().map_while(Result::ok))
}
fn model_from_lines(lines: impl Iterator<Item=String>) -> Option<String> {
    let mut first = None; let mut current = None; let mut completed = None;
    for line in lines {
        let Ok(value) = serde_json::from_str::<Value>(&line) else { continue; };
        if value["type"] == "turn_context" {
            if let Some(model) = value["payload"]["model"].as_str().filter(|m| !m.is_empty() && m.len() <= 200 && !m.contains(char::is_control)) {
                current = Some(model.to_string()); if first.is_none() { first = current.clone(); }
            }
        }
        if value["type"] == "event_msg" && value["payload"]["type"] == "task_complete" { completed = current.clone(); }
    }
    completed.or(first)
}
fn cursor_store_in(config: &Path, id: &str) -> Option<PathBuf> {
    for bucket in std::fs::read_dir(config.join("chats")).ok()?.flatten() {
        if !bucket.file_type().ok()?.is_dir() { continue; }
        let file = bucket.path().join(id).join("store.db");
        if file.is_file() { return Some(file); }
    }
    None
}
fn cursor_store(id: &str) -> Option<PathBuf> {
    let config = std::env::var_os("CURSOR_CONFIG_DIR").filter(|value| !value.is_empty()).map(PathBuf::from)
        .or_else(|| std::env::var_os("XDG_CONFIG_HOME").filter(|value| !value.is_empty()).map(|root| PathBuf::from(root).join("cursor")))
        .or_else(|| std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(|root| PathBuf::from(root).join(".cursor")))?;
    cursor_store_in(&config, id)
}
pub fn cursor_session_exists(id: &str) -> bool { valid_id(id) && cursor_store(id).is_some() }
pub fn resolve(root: &Path, profile: &Profile, repository: &Path, target: &ResumeTarget, codex: &CodexService) -> Result<PathBuf, String> {
    if target.provider != profile.provider { return Err("Choose an account for this conversation’s agent to continue it".into()); }
    if target.source != "app" && target.source != "codex-history" { return Err("This Cursor history entry is not a resumable CLI session. Start a new chat with the loaded messages".into()); }
    if !valid_id(&target.session_id) { return Err("This conversation has no resumable CLI session identifier".into()); }
    let repository = repository.canonicalize().map_err(|e| e.to_string())?;
    if target.source == "codex-history" && target.provider == "codex" {
        return codex.resume_home(&repository, &target.session_id);
    }
    if target.source != "app" { return Err("This Cursor history entry is not a resumable CLI session. Start a new chat with the loaded messages".into()); }
    let file = record_path(root, &profile.id, &target.session_id)?;
    let record: SessionRecord = serde_json::from_slice(&std::fs::read(file).map_err(|_| "The saved session is unavailable for this API account")?).map_err(|e| e.to_string())?;
    if record.profile_id != profile.id || record.provider != profile.provider || record.session_id != target.session_id || record.repository != repository { return Err("The session belongs to another account or repository".into()); }
    if profile.provider == "codex" {
        let file = find_rollout(&record.home.join("sessions"), &target.session_id, 6).or_else(|| find_rollout(&record.home.join("archived_sessions"), &target.session_id, 6)).ok_or("The stored Codex session was removed. Start a new chat")?;
        validate_rollout(&file, &target.session_id, &repository)?;
    }
    if profile.provider == "cursor" && cursor_store(&target.session_id).is_none() { return Err("The Cursor CLI session is missing from local storage. Start a new chat".into()); }
    Ok(record.home)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shared_resume_keeps_the_active_rollout_and_credentials_at_their_origin(){
        let dir=tempfile::tempdir().unwrap();let source=dir.path().join("editor");let account=dir.path().join("account");let repo=dir.path().join("repo");std::fs::create_dir_all(source.join("sessions")).unwrap();std::fs::create_dir(&repo).unwrap();
        let base=source.join("sessions/rollout-base123.jsonl");
        std::fs::write(&base,serde_json::json!({"type":"session_meta","payload":{"id":"base123","cwd":repo}}).to_string()).unwrap();
        let active=source.join("sessions/rollout-base123_active123.jsonl");
        let contents=serde_json::json!({"type":"session_meta","payload":{"id":"base123","cwd":repo,"history_mode":"paginated","history_base":{"thread_id":"base123","end_ordinal_exclusive":1}}}).to_string();
        std::fs::write(&active,&contents).unwrap();std::fs::write(source.join("auth.json"),"never copy this").unwrap();
        validate_rollout(&active,"base123",&repo).unwrap();
        prepare_history_bases(&source,&account,&active,&repo).unwrap();
        assert_eq!(std::fs::read(account.join("sessions/rollout-base123.jsonl")).unwrap(),std::fs::read(&base).unwrap());
        assert!(!account.join("sessions/rollout-base123_active123.jsonl").exists());assert!(!account.join("auth.json").exists());
        assert_eq!(std::fs::read_to_string(&active).unwrap(),contents);
        let wrong=dir.path().join("wrong");std::fs::create_dir(&wrong).unwrap();assert!(prepare_history_bases(&source,&account,&active,&wrong).is_err());
    }
    #[test]
    fn paginated_storage_id_is_not_the_conversation_id() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("editor"); let account = dir.path().join("account");
        let repo = dir.path().join("repo");
        std::fs::create_dir_all(source.join("sessions")).unwrap(); std::fs::create_dir(&repo).unwrap();
        let base = source.join("sessions/rollout-conversation_segment1.jsonl");
        let active = source.join("sessions/rollout-conversation_segment2.jsonl");
        let metadata = |id: &str, cwd: &Path| serde_json::json!({"type":"session_meta","payload":{"id":id,"cwd":cwd}});
        std::fs::write(&base, metadata("conversation", &repo).to_string()).unwrap();
        let mut current = metadata("conversation", &repo);
        current["payload"]["history_base"] = serde_json::json!({"thread_id":"segment1"});
        std::fs::write(&active, current.to_string()).unwrap();
        prepare_history_bases(&source, &account, &active, &repo).unwrap();
        assert!(account.join("sessions/rollout-conversation_segment1.jsonl").exists());
        assert!(!account.join("sessions/rollout-conversation_segment2.jsonl").exists());
        std::fs::write(&base, metadata("other-conversation", &repo).to_string()).unwrap();
        assert!(prepare_history_bases(&source, &account, &active, &repo).is_err());
        let other = dir.path().join("other"); std::fs::create_dir(&other).unwrap();
        std::fs::write(&base, metadata("conversation", &other).to_string()).unwrap();
        assert!(prepare_history_bases(&source, &account, &active, &repo).is_err());
    }
    #[test]
    fn model_preserves_last_completed_turn_not_failed_resume_default() {
        let lines = [r#"{"type":"turn_context","payload":{"model":"original-model"}}"#,r#"{"type":"event_msg","payload":{"type":"task_complete"}}"#,r#"{"type":"turn_context","payload":{"model":"wrong-default"}}"#];
        assert_eq!(model_from_lines(lines.into_iter().map(String::from)).as_deref(),Some("original-model"));
    }
    #[test]
    fn session_events_are_validated() {
        assert_eq!(session_event(r#"{"type":"thread.started","thread_id":"abc-123"}"#).as_deref(), Some("abc-123"));
        assert_eq!(session_event(r#"{"type":"system","subtype":"init","session_id":"cursor-123"}"#).as_deref(), Some("cursor-123"));
        assert!(session_event(r#"{"type":"thread.started","thread_id":"../../escape"}"#).is_none());
        assert!(session_event(r#"{"type":"thread.started","thread_id":"--force"}"#).is_none());
        assert!(session_event(r#"{"type":"result","session_id":"not-init"}"#).is_none());
    }
    #[test]
    fn cursor_resume_requires_an_existing_session_store() {
        let config = tempfile::tempdir().unwrap();
        assert!(cursor_store_in(config.path(), "chat123").is_none());
        let dir = config.path().join("chats/workspace-hash/chat123"); std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("store.db"), b"fixture").unwrap();
        assert_eq!(cursor_store_in(config.path(), "chat123"), Some(dir.join("store.db")));
        assert!(cursor_store_in(config.path(), "different-session").is_none());
    }
    #[test]
    fn architect_resume_rejects_a_linked_checkout_of_the_same_project() {
        let root = tempfile::tempdir().unwrap();
        let repository = root.path().join("repository");
        std::fs::create_dir(&repository).unwrap();
        let git = |path: &Path, args: &[&str]| {
            let output = std::process::Command::new("git")
                .current_dir(path)
                .args(args)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            String::from_utf8_lossy(&output.stdout).trim().to_owned()
        };
        git(&repository, &["init", "-q"]);
        git(
            &repository,
            &[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.test",
                "commit",
                "--allow-empty",
                "-m",
                "Approved implementation",
            ],
        );
        let approved = git(&repository, &["rev-parse", "HEAD"]);
        let worktree = root.path().join("automation-checkout");
        git(
            &repository,
            &[
                "worktree",
                "add",
                "--detach",
                worktree.to_str().unwrap(),
                &approved,
            ],
        );
        let home = root.path().join("account-home");
        std::fs::create_dir_all(home.join("sessions")).unwrap();
        std::fs::write(home.join("sessions/rollout-architectfixture.jsonl"),
            serde_json::json!({"type":"session_meta","payload":{"id":"architectfixture","cwd":repository}}).to_string()).unwrap();
        let profile = Profile {
            id: "architectaccount".into(),
            provider: "codex".into(),
            ..Profile::default()
        };
        save(
            root.path(),
            &SessionRecord {
                session_id: "architectfixture".into(),
                provider: "codex".into(),
                profile_id: profile.id.clone(),
                repository: repository.canonicalize().unwrap(),
                home: home.clone(),
            },
        )
        .unwrap();
        let target = ResumeTarget {
            session_id: "architectfixture".into(),
            provider: "codex".into(),
            source: "app".into(),
        };
        let service = CodexService::new(root.path().join("unused"));
        assert_eq!(
            resolve(root.path(), &profile, &repository, &target, &service).unwrap(),
            home
        );
        assert!(resolve(root.path(), &profile, &worktree, &target, &service).is_err());
        assert_eq!(git(&worktree, &["rev-parse", "HEAD"]), approved);
        assert_eq!(git(&repository, &["rev-parse", "HEAD"]), approved);
        assert!(git(&repository, &["status", "--porcelain"]).is_empty());
    }
    #[test]
    fn session_resolution_checks_account_repository_and_rollout() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().join("repo"); std::fs::create_dir(&repo).unwrap();
        let home = dir.path().join("profile-home"); std::fs::create_dir_all(home.join("sessions/2026/09/21")).unwrap();
        let file = home.join("sessions/2026/09/21/rollout-session123.jsonl");
        std::fs::write(&file, serde_json::json!({"type":"session_meta","payload":{"id":"session123","cwd":repo}}).to_string()).unwrap();
        let profile = Profile {id:"profile123".into(),provider:"codex".into(),label:"Work".into(),executable:"codex".into(),..Profile::default()};
        let record = SessionRecord {session_id:"session123".into(),profile_id:profile.id.clone(),provider:"codex".into(),repository:repo.canonicalize().unwrap(),home:home.clone()};
        save(dir.path(), &record).unwrap();
        let target = ResumeTarget {session_id:record.session_id.clone(),provider:"codex".into(),source:"app".into()};
        let codex = CodexService::new(dir.path().join("unused"));
        assert_eq!(resolve(dir.path(), &profile, &repo, &target, &codex).unwrap(),home);
        let other = dir.path().join("other"); std::fs::create_dir(&other).unwrap();
        assert!(resolve(dir.path(), &profile, &other, &target, &codex).is_err());
        let other_profile = Profile {id:"otherprofile".into(),..profile.clone()};
        assert!(resolve(dir.path(), &other_profile, &repo, &target, &codex).is_err());
        let private_home=dir.path().join("private");
        copy_for_account(&home,&private_home,"session123",&repo).unwrap();
        let private_file=private_home.join("sessions/rollout-session123.jsonl");
        assert_eq!(std::fs::read(&file).unwrap(),std::fs::read(&private_file).unwrap());
        let original=std::fs::read_to_string(&file).unwrap();
        std::fs::write(&private_file,format!("{original}\ncontinued")).unwrap();
        copy_for_account(&home,&private_home,"session123",&repo).unwrap();
        assert!(std::fs::read_to_string(&private_file).unwrap().ends_with("continued"));
        assert_eq!(std::fs::read_to_string(&file).unwrap(),original);
        assert!(copy_for_account(&home,&dir.path().join("wrong"),"session123",&other).is_err());
        std::fs::write(&file,serde_json::json!({"type":"session_meta","payload":{"id":"session123","cwd":repo,"history_mode":"paginated"}}).to_string()).unwrap();
        assert_eq!(resolve(dir.path(), &profile, &repo, &target, &codex).unwrap(),home);
        std::fs::remove_file(file).unwrap();
        assert!(resolve(dir.path(), &profile, &repo, &target, &codex).unwrap_err().contains("removed"));
    }
}
