use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::Path, process::{Command, Stdio}};

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderAccounts {
    #[serde(default)] pub default_accounts: BTreeMap<String, Option<String>>,
    #[serde(default)] pub repositories: BTreeMap<String, BTreeMap<String, Option<String>>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalIdentity {
    pub id: String,
    pub provider: String,
    pub label: String,
    pub connected: bool,
    pub detail: String,
}

fn executable(provider: &str) -> Result<&'static str, String> {
    match provider { "cursor" => Ok("cursor-agent"), "claude" => Ok("claude"), _ => Err("Unknown identity provider".into()) }
}
fn program(root: &Path, provider: &str) -> Result<std::path::PathBuf, String> {
    let tool = executable(provider)?;
    let resolved = if provider == "cursor" { "cursor-agent" } else { tool };
    crate::provider_paths::resolve(root, resolved)?.ok_or_else(|| format!("Install {tool} in provider setup first"))
}
fn probe(root: &Path, provider: &str) -> Result<std::process::Output, String> {
    let exe = executable(provider)?;
    let program = program(root, provider)?;
    if provider == "claude" {
        return Command::new(&program).args(["auth", "status"]).output().map_err(|e| format!("{exe} is unavailable: {e}"));
    }
    let json = Command::new(&program).args(["status", "--format", "json"]).output().map_err(|e| format!("{exe} is unavailable: {e}"))?;
    if serde_json::from_str::<serde_json::Value>(String::from_utf8_lossy(&json.stdout).trim()).is_ok() {
        return Ok(json);
    }
    Command::new(&program).args(["status"]).output().map_err(|e| format!("{exe} is unavailable: {e}"))
}

fn generic_label(provider: &str) -> String {
    format!("{} account", if provider == "cursor" { "Cursor" } else { "Claude" })
}

fn remembered_identity(settings: &ProviderAccounts, provider: &str) -> Option<String> {
    let prefix = format!("{provider}:");
    settings.default_accounts.get(provider).cloned().flatten()
        .filter(|id| id.starts_with(&prefix) && id.len() > prefix.len())
        .or_else(|| settings.repositories.get(provider).and_then(|items| {
            items.values().find_map(|value| value.as_ref().filter(|id| id.starts_with(&prefix) && id.len() > prefix.len()).cloned())
        }))
}

fn identity_from_status(provider: &str, stdout: &str, exit_success: bool, remembered: Option<&str>) -> Option<ExternalIdentity> {
    let detail = stdout.trim();
    let json: serde_json::Value = serde_json::from_str(detail).unwrap_or_default();
    let json_auth = json["isAuthenticated"].as_bool().or_else(|| json["loggedIn"].as_bool());
    let connected = if provider == "claude" {
        json["loggedIn"].as_bool().unwrap_or(false)
    } else if let Some(authenticated) = json_auth {
        authenticated
    } else {
        exit_success && !detail.to_lowercase().contains("not authenticated") && !detail.to_lowercase().contains("not logged in")
    };
    if !connected { return None; }
    let email = json["email"].as_str().or_else(|| json["account"]["email"].as_str())
        .or_else(|| detail.lines().find_map(|line| line.split_whitespace().find(|word| word.contains('@') && word.contains('.'))))
        .map(|value| value.trim_matches(|c: char| c == ',' || c == '"').to_string())
        .filter(|value| value.contains('@') && value.contains('.'));
    let (id, label) = if let Some(email) = email {
        (format!("{provider}:{}", email.to_lowercase()), email)
    } else if let Some(id) = remembered.filter(|id| id.starts_with(&format!("{provider}:")) && id.len() > provider.len() + 1) {
        let rest = &id[provider.len() + 1..];
        let label = if rest.eq_ignore_ascii_case(&generic_label(provider)) { generic_label(provider) } else { rest.to_string() };
        (id.to_string(), label)
    } else {
        let label = generic_label(provider);
        (format!("{provider}:{}", label.to_lowercase()), label)
    };
    Some(ExternalIdentity { id, provider: provider.into(), label, connected: true, detail: detail.to_string() })
}

pub fn same_cli_session(provider: &str, assigned: &str, requested: &str, identities: &[ExternalIdentity]) -> bool {
    if assigned == requested { return true; }
    let prefix = format!("{provider}:");
    let live = identities.iter().filter(|identity| identity.provider == provider && identity.connected).count();
    live == 1
        && assigned.starts_with(&prefix) && assigned.len() > prefix.len()
        && requested.starts_with(&prefix) && requested.len() > prefix.len()
}

fn cursor_rejection_path(root: &Path) -> std::path::PathBuf {
    root.join("cursor-cli-auth-rejected")
}

pub fn cursor_auth_rejected(root: &Path, provider: &str, diagnostic: &str) -> bool {
    if provider != "cursor" || !diagnostic.to_ascii_lowercase().contains("authentication required") {
        return false;
    }
    if let Err(error) = std::fs::write(cursor_rejection_path(root), "") {
        eprintln!("Could not save Cursor CLI authentication status: {error}");
    }
    true
}

pub const CURSOR_RECONNECT: &str = "Cursor CLI authentication required. Reconnect Cursor in Identities.";

fn disconnected_cursor(remembered: Option<&str>, detail: &str) -> ExternalIdentity {
    let id = remembered.unwrap_or("cursor:cursor account");
    let label = if id == "cursor:cursor account" { "Cursor account" } else { &id["cursor:".len()..] };
    ExternalIdentity { id: id.into(), provider: "cursor".into(), label: label.into(), connected: false, detail: detail.into() }
}

fn status(root: &Path, provider: &str) -> Result<Option<ExternalIdentity>, String> {
    let remembered = remembered_identity(&read_assignments(root), provider);
    if provider == "cursor" && cursor_rejection_path(root).exists() {
        return Ok(Some(disconnected_cursor(remembered.as_deref(), CURSOR_RECONNECT)));
    }
    let output = probe(root, provider)?;
    let identity = identity_from_status(provider, &String::from_utf8_lossy(&output.stdout), output.status.success(), remembered.as_deref());
    Ok(identity.or_else(|| {
        (provider == "cursor" && remembered.is_some()).then(|| disconnected_cursor(remembered.as_deref(), "Sign in to the Cursor CLI to use this account."))
    }))
}
pub fn identities(root: &Path) -> Vec<ExternalIdentity> {
    std::thread::scope(|scope| {
        let cursor=scope.spawn(||status(root,"cursor").ok().flatten());
        let claude=scope.spawn(||status(root,"claude").ok().flatten());
        [cursor.join().ok().flatten(),claude.join().ok().flatten()].into_iter().flatten().collect()
    })
}
pub fn login(root: &Path, provider: &str) -> Result<(), String> {
    let exe = executable(provider)?;
    let program = program(root, provider)?;
    let args: &[&str] = if provider == "claude" { &["auth", "login"] } else { &["login"] };
    let mut child = Command::new(&program).args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn()
        .map_err(|e| format!("Could not start {exe} login: {e}"))?;
    let rejection = (provider == "cursor").then(|| cursor_rejection_path(root));
    std::thread::spawn(move || {
        if child.wait().is_ok_and(|status| status.success()) {
            if let Some(path) = rejection {
                let _ = std::fs::remove_file(path);
            }
        }
    });
    Ok(())
}
pub fn logout(root: &Path, provider: &str) -> Result<(), String> {
    let exe = executable(provider)?;
    let program = program(root, provider)?;
    let args: &[&str] = if provider == "claude" { &["auth", "logout"] } else { &["logout"] };
    let output = Command::new(&program).args(args).output().map_err(|e| format!("Could not run {exe} logout: {e}"))?;
    if output.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&output.stderr).to_string()) }
}
fn path(root: &Path) -> std::path::PathBuf {root.join("external-identity-assignments.json")}
fn read_assignments(root: &Path) -> ProviderAccounts {
    if !path(root).exists() { return ProviderAccounts::default(); }
    std::fs::read(path(root)).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}
pub fn settings(root: &Path) -> Result<ProviderAccounts,String> {
    settings_for(root,&identities(root))
}
pub fn settings_for(root:&Path,accounts:&[ExternalIdentity])->Result<ProviderAccounts,String>{
    let mut value:ProviderAccounts=if path(root).exists(){
        serde_json::from_slice(&std::fs::read(path(root)).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?
    }else{ProviderAccounts::default()};
    let mut changed=false;
    for provider in ["cursor","claude"] {
        // Keep the selected identity while Cursor is disconnected so reconnect restores its assignment.
        if provider == "cursor" && accounts.iter().any(|account| account.provider == provider && !account.connected) {
            continue;
        }
        let connected=accounts.iter().filter(|account|account.provider==provider && account.connected).map(|account|account.id.clone()).collect::<Vec<_>>();
        changed|=crate::identity_defaults::reconcile(value.default_accounts.entry(provider.into()).or_default(),&connected);
    }
    if changed {write(root,&value)?;}
    Ok(value)
}
pub fn assign(root: &Path, provider: &str, repository: &str, account: Option<String>, inherit: bool) -> Result<ProviderAccounts,String> {
    executable(provider)?;
    if repository.is_empty() || repository.len()>2000 { return Err("Invalid repository".into()); }
    if let Some(ref id)=account {if !identities(root).iter().any(|item| &item.id==id && item.provider==provider && item.connected) {return Err("Connect this account first".into());}}
    let mut value=settings(root)?;
    if inherit { value.repositories.entry(provider.into()).or_default().remove(repository); }
    else { value.repositories.entry(provider.into()).or_default().insert(repository.into(),account); }
    write(root,&value)?;
    Ok(value)
}
pub fn set_default(root:&Path,provider:&str,account:Option<String>) -> Result<ProviderAccounts,String> {
    executable(provider)?;
    if let Some(ref id)=account {if !identities(root).iter().any(|item| &item.id==id && item.provider==provider && item.connected) {return Err("Connect this account first".into());}}
    store_default(root, provider, account)
}
pub(crate) fn store_default(root:&Path, provider:&str, account:Option<String>) -> Result<ProviderAccounts,String> {
    let mut value=settings(root)?;
    value.default_accounts.insert(provider.into(),account);
    write(root,&value)?;
    Ok(value)
}
fn write(root:&Path,value:&ProviderAccounts)->Result<(),String>{
    let pending=root.join("external-identity-assignments.pending.json");
    std::fs::write(&pending,serde_json::to_vec_pretty(value).map_err(|e|e.to_string())?).map_err(|e|e.to_string())?;
    std::fs::rename(pending,path(root)).map_err(|e|e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn cursor_execution_rejection_overrides_cached_cli_status() {
        let root = tempfile::tempdir().unwrap();
        assert!(!cursor_auth_rejected(root.path(), "cursor", "Request timed out"));
        assert!(!cursor_auth_rejected(root.path(), "claude", "Authentication required"));
        assert!(cursor_auth_rejected(root.path(), "cursor", "Error: Authentication required. Please run 'agent login' first"));
        let account = status(root.path(), "cursor").unwrap().unwrap();
        assert!(!account.connected);
        assert_eq!(account.detail, CURSOR_RECONNECT);
    }

    #[test]
    fn authenticated_cursor_without_email_keeps_the_remembered_account() {
        let stdout = json!({"status":"authenticated","isAuthenticated":true,"message":"Logged in (unable to fetch user details)"}).to_string();
        let identity = identity_from_status("cursor", &stdout, true, Some("cursor:eric.holt.930@gmail.com")).unwrap();
        assert_eq!(identity.id, "cursor:eric.holt.930@gmail.com");
        assert_eq!(identity.label, "eric.holt.930@gmail.com");
    }

    #[test]
    fn email_from_status_replaces_a_placeholder_id() {
        let stdout = json!({"isAuthenticated":true,"email":"eric.holt.930@gmail.com"}).to_string();
        let identity = identity_from_status("cursor", &stdout, true, Some("cursor:cursor account")).unwrap();
        assert_eq!(identity.id, "cursor:eric.holt.930@gmail.com");
    }

    #[test]
    fn missing_user_details_without_memory_use_a_generic_id() {
        let stdout = json!({"isAuthenticated":true,"message":"Logged in (unable to fetch user details)"}).to_string();
        let identity = identity_from_status("cursor", &stdout, true, None).unwrap();
        assert_eq!(identity.id, "cursor:cursor account");
    }

    #[test]
    fn unauthenticated_status_clears_the_identity() {
        let stdout = json!({"isAuthenticated":false,"message":"Not logged in"}).to_string();
        assert!(identity_from_status("cursor", &stdout, true, Some("cursor:eric.holt.930@gmail.com")).is_none());
    }

    #[test]
    fn sole_cli_session_accepts_a_stale_email_alias() {
        let live = ExternalIdentity { id: "cursor:cursor account".into(), provider: "cursor".into(), label: "Cursor account".into(), connected: true, detail: String::new() };
        assert!(same_cli_session("cursor", "cursor:cursor account", "cursor:eric.holt.930@gmail.com", &[live]));
        assert!(!same_cli_session("cursor", "cursor:cursor account", "claude:eric.holt.930@gmail.com", &[
            ExternalIdentity { id: "cursor:cursor account".into(), provider: "cursor".into(), label: "Cursor account".into(), connected: true, detail: String::new() }
        ]));
    }
}
