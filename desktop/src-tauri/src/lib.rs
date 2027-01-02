mod architecture_commit;
mod workflow_config;
mod repository_activity;
mod item_activity;
mod issue_feedback;
#[path = "commands/issue_feedback.rs"]
mod issue_feedback_commands;
pub use issue_feedback::cli_main as issue_feedback_cli_main;
mod feedback;
mod feedback_commands;
mod sender_sync;
pub use feedback::cli_main as feedback_cli_main;
#[doc(hidden)]
pub mod commit_provenance;
pub use commit_provenance::git_proxy_main as tracked_git_main;
mod terminal_text;
mod provider_catalog;
mod provider_paths;
mod agents;
mod subscription_run;
mod chatgpt_accounts;
mod external_identities;
mod identity_defaults;
mod agent_sessions;
mod agent_edits;
mod codex;
mod codex_models;
mod cursor;
mod cursor_editor;
mod cursor_launch;
mod cursor_notifications;
mod agent_activity_watcher;
mod copilot;
mod draft_runs;
mod copilot_history;
mod claude_history;
mod project_checkouts;
mod prompt_delivery;
mod shell_automation;
mod script_runtime;
mod azure;
pub use azure::cli_main as azure_cli_main;
pub use coordination::cli_main as coordination_cli_main;
mod automation_logs;
mod operation_failure;
mod native_delivery;
mod automation_history_cli;
mod coordination;
mod handoffs;
mod repository_watcher;
mod repository_changes;
mod setup_terminal;
mod db;
mod git;
mod github;
mod repository_creation;
mod repository_folder_picker;
mod github_credentials;
mod branch_removal;
mod branch_sync;
mod branch_listing;
mod git_tags;
mod automation_worktrees;
mod conversation_store;
mod awake;
mod models;
mod oauth;

use db::Database;
use git::{canonical_remote, host_type, GitService};
use models::{GithubAuthStatus, GithubDeviceFlow, Identity, ImportResult, Repository, RepositoryUpdate};
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::Arc,
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, State, WindowEvent,
};

struct AppState {
    conversations:Arc<conversation_store::ConversationStore>,
    agents: Arc<agents::Agents>,
    drafts: Arc<draft_runs::DraftRuns>,
    repository_watchers: Arc<repository_watcher::RepositoryWatchers>,
    chatgpt: Arc<chatgpt_accounts::ChatgptAccounts>,
    db: Arc<Database>,
    git: GitService,
    codex: Arc<codex::CodexService>,
    cursor: Arc<cursor::CursorService>,
    setup_terminal: Arc<setup_terminal::SetupTerminal>,
    data_dir: std::path::PathBuf,
}

fn scan(git: &GitService, mut repository: Repository) -> Result<Repository, String> {
    let path = Path::new(&repository.local_path);
    let status = git
        .text(path, &["status", "--porcelain=v2", "--branch"])
        .map_err(|e| e.to_string())?;
    repository.staged_count = 0;
    repository.modified_count = 0;
    repository.untracked_count = 0;
    repository.ahead = 0;
    repository.behind = 0;
    for line in status.lines() {
        if let Some(branch) = line.strip_prefix("# branch.head ") {
            repository.detached = branch == "(detached)";
            repository.branch = (!repository.detached).then(|| branch.to_owned());
        } else if let Some(ab) = line.strip_prefix("# branch.ab ") {
            for part in ab.split_whitespace() {
                if let Some(v) = part.strip_prefix('+') {
                    repository.ahead = v.parse().unwrap_or(0);
                }
                if let Some(v) = part.strip_prefix('-') {
                    repository.behind = v.parse().unwrap_or(0);
                }
            }
        } else if line.starts_with("? ") {
            repository.untracked_count += 1;
        } else if line.starts_with("1 ") || line.starts_with("2 ") || line.starts_with("u ") {
            if let Some(xy) = line.split_whitespace().nth(1) {
                let mut chars = xy.chars();
                if chars.next() != Some('.') {
                    repository.staged_count += 1;
                }
                if chars.next() != Some('.') {
                    repository.modified_count += 1;
                }
            }
        }
    }
    let log = git
        .text(path, &["log", "-1", "--format=%s%x1f%cI"])
        .unwrap_or_default();
    if let Some((summary, date)) = log.split_once('\u{1f}') {
        repository.last_commit_summary = Some(summary.to_owned());
        repository.last_commit_at = Some(date.trim().to_owned());
    }
    if let Some(identity) = &repository.identity {
        let name = git
            .text(path, &["config", "--get", "user.name"])
            .unwrap_or_default();
        let email = git
            .text(path, &["config", "--get", "user.email"])
            .unwrap_or_default();
        repository.identity_mismatch = (!identity.git_name.is_empty() && !name.is_empty() && name != identity.git_name)
            || (!identity.git_email.is_empty() && !email.is_empty() && email != identity.git_email);
    }
    if git.root(path).is_ok() {
        let origin = git.remote_url(path);
        repository.canonical_remote = origin.as_deref().map(canonical_remote);
        repository.host_type = host_type(origin.as_deref()).to_string();
    }
    Ok(repository)
}

#[tauri::command]
async fn provider_setup_status(provider: String, state: State<'_, AppState>) -> Result<Vec<provider_paths::ToolStatus>, String> {
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || provider_paths::status(&root, &provider)).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn set_provider_path(tool: String, path: Option<String>, state: State<'_, AppState>) -> Result<(), String> {
    let (file, _, _) = provider_paths::specification(&tool)?;
    let root = state.data_dir.clone(); let codex = state.codex.clone(); let cursor = state.cursor.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(path) = path {
            if tool == "codex" { codex.configure(Path::new(&path)) }
            else if tool == "cursor" { cursor.configure(Path::new(&path)) }
            else { provider_paths::save(&root, &tool, Path::new(&path)) }
        } else {
            if tool == "codex" { codex.disconnect()?; }
            match std::fs::remove_file(root.join(file)) { Ok(()) => Ok(()), Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()), Err(e) => Err(e.to_string()) }
        }
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn chatgpt_settings(state:State<'_,AppState>)->Result<chatgpt_accounts::AccountSettings,String>{
    let service=state.chatgpt.clone();let agents=state.agents.clone();let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||service.ensure_default(&root,&agents)).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn external_identities(state:State<'_,AppState>) -> Result<Vec<external_identities::ExternalIdentity>, String> {
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||Ok(external_identities::identities(&root))).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn copilot_repository_snapshot(identity_id:String,repository:String,state:State<'_,AppState>) -> Result<Value,String> {
    let data_dir = state.data_dir.clone();
    copilot::repository_snapshot(&data_dir,&identity_id,&repository).await
}
#[tauri::command]
async fn external_identity_snapshot(state:State<'_,AppState>)->Result<Value,String>{
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||{
        let identities=external_identities::identities(&root);
        let settings=external_identities::settings_for(&root,&identities)?;
        Ok(serde_json::json!({"identities":identities,"settings":settings}))
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn external_identity_settings(state:State<'_,AppState>) -> Result<external_identities::ProviderAccounts,String> {
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||external_identities::settings(&root)).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn assign_external_identity(provider:String,repository:String,account:Option<String>,inherit:bool,state:State<'_,AppState>) -> Result<external_identities::ProviderAccounts,String> {
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||external_identities::assign(&root,&provider,&repository,account,inherit)).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn default_external_identity(provider:String,account:Option<String>,state:State<'_,AppState>) -> Result<external_identities::ProviderAccounts,String> {
    let root = state.data_dir.clone();
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if provider != "copilot" {
            return external_identities::set_default(&root, &provider, account);
        }
        if let Some(id) = account.as_deref() {
            if !db.identities()?.iter().any(|identity| identity.id == id && identity.provider_username.is_some() && identity.azure_organization.is_none()) {
                return Err("Select a saved GitHub identity for Copilot.".into());
            }
            oauth::github_token(id)?;
        }
        external_identities::store_default(&root, &provider, account)
    }).await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn login_external_identity(provider:String,state:State<'_,AppState>) -> Result<(),String> {
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||external_identities::login(&root,&provider)).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn logout_external_identity(provider:String,state:State<'_,AppState>) -> Result<(),String> {
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||external_identities::logout(&root,&provider)).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn assign_chatgpt_account(repository:Option<String>,account:Option<String>,inherit:bool,state:State<'_,AppState>)->Result<chatgpt_accounts::AccountSettings,String>{
    let service=state.chatgpt.clone();let agents=state.agents.clone();let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||if inherit {service.inherit(&root,repository.as_deref().ok_or("Repository required")?)}else{service.assign(&root,&agents,repository,account)}).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn begin_chatgpt_login(id:Option<String>,state:State<'_,AppState>)->Result<String,String>{let service=state.chatgpt.clone();let agents=state.agents.clone();let root=state.data_dir.clone();tauri::async_runtime::spawn_blocking(move||service.begin(&root,&agents,id)).await.map_err(|e|e.to_string())?}
#[tauri::command]
async fn poll_chatgpt_login(id:String,state:State<'_,AppState>)->Result<Option<agents::Profile>,String>{let service=state.chatgpt.clone();let agents=state.agents.clone();let root=state.data_dir.clone();tauri::async_runtime::spawn_blocking(move||service.poll(&root,&agents,&id)).await.map_err(|e|e.to_string())?}
#[tauri::command]
async fn cancel_chatgpt_login(id:String,state:State<'_,AppState>)->Result<(),String>{let service=state.chatgpt.clone();tauri::async_runtime::spawn_blocking(move||service.cancel(&id)).await.map_err(|e|e.to_string())?}
#[tauri::command]
async fn disconnect_chatgpt(id:String,state:State<'_,AppState>)->Result<(),String>{let service=state.chatgpt.clone();let agents=state.agents.clone();let root=state.data_dir.clone();tauri::async_runtime::spawn_blocking(move||service.disconnect(&root,&agents,&id)).await.map_err(|e|e.to_string())?}
#[tauri::command]
async fn agent_profiles(state: State<'_,AppState>) -> Result<Vec<agents::Profile>, String> {
    let service=state.chatgpt.clone();let root=state.data_dir.clone();let agents=state.agents.clone();
    tauri::async_runtime::spawn_blocking(move||service.refresh_auth_state(&root,&agents)).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn chatgpt_capabilities(profile_id:String,state:State<'_,AppState>)->Result<serde_json::Value,String>{
 let root=state.data_dir.clone();let agents=state.agents.clone();
 tauri::async_runtime::spawn_blocking(move||{
  let profile=agents.profiles(&root)?.into_iter().find(|p|p.id==profile_id && p.subscription && !p.disconnected).ok_or("Connect this ChatGPT identity first")?;
  let executable=provider_paths::resolve(&root,"codex")?.ok_or("Codex runtime is not installed")?;
  let home=chatgpt_accounts::account_home(&root,&profile.id)?;
  let client=codex::CodexService::for_account_runtime(root.join("codex-executable.txt"),home.clone(),executable.clone());
  let denied=codex_models::denied(&home,&codex_models::runtime_key(&executable));
  let mut capabilities=codex_capabilities(|method,params|client.request(method,params),profile.email.as_deref(),denied)?;
  capabilities["runtime"]=serde_json::json!({"executable":executable,"version":provider_paths::codex_version(&executable).map(|version|version.to_string())});
  Ok(capabilities)
 }).await.map_err(|e|e.to_string())?
}
fn codex_capabilities(mut request:impl FnMut(&str,serde_json::Value)->Result<serde_json::Value,String>,email:Option<&str>,denied:Vec<String>)->Result<serde_json::Value,String>{
  let account=request("account/read",serde_json::json!({"refreshToken":true}));
  let account_error=match account{Ok(account) if account["account"]["type"]=="chatgpt" && !email.is_some_and(|email|account["account"]["email"].as_str()!=Some(email))=>None,Ok(_)=>Some(codex::missing_account_error()),Err(error)=>Some(error)};
  let mut models=Vec::new();let mut cursor:Option<String>=None;let mut seen=std::collections::HashSet::new();
  loop {let page=request("model/list",serde_json::json!({"limit":100,"cursor":cursor,"includeHidden":false}))?;if let Some(data)=page["data"].as_array(){models.extend(data.clone());}cursor=page["nextCursor"].as_str().map(String::from);match &cursor{Some(value) if seen.insert(value.clone())=>{},_=>break}}
  let models=codex_models::selectable(&models,&denied);
  let usage=match account_error{Some(error)=>Err(error),None=>request("account/rateLimits/read",serde_json::json!({}))};
  Ok(serde_json::json!({"models":models,"usage":usage.as_ref().ok(),"usageError":usage.err()}))
}
#[tauri::command]
async fn save_agent_profile(label: String, provider: String, executable: String, key: String, state: State<'_, AppState>) -> Result<agents::Profile, String> {
    let agents = state.agents.clone(); let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || agents.save(&root, label, provider, executable, key)).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn remove_agent_profile(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let agents = state.agents.clone(); let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || agents.remove(&root, &id)).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn read_architect_state(state: State<'_, AppState>) -> Result<Value, String> {
    let store = state.conversations.clone();
    tauri::async_runtime::spawn_blocking(move || store.architect_state())
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn save_architect_state(
    revision: i64,
    document: Value,
    state: State<'_, AppState>,
) -> Result<i64, String> {
    let store = state.conversations.clone();
    tauri::async_runtime::spawn_blocking(move || store.save_architect_state(revision, document))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn save_agent_conversation(chat:Value,state:State<'_,AppState>)->Result<(),String>{let store=state.conversations.clone();tauri::async_runtime::spawn_blocking(move||store.save(chat)).await.map_err(|e|e.to_string())?}
#[tauri::command]
async fn workflow_config_sync(automations:Value,catalog:Value,state:State<'_,AppState>)->Result<workflow_config::Workspace,String>{
 let root=state.data_dir.clone(); tauri::async_runtime::spawn_blocking(move||workflow_config::sync(&root,automations,catalog)).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn workflow_config_read(state:State<'_,AppState>)->Result<workflow_config::Workspace,String>{
 let root=state.data_dir.clone(); tauri::async_runtime::spawn_blocking(move||workflow_config::read(&root)).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn workflow_config_pending_update(state: State<'_, AppState>) -> Result<Option<String>, String> {
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || workflow_config::pending_update(&root))
        .await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn workflow_config_acknowledge_update(submitted:String,error:Option<String>,state:State<'_,AppState>)->Result<(),String>{
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||workflow_config::acknowledge_update(&root,&submitted,error))
        .await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn workflow_config_open(state:State<'_,AppState>)->Result<(),String>{
 let path=state.data_dir.join("automation-config"); tauri::async_runtime::spawn_blocking(move||open_url::that(path.to_string_lossy().into_owned()).map_err(|e|e.to_string())).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn agent_conversations(state:State<'_,AppState>)->Result<Vec<Value>,String>{let store=state.conversations.clone();tauri::async_runtime::spawn_blocking(move||store.list()).await.map_err(|e|e.to_string())?}
#[tauri::command]
async fn agent_conversation_page(before: Option<conversation_store::Cursor>, state: State<'_, AppState>) -> Result<conversation_store::Page, String> {
    let store = state.conversations.clone();
    tauri::async_runtime::spawn_blocking(move || store.page(before)).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn read_agent_conversation(repository_id: String, conversation_id: String, state: State<'_, AppState>) -> Result<Option<Value>, String> {
    let store = state.conversations.clone();
    tauri::async_runtime::spawn_blocking(move || store.read(&conversation_id, &repository_id)).await.map_err(|e| e.to_string())?
}
#[tauri::command]
fn local_activity_presence(active:bool){awake::presence(active);}
#[tauri::command]
async fn cleanup_automation_checkout(repository_id:String,run_id:String,state:State<'_,AppState>)->Result<bool,String>{
    let db=state.db.clone();
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||{
        let repo=db.repository_path(&repository_id)?;
        automation_worktrees::cleanup(&root,&repo,&repository_id,&run_id)
    }).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn run_agent(profile_id: String, repository_id: String, prompt: String, mode: String, model: Option<String>, reasoning_effort: Option<String>, resume: Option<agent_sessions::ResumeTarget>, automation_run_id:Option<String>, automation_commit:Option<String>, refresh_checkout:Option<bool>, tracking_run_id:Option<String>, output: tauri::ipc::Channel<setup_terminal::SetupOutput>, state: State<'_, AppState>) -> Result<(), operation_failure::OperationFailure> {
    let _project_activity=repository_activity::job(&repository_id)?;
    let _awake=awake::acquire();
    let _checkout_activity=automation_run_id.as_deref().map(automation_worktrees::activate);
    let db = state.db.clone();
    let agents = state.agents.clone();
    let root = state.data_dir.clone();
    let codex = state.codex.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut repo = db.list()?.into_iter().find(|r| r.id == repository_id).ok_or("Repository not found")?;
        if let Some(ref run_id)=automation_run_id{repo.local_path=automation_worktrees::prepare(&root,Path::new(&repo.local_path),&repository_id,&run_id,automation_commit.as_deref())?.to_string_lossy().into_owned();}
        if refresh_checkout==Some(true)&&automation_run_id.is_some(){
            if let Some(revision)=automation_commit.as_deref(){
                automation_worktrees::advance_session_checkout(Path::new(&repo.local_path),revision)?;
            }
        }
        agents.run(&root, tracking_run_id.as_deref().or(automation_run_id.as_deref()), &profile_id, agents::AgentWorkspace::Repository(&repo), &prompt, &mode, model.as_deref(), reasoning_effort.as_deref(), resume.as_ref(), &codex, output, None)
    }).await.map_err(|e| operation_failure::OperationFailure::from(e.to_string()))?
}
#[tauri::command]
async fn agent_resume_status(profile_id: String, repository_id: String, target: agent_sessions::ResumeTarget, automation_run_id:Option<String>, automation_commit:Option<String>, state: State<'_, AppState>) -> Result<agent_sessions::ResumeStatus, String> {
    let db = state.db.clone();
    let agents = state.agents.clone();
    let root = state.data_dir.clone();
    let codex = state.codex.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let repo = db.list()?.into_iter().find(|r| r.id == repository_id).ok_or("Repository not found")?;
        let profile = agents.profiles(&root)?.into_iter().find(|p| p.id == profile_id).ok_or("API account not found")?;
        let _checkout_activity=automation_run_id.as_deref().map(automation_worktrees::activate);
        let path=if let Some(run_id)=automation_run_id {
            match automation_worktrees::prepare(&root,Path::new(&repo.local_path),&repository_id,&run_id,automation_commit.as_deref()){
                Ok(path)=>path,
                Err(reason)=>return Ok(agent_sessions::ResumeStatus{available:false,reason}),
            }
        }else{PathBuf::from(&repo.local_path)};
        Ok(match agent_sessions::resolve(&root, &profile, &path, &target, &codex) {
            Ok(_) => agent_sessions::ResumeStatus {available:true, reason:"Continue this conversation".into()},
            Err(reason) => agent_sessions::ResumeStatus {available:false, reason},
        })
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn prompt_capability(repository_id:String,provider:String,thread_id:String,state:State<'_,AppState>)->Result<prompt_delivery::Capability,String>{
    let db=state.db.clone();let root=state.data_dir.clone();let codex=state.codex.clone();let cursor=state.cursor.clone();
    tauri::async_runtime::spawn_blocking(move||{
        let record=db.list()?.into_iter().find(|item|item.id==repository_id).ok_or("Repository not found")?;
        let repo=db.repository_path(&repository_id)?;let key=prompt_repository_key(&record);
        Ok(prompt_delivery::capability(&root,&repo,&key,&provider,&thread_id,&codex,&cursor))
    }).await.map_err(|e|e.to_string())?
}

#[tauri::command]
async fn submit_saved_prompt(repository_id:String,provider:String,thread_id:String,prompt:String,state:State<'_,AppState>)->Result<String,String>{
    let db=state.db.clone();let root=state.data_dir.clone();let codex=state.codex.clone();let cursor=state.cursor.clone();
    tauri::async_runtime::spawn_blocking(move||{
        let record=db.list()?.into_iter().find(|item|item.id==repository_id).ok_or("Repository not found")?;
        let repo=db.repository_path(&repository_id)?;let key=prompt_repository_key(&record);
        prompt_delivery::submit(&root,&repo,&key,&provider,&thread_id,&prompt,&codex,&cursor)
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn run_new_agent_conversation(repository_id:String,provider:String,identity_id:String,mode:String,prompt:String,session_id:Option<String>,request_id:Option<String>,automation_run_id:Option<String>,automation_commit:Option<String>,refresh_checkout:Option<bool>,tracking_run_id:Option<String>,model:Option<String>,reasoning_effort:Option<String>,output:tauri::ipc::Channel<serde_json::Value>,state:State<'_,AppState>)->Result<serde_json::Value,operation_failure::OperationFailure>{
    let _project_activity=repository_activity::job(&repository_id)?;
    let _awake=awake::acquire();
    let _checkout_activity=automation_run_id.as_deref().map(automation_worktrees::activate);
    let db = state.db.clone();
    let root = state.data_dir.clone();
    let environment_root = root.clone();
    let provider_for_account = provider.clone();
    let selected_account = identity_id.clone();
    let read_only = mode == "analyze";
    let (repo, key, mut tracking, mut mail_env, issue_env) = tauri::async_runtime::spawn_blocking(move || {
        let record = db.list()?.into_iter().find(|item| item.id == repository_id).ok_or_else(||operation_failure::OperationFailure::preflight("staleContext","Repository not found"))?;
        let mut repo = db.repository_path(&repository_id)?;
        let key = prompt_repository_key(&record);
        if provider_for_account == "copilot" &&
            !db.identities()?.iter().any(|identity| identity.id == selected_account && identity.provider_username.is_some() && identity.azure_organization.is_none()) {
            return Err(operation_failure::OperationFailure::preflight("configuration","Select a saved GitHub identity for Copilot."));
        }
        if let Some(run_id) = automation_run_id.as_deref() {
            repo = automation_worktrees::prepare(&environment_root, &repo, &repository_id, run_id, automation_commit.as_deref())?;
            if refresh_checkout == Some(true) {
                if let Some(revision) = automation_commit.as_deref() {
                    automation_worktrees::advance_session_checkout(&repo, revision)?;
                }
            }
        }
        let tracking = tracking_run_id.as_deref().or(automation_run_id.as_deref())
            .map(|id| commit_provenance::environment(&environment_root, &repo, &repository_id, id))
            .transpose()?;
        let mut mail_env = feedback::environment(&environment_root, &repository_id, read_only)?;
        feedback::bind_mail_role(&environment_root,&repository_id,tracking_run_id.as_deref().or(automation_run_id.as_deref()),&mut mail_env)?;
        let issue_env = issue_feedback::environment(&environment_root, &repository_id, read_only)?;
        Ok::<_, operation_failure::OperationFailure>((repo, key, tracking, mail_env, issue_env))
    }).await.map_err(|error| operation_failure::OperationFailure::preflight("applicationDefect",error.to_string()))?
      .map_err(|mut error|{error.phase=operation_failure::Phase::PreTurn;error})?;
    let _attachments = feedback::attachment_workspace(&mut mail_env)?;
    let has_mail = !mail_env.is_empty();
    let has_issues = !issue_env.is_empty();
    mail_env.extend(issue_env);
    tracking
        .get_or_insert_with(Default::default)
        .extend(mail_env);
    let prompt = if has_mail {
        format!("{prompt}{}", feedback::instructions())
    } else {
        prompt
    };
    let prompt = if has_issues {
        format!("{prompt}{}", issue_feedback::instructions())
    } else {
        prompt
    };
    let registration = request_id.map(|id| state.drafts.register(id)).transpose()?;
    let cancelled = registration.as_ref().map(|item| item.cancelled.clone());
    if provider == "copilot" {
        return copilot::new_conversation(
            &root,
            &identity_id,
            &repo,
            &mode,
            &prompt,
            session_id.as_deref(),
            cancelled,
            Some(output),
            tracking,
            model.as_deref(),
            reasoning_effort.as_deref(),
        )
        .await;
    }
    tauri::async_runtime::spawn_blocking(move || {
        prompt_delivery::new_cli_conversation(
            &root,
            &repo,
            Some(&key),
            &provider,
            &identity_id,
            &mode,
            &prompt,
            session_id.as_deref(),
            cancelled,
            Some(output),
            tracking,
            model.as_deref(),
            reasoning_effort.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn provider_capabilities(provider: String, account_id: String, account_kind: String, state: State<'_, AppState>) -> Result<Value, String> {
    let root = state.data_dir.clone();
    let agents = state.agents.clone();
    let db = state.db.clone();
    if provider == "copilot" {
        let id = account_id.clone();
        let saved = tauri::async_runtime::spawn_blocking(move || Ok::<_, String>(db.identities()?.iter()
            .any(|identity| identity.id == id && identity.provider_username.is_some() && identity.azure_organization.is_none())))
            .await.map_err(|error| error.to_string())??;
        if !saved { return Err("Select a saved GitHub identity for Copilot.".into()); }
        return copilot::models(&account_id).await;
    }
    tauri::async_runtime::spawn_blocking(move || {
        match (provider.as_str(), account_kind.as_str()) {
            ("cursor", "profile") if agents.profiles(&root)?.iter().any(|profile| profile.id == account_id && profile.provider == "cursor") => {
                provider_catalog::cursor(&root, Some(&account_id))
            }
            ("cursor" | "claude", "connected") if external_identities::identities(&root).iter()
                .any(|identity| identity.id == account_id && identity.provider == provider && identity.connected) => {
                if provider == "claude" { provider_catalog::claude(&root) } else { provider_catalog::cursor(&root, None) }
            }
            _ => Err("Connect the selected account first.".into()),
        }
    }).await.map_err(|error| error.to_string())?
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct CerberusReply {
    /// Empty for providers that stream their reply through the output channel.
    text: String,
    session_id: Option<String>,
}
enum CerberusWorkspace {
    Temporary(tempfile::TempDir),
    Kept(PathBuf),
}
impl CerberusWorkspace {
    fn path(&self) -> &Path {
        match self {
            Self::Temporary(directory) => directory.path(),
            Self::Kept(path) => path,
        }
    }
}
#[tauri::command]
async fn run_cerberus_agent(
    provider: String,
    account_id: String,
    account_kind: String,
    prompt: String,
    model: Option<String>,
    reasoning_effort: Option<String>,
    output: tauri::ipc::Channel<setup_terminal::SetupOutput>,
    structured_correction: Option<bool>,
    conversation: Option<String>,
    session_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<CerberusReply, operation_failure::OperationFailure> {
    let _awake = awake::acquire();
    let root = state.data_dir.clone();
    let agents = state.agents.clone();
    let codex = state.codex.clone();
    if session_id.is_some() && conversation.is_none() {
        return Err("A Cerberus session can only continue in its own conversation.".to_string().into());
    }
    let workspace_root = root.clone();
    let workspace = tauri::async_runtime::spawn_blocking(move || match conversation {
        Some(conversation) => agents::app_workspace(&workspace_root, &conversation).map(CerberusWorkspace::Kept),
        None => tempfile::tempdir().map(CerberusWorkspace::Temporary)
            .map_err(|error| format!("Could not create Cerberus agent workspace: {error}")),
    }).await.map_err(|error| error.to_string())??;
    let reply = |result: serde_json::Value| CerberusReply {
        text: result["text"].as_str().unwrap_or_default().into(),
        session_id: result["sessionId"].as_str().map(str::to_owned),
    };
    if provider == "copilot" && account_kind == "connected" {
        let result = copilot::new_conversation(
            &root, &account_id, workspace.path(), "analyze", &prompt, session_id.as_deref(), None, None, None,
            model.as_deref(), reasoning_effort.as_deref(),
         ).await?;
        return Ok(reply(result));
    }
    tauri::async_runtime::spawn_blocking(move || {
        match (provider.as_str(), account_kind.as_str()) {
            ("codex" | "cursor", "profile") => {
                if !agents.profiles(&root)?.iter().any(|p| p.id == account_id && p.provider == provider && !p.disconnected) {
                    return Err("Connect the selected agent account first.".into());
                }
                let schema = structured_correction.filter(|enabled| *enabled && provider == "codex").map(|_| serde_json::json!({
                    "type":"object", "additionalProperties":false,
                    "required":["diagnosis","disposition","replacement"],
                    "properties":{
                        "diagnosis":{"type":"string"},
                        "disposition":{"type":"string","enum":["retry","delete","keep"]},
                        "replacement":{"type":["string","null"]}
                    }
                }));
                let resume = session_id.map(|session_id| agent_sessions::ResumeTarget {
                    session_id, provider: provider.clone(), source: "app".into(),
                });
                let app = agents::AgentWorkspace::App {
                    path: workspace.path(), keep_session: matches!(workspace, CerberusWorkspace::Kept(_)),
                };
                agents.run(&root, None, &account_id, app, &prompt, "analyze", model.as_deref(),
                    reasoning_effort.as_deref(), resume.as_ref(), &codex, output, schema.as_ref())?;
                // The session identifier arrives with the streamed events.
                Ok(CerberusReply { text: String::new(), session_id: None })
            }
            ("cursor" | "claude", "connected") => {
                let result = prompt_delivery::new_cli_conversation(
                    &root, workspace.path(), None, &provider, &account_id, "analyze",
                    &prompt, session_id.as_deref(), None, None, None, model.as_deref(), reasoning_effort.as_deref(),
                )?;
                Ok(reply(result))
            }
            _ => Err("Unsupported Cerberus agent account.".into()),
        }
    }).await.map_err(|error| operation_failure::OperationFailure::from(error.to_string()))?
}

#[tauri::command]
fn cancel_draft(request_id:String,state:State<AppState>)->Result<(),String>{state.drafts.cancel(&request_id)}
#[tauri::command]
fn script_runtime_platform()->String{script_runtime::platform().preset}
#[tauri::command]
async fn script_runtime_settings(state:State<'_,AppState>)->Result<script_runtime::Runtime,String>{
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||script_runtime::settings(&root)).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn save_script_runtime(config:script_runtime::Runtime,state:State<'_,AppState>)->Result<(),String>{
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||script_runtime::save(&root,&config)).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn script_runtime_candidates(repository_id:Option<String>,state:State<'_,AppState>)->Result<Vec<script_runtime::Status>,String>{
    let db=state.db.clone();
    tauri::async_runtime::spawn_blocking(move||{
        let repo=if let Some(id)=repository_id{db.repository_path(&id)?}else{std::env::current_dir().map_err(|e|e.to_string())?};
        Ok(script_runtime::candidates(&repo))
    }).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn check_script_runtime(repository_id:Option<String>,config:script_runtime::Runtime,state:State<'_,AppState>)->Result<script_runtime::Status,String>{
    let db=state.db.clone();
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||{
        let repo=if let Some(id)=repository_id{db.repository_path(&id)?}else{std::env::current_dir().map_err(|e|e.to_string())?};
        let config=if config.preset=="default"{script_runtime::settings(&root)?}else{config};
        Ok(script_runtime::check(&repo,&config))
    }).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn run_automation_shell(
    repository_id: Option<String>,
    script: String,
    runtime: Option<script_runtime::Runtime>,
    output: tauri::ipc::Channel<shell_automation::ShellChunk>,
    handoff_input_path: Option<String>,
    handoff_output_paths: std::collections::HashMap<String, String>,
    context: Option<std::collections::HashMap<String, String>>,
    state: State<'_, AppState>,
) -> Result<shell_automation::ShellRun, String> {
    let root = state.data_dir.clone();
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _project_activity = repository_id.as_deref().map(repository_activity::job).transpose()?;
        let _awake = awake::acquire();
        let workspace = if repository_id.is_none() { Some(tempfile::tempdir().map_err(|error| error.to_string())?) } else { None };
        let repository = match (&repository_id, &workspace) {
            (Some(id), _) => db.repository_path(id)?,
            (_, Some(workspace)) => workspace.path().to_owned(),
            _ => return Err("Automation workspace unavailable.".into()),
        };
        let runtime = match runtime {
            Some(config) if config.preset == "default" => script_runtime::settings(&root)?,
            Some(config) => config,
            None => script_runtime::Runtime {
                preset: "bash".into(),
                ..Default::default()
            },
        };
        let mut context = context.unwrap_or_default();
        if let (Some(repository_id), Some(id)) = (repository_id.as_deref(), context.get("CERBERUS_RUN_ID").cloned()) {
            context.extend(commit_provenance::environment(
                &root,
                &repository,
                repository_id,
                &id,
            )?);
            context.extend(feedback::environment(&root, repository_id, false)?);
            context.extend(issue_feedback::environment(&root, repository_id, false)?);
        }
        let _attachments = feedback::attachment_workspace(&mut context)?;
        shell_automation::run_stream_with_runtime(
            &repository,
            &script,
            Some(output),
            handoff_input_path.as_deref(),
            &handoff_output_paths,
            &context,
            &runtime,
        )
    })
    .await
    .map_err(|error| error.to_string())?
}
#[tauri::command]
async fn watch_automation_repositories(repository_ids:Vec<String>,state:State<'_,AppState>,app:tauri::AppHandle)->Result<Vec<String>,String>{
    let db=state.db.clone();
    let watchers=state.repository_watchers.clone();
    tauri::async_runtime::spawn_blocking(move||{
        let mut errors=Vec::new();
        let desired=repository_ids.into_iter().filter_map(|id|match db.repository_path(&id){
            Ok(path)=>Some((id,path)),
            Err(error)=>{errors.push(format!("{id}: {error}"));None}
        }).collect();
        errors.extend(watchers.sync(desired,app)?);
        Ok(errors)
    }).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn repository_changed_lines(repository_id:String,state:State<'_,AppState>)->Result<u64,String>{
    let db=state.db.clone();
    let path=tauri::async_runtime::spawn_blocking(move||db.repository_path(&repository_id)).await.map_err(|error|error.to_string())??;
    repository_changes::read_summary(path).await.map(|summary|summary.changed_lines)
}
#[tauri::command]
async fn repository_changed_lines_batch(repository_ids:Vec<String>,state:State<'_,AppState>)->Result<std::collections::HashMap<String,u64>,String>{
    let db=state.db.clone();
    let paths=tauri::async_runtime::spawn_blocking(move||repository_ids.into_iter()
        .filter_map(|id|db.repository_path(&id).ok().map(|path|(id,path))).collect::<Vec<_>>())
        .await.map_err(|error|error.to_string())?;
    {let mut counts=std::collections::HashMap::new();for (id,path) in paths {if let Ok(summary)=repository_changes::read_summary(path).await {counts.insert(id,summary.changed_lines);}}Ok(counts)}
}
#[tauri::command]
async fn repository_change_summary(repository_id:String,state:State<'_,AppState>)->Result<repository_changes::ChangeSummary,String>{
    let db=state.db.clone();
    let path=tauri::async_runtime::spawn_blocking(move||db.repository_path(&repository_id)).await.map_err(|error|error.to_string())??;
    repository_changes::read_summary(path).await
}
#[tauri::command]
async fn repository_commit_state(repository_id:String,state:State<'_,AppState>)->Result<repository_changes::CommitState,String>{
    let db=state.db.clone();
    tauri::async_runtime::spawn_blocking(move||repository_changes::commit_state(&db.repository_path(&repository_id)?)).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn repository_commit_states_batch(repository_ids:Vec<String>,state:State<'_,AppState>)->Result<std::collections::HashMap<String,repository_changes::CommitState>,String>{
    let db=state.db.clone();
    tauri::async_runtime::spawn_blocking(move||repository_ids.into_iter().filter_map(|id|{
        let path=db.repository_path(&id).ok()?;
        repository_changes::commit_state(&path).ok().map(|state|(id,state))
    }).collect()).await.map_err(|error|error.to_string())
}
#[tauri::command]
async fn list_plans(repository_id:String,state:State<'_,AppState>)->Result<Vec<coordination::plans::PlanView>,String>{
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||coordination::plans::list(&root,&repository_id))
        .await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn active_plans(state:State<'_,AppState>)->Result<Vec<coordination::plans::PlanView>,String>{
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||coordination::plans::active(&root))
        .await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn save_plan(repository_id:String,plan:coordination::plans::PlanInput,state:State<'_,AppState>)->Result<coordination::plans::Plan,String>{
    let (db,root)=(state.db.clone(),state.data_dir.clone());
    tauri::async_runtime::spawn_blocking(move||{
        db.repository_path(&repository_id)?;
        coordination::plans::save(&root,&repository_id,plan,coordination::plans::Author::User)
    }).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn set_plan_status(repository_id:String,id:String,status:coordination::plans::PlanStatus,answer:Option<String>,state:State<'_,AppState>)->Result<coordination::plans::Plan,String>{
    let (db,root)=(state.db.clone(),state.data_dir.clone());
    tauri::async_runtime::spawn_blocking(move||coordination::plans::set_status(&root,&db.repository_path(&repository_id)?,&repository_id,&id,status,answer))
        .await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn plan_guide(state:State<'_,AppState>)->Result<String,String>{
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||coordination::plans::guide(&root))
        .await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn finish_plan_turn(repository_id:String,turn:coordination::tasks::Finished,output:tauri::ipc::Channel<shell_automation::ShellChunk>,state:State<'_,AppState>)->Result<coordination::tasks::Turn,String>{
    let (db,root)=(state.db.clone(),state.data_dir.clone());
    tauri::async_runtime::spawn_blocking(move||{
        let _awake=awake::acquire();
        coordination::tasks::finish(&root,&db.repository_path(&repository_id)?,&repository_id,turn,Some(output))
    }).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn delete_plan(repository_id:String,id:String,state:State<'_,AppState>)->Result<(),String>{
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||coordination::plans::delete(&root,&repository_id,&id))
        .await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn handoff_output_path(repository_id:String,name:String,run_id:String,state:State<'_,AppState>)->Result<String,String>{
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || { handoffs::output_path(&db.repository_path(&repository_id)?,&name,&run_id) })
        .await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn publish_handoff(repository_id:String,name:String,run_id:String,payload:Option<String>,expected_reviewed_sha:Option<String>,state:State<'_,AppState>)->Result<bool,String>{
    let db = state.db.clone();
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || { let repository=db.repository_path(&repository_id)?;if let Some(payload)=payload{handoffs::write_payload(&repository,&name,&run_id,&payload)?;}feedback::validate_mail_handoff(&root,&repository,&repository_id,&name,&run_id)?;if let Some(sha)=expected_reviewed_sha{handoffs::validate_review_checkpoint(&repository,&name,&run_id,&sha)?;}
        if name==coordination::REVIEWED{return coordination::publish_review(&root,&repository,&repository_id,&run_id);}
        handoffs::publish(&repository,&name,&run_id) })
        .await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn review_handoff_verdict(repository_id:String,name:String,run_id:String,expected_reviewed_sha:String,state:State<'_,AppState>)->Result<Option<handoffs::ReviewVerdict>,String>{
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || handoffs::validate_review_checkpoint(&db.repository_path(&repository_id)?,&name,&run_id,&expected_reviewed_sha))
        .await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn has_pending_handoff(repository_id:String,name:String,variables:Option<Vec<String>>,state:State<'_,AppState>)->Result<bool,String>{
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || { handoffs::has_pending_matching(&db.repository_path(&repository_id)?,&name,&variables.unwrap_or_default()) })
        .await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn claim_handoff(repository_id:String,name:String,variables:Option<Vec<String>>,state:State<'_,AppState>)->Result<Option<handoffs::Claim>,String>{
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || { handoffs::claim_matching(&db.repository_path(&repository_id)?,&name,&variables.unwrap_or_default()) })
        .await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn fork_handoff_claim(repository_id:String,name:String,id:String,state:State<'_,AppState>)->Result<handoffs::Claim,String>{
    let db=state.db.clone();
    tauri::async_runtime::spawn_blocking(move||handoffs::fork_claim(&db.repository_path(&repository_id)?,&name,&id)).await.map_err(|error|error.to_string())?
}
fn retention_hours(root:&Path)->u64{std::fs::read_to_string(root.join("handoff-retention-hours")).ok().and_then(|text|text.trim().parse::<u64>().ok()).filter(|hours|(1..=8760).contains(hours)).unwrap_or(24)}
async fn read_handoff_settings(root: std::path::PathBuf) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        serde_json::json!({"retentionHours": retention_hours(&root)})
    }).await.map_err(|error| error.to_string())
}
#[tauri::command]
async fn handoff_settings(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    read_handoff_settings(state.data_dir.clone()).await
}

#[cfg(all(test, target_os = "linux"))]
#[test]
fn slow_handoff_settings_yield_while_waiting_for_disk() {
    use std::{io::Write, os::unix::ffi::OsStrExt, sync::mpsc, time::Duration};
    let root = tempfile::tempdir().unwrap();
    let fifo = root.path().join("handoff-retention-hours");
    let fifo_name = std::ffi::CString::new(fifo.as_os_str().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(fifo_name.as_ptr(), 0o600) }, 0);

    let (heartbeat, proceed) = mpsc::channel();
    let writer = std::thread::spawn(move || {
        let mut output = std::fs::OpenOptions::new().write(true).open(fifo).unwrap();
        let responsive = proceed.recv_timeout(Duration::from_secs(2)).is_ok();
        output.write_all(b"48").unwrap();
        responsive
    });
    let runtime = tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap();
    runtime.block_on(async {
        let settings = tokio::spawn(read_handoff_settings(root.path().to_owned()));
        tokio::time::sleep(Duration::from_millis(150)).await;
        assert!(!settings.is_finished(), "the fixture must still be waiting on I/O");
        heartbeat.send(()).unwrap();
        assert_eq!(settings.await.unwrap().unwrap()["retentionHours"], 48);
    });
    assert!(writer.join().unwrap(), "waiting on disk prevented a concurrent heartbeat");
}
#[tauri::command]
async fn save_handoff_settings(retention_hours:u64,state:State<'_,AppState>)->Result<(),String>{
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Write;
        if !(1..=8760).contains(&retention_hours){return Err("Retention must be 1–8760 hours.".into());}
        let mut file=tempfile::NamedTempFile::new_in(&root).map_err(|error|error.to_string())?;
        write!(file,"{retention_hours}").map_err(|error|error.to_string())?;
        file.persist(root.join("handoff-retention-hours")).map_err(|error|error.to_string())?;Ok(())
    }).await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn list_matching_handoffs(repository_id:String,name:String,variables:Vec<String>,state:State<'_,AppState>)->Result<Vec<handoffs::Selection>,String>{
    let db = state.db.clone();
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let repository = db.repository_path(&repository_id)?;
        handoffs::cleanup_with_retention(&repository, retention_hours(&root))?;
        handoffs::selections(&repository,&name,&variables)
    })
        .await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn claim_selected_handoff(repository_id:String,name:String,id:String,variables:Vec<String>,state:State<'_,AppState>)->Result<handoffs::Claim,String>{
    let db = state.db.clone();
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let repository = db.repository_path(&repository_id)?;
        handoffs::cleanup_with_retention(&repository, retention_hours(&root))?;
        handoffs::claim_selected(&repository,&name,&id,&variables)
    })
        .await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn retry_handoff(repository_id:String,name:String,id:String,state:State<'_,AppState>)->Result<handoffs::Claim,String>{
    let db = state.db.clone();
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || { handoffs::retry_with_retention(&db.repository_path(&repository_id)?,&name,&id,retention_hours(&root)) })
        .await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn handoff_retained(repository_id:String,name:String,id:String,state:State<'_,AppState>)->Result<bool,String>{
    let db = state.db.clone();
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || { handoffs::retained(&db.repository_path(&repository_id)?,&name,&id,retention_hours(&root)) })
        .await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn finish_handoff(repository_id:String,name:String,id:String,state:State<'_,AppState>)->Result<(),String>{
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || { handoffs::finish(&db.repository_path(&repository_id)?,&name,&id) })
        .await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn release_handoff(repository_id:String,name:String,id:String,state:State<'_,AppState>)->Result<(),String>{
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || { handoffs::release(&db.repository_path(&repository_id)?,&name,&id) })
        .await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn cleanup_stale_handoffs(repository_ids:Vec<String>,state:State<'_,AppState>)->Result<usize,String>{
    let db = state.db.clone();
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||{
        let paths=repository_ids.into_iter().filter_map(|id|db.repository_path(&id).ok().map(|path|(id,path))).collect::<Vec<_>>();
        let hours=retention_hours(&root);
        let mut removed=0;let mut errors=Vec::new();
        for (id,path) in paths{if let Err(error)=coordination::reconcile(&root,&path,&id){errors.push(format!("{}: {error}",path.display()));}match handoffs::cleanup_with_retention(&path,hours){Ok(count)=>removed+=count,Err(error)=>errors.push(format!("{}: {error}",path.display()))}}
        if errors.is_empty(){Ok(removed)}else{Err(errors.join("; "))}
    }).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn claim_automation_resume(automation_id:String,repository_id:String,run_id:String,state:State<'_,AppState>)->Result<bool,String>{
    let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||automation_logs::claim_resume(&root,&automation_id,&repository_id,&run_id)).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn reserve_automation_retry(
    automation_id: String,
    repository_id: String,
    run_id: String,
    input: String,
    definition_revision:String,
    successor_id: String,
    automatic: bool,
    deferred: bool,
    state: State<'_, AppState>,
) -> Result<automation_logs::RetryClaim, String> {
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        automation_logs::reserve_retry(
            &root,
            &automation_id,
            &repository_id,
            &run_id,
            &input,
            &definition_revision,
            &successor_id,
            automatic,
            deferred,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn release_automation_retry(
    automation_id: String,
    repository_id: String,
    run_id: String,
    successor_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        automation_logs::release_retry(
            &root,
            &automation_id,
            &repository_id,
            &run_id,
            &successor_id,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn automation_retry_successor_active(
    automation_id: String,
    repository_id: String,
    parent_id: String,
    successor_id: String,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        automation_logs::retry_successor_active(
            &root,
            &automation_id,
            &repository_id,
            &parent_id,
            &successor_id,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn delete_automation_log(automation_id:String,repository_id:String,run_id:String,state:State<'_,AppState>)->Result<(),String>{let root=state.data_dir.clone();tauri::async_runtime::spawn_blocking(move||automation_logs::delete(&root,&automation_id,&repository_id,&run_id)).await.map_err(|e|e.to_string())?}
#[tauri::command]
async fn automation_history_pending(state: State<'_, AppState>) -> Result<Option<automation_history_cli::Request>, String> {
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || automation_history_cli::pending(&root)).await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn automation_history_finish(id: String, error: Option<String>, state: State<'_, AppState>) -> Result<(), String> {
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || automation_history_cli::finish(&root, &id, error.as_deref())).await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn sweep_automation_checkouts(repository_ids:Vec<String>,protected_run_ids:Vec<String>,state:State<'_,AppState>)->Result<usize,String>{let root=state.data_dir.clone();let db=state.db.clone();tauri::async_runtime::spawn_blocking(move||{let repos=repository_ids.into_iter().map(|id|db.repository_path(&id).map(|path|(id,path))).collect::<Result<Vec<_>,_>>()?;let mut count=0;for(id,path)in repos{count+=automation_worktrees::sweep(&root,&path,&id,&protected_run_ids)?;}Ok(count)}).await.map_err(|e|e.to_string())?}
#[tauri::command]
async fn write_automation_log(entry: automation_logs::Entry, state: State<'_, AppState>) -> Result<(), String> {
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || automation_logs::write(&root, &entry))
        .await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn list_automation_logs(automation_id:String,state:State<'_,AppState>)->Result<Vec<automation_logs::Summary>,String>{let root=state.data_dir.clone();tauri::async_runtime::spawn_blocking(move||automation_logs::list(&root,&automation_id)).await.map_err(|error|error.to_string())?}
#[tauri::command]
async fn read_automation_log(automation_id:String,repository_id:String,run_id:String,state:State<'_,AppState>)->Result<automation_logs::Entry,String>{let root=state.data_dir.clone();tauri::async_runtime::spawn_blocking(move||automation_logs::read(&root,&automation_id,&repository_id,&run_id)).await.map_err(|error|error.to_string())?}
fn prompt_repository_key(repository:&Repository)->String{
    repository.canonical_remote.as_deref().and_then(|remote|url::Url::parse(remote).ok()).map(|url|format!("{}{}",url.host_str().unwrap_or_default(),url.path().trim_end_matches('/').trim_end_matches(".git")).to_lowercase()).filter(|value|!value.is_empty()).unwrap_or_else(||repository.id.clone())
}
#[tauri::command]
async fn cancel_agent(repository_id: String, automation_run_id:Option<String>, state: State<'_, AppState>) -> Result<(), String> {
    let db=state.db.clone();let root=state.data_dir.clone();let agents=state.agents.clone();
    tauri::async_runtime::spawn_blocking(move||{
        let primary=db.repository_path(&repository_id)?;
        let path=if let Some(run_id)=automation_run_id{automation_worktrees::existing(&root,&primary,&repository_id,&run_id)?}else{primary};
        agents.cancel_checkout(&repository_id,&path)
    }).await.map_err(|e|e.to_string())?
}

#[tauri::command]
async fn link_repository_folder(expected_remote: String, path: String, repository_id: Option<String>, state: State<'_, AppState>) -> Result<ImportResult, String> {
    let db = state.db.clone();
    let git = state.git.clone();
    tauri::async_runtime::spawn_blocking(move || github::link_existing(&db, &git, &expected_remote, Path::new(&path), repository_id.as_deref())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn azure_connect(identity_id: Option<String>, organization: String, token: String, state: State<'_, AppState>) -> Result<Identity, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || azure::connect(&db, identity_id, &organization, &token)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn open_azure_token_settings(organization: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || open_url::that(azure::token_settings_url(&organization)?.into()).map_err(|error| error.to_string())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn azure_disconnect(identity_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || azure::disconnect(&azure::find_identity(&db, &identity_id)?)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn azure_projects(identity_id: String, state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || azure::projects(&db, &identity_id)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn azure_repositories(state: State<'_, AppState>) -> Result<azure::Catalog, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || { let catalog = azure::catalog(&db)?; catalog.assign_unambiguous_identities(&db)?; Ok(catalog) }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn clone_azure_repository(identity_id: String, remote: String, parent: String, state: State<'_, AppState>) -> Result<ImportResult, String> {
    let db = state.db.clone();
    let git = state.git.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let remote = azure::remote(&remote).ok_or("Choose an Azure Repos URL.")?;
        azure::clone_repository(&db, &git, &identity_id, remote, Path::new(&parent))
    }).await.map_err(|e| e.to_string())?
}

fn is_azure_repository(db: &db::Database, id: &str) -> Result<bool, String> {
    Ok(db.list()?.into_iter().find(|repo| repo.id == id).and_then(|repo| repo.canonical_remote).is_some_and(|remote| azure::remote(&remote).is_some()))
}

#[tauri::command]
async fn github_organizations(identity_id: String, state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || github::organizations(&db, &identity_id)).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn github_repositories(state: State<'_, AppState>) -> Result<github::Catalog, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || github::catalog(&db)).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn github_ci_runs(repository_id: String, state: State<'_, AppState>) -> Result<Vec<github::CiRun>, github::CiPollError> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if is_azure_repository(&db, &repository_id)? { azure::ci_runs(&db, &repository_id) }
        else { github::ci_runs(&db, &repository_id) }
    }).await.map_err(|e| github::CiPollError::from(e.to_string()))?
}
#[tauri::command]
async fn retry_ci_startup(
    repository_id: String,
    expected: github::CiRun,
    authorized: bool,
    state: State<'_, AppState>,
) -> Result<String, github::CiPollError> {
    if !authorized {
        return Err(github::CiPollError::from(
            "CI infrastructure retry requires explicit authorization.".to_owned(),
        ));
    }
    let root = state.data_dir.clone();
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        github::retry_ci_startup(&root, &db, &repository_id, &expected)
    })
    .await
    .map_err(|error| github::CiPollError::from(error.to_string()))?
}

#[tauri::command]
async fn github_repository_events(repository_id:String,state:State<'_,AppState>)->Result<Vec<github::RepositoryEvent>,String>{
    let db=state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if is_azure_repository(&db, &repository_id)? { azure::repository_events(&db, &repository_id).map_err(|e| e.message) }
        else { github::repository_events(&db, &repository_id) }
    }).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn clone_github_repository(identity_id: String, full_name: String, parent: String, state: State<'_, AppState>) -> Result<ImportResult, String> {
    let db = state.db.clone();
    let git = state.git.clone();
    tauri::async_runtime::spawn_blocking(move || github::clone_repository(&db, &git, &identity_id, &full_name, Path::new(&parent))).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn open_in_cursor(repository_id: String, conversation_id: Option<String>, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = db.repository_path(&repository_id)?;
        let steps = cursor_launch::plan(&path, conversation_id.as_deref());
        launch_cursor(&steps[0])?;
        let later = steps.into_iter().skip(1).collect::<Vec<_>>();
        std::thread::spawn(move || {
            for step in later {
                std::thread::sleep(std::time::Duration::from_millis(800));
                let _ = launch_cursor(&step);
            }
        });
        Ok(())
    }).await.map_err(|e| e.to_string())?
}
fn launch_cursor(args: &[String]) -> Result<(), String> {
    Command::new("cursor").args(args).spawn().map(|_| ()).map_err(|e| format!("Could not launch Cursor: {e}. Install the cursor shell command and make it available on PATH."))
}

#[tauri::command]
async fn list_repositories(state: State<'_, AppState>) -> Result<Vec<Repository>, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.list())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn sync_repository_remotes(state:State<'_,AppState>)->Result<Vec<Repository>,String>{
    let db=state.db.clone();let git=state.git.clone();
    tauri::async_runtime::spawn_blocking(move||{
        for repo in db.list()?{
            let path=Path::new(&repo.local_path);
            if git.root(path).is_err(){continue}
            let origin=git.remote_url(path);
            let canonical=origin.as_deref().map(canonical_remote);
            let host=host_type(origin.as_deref());
            if canonical!=repo.canonical_remote || host!=repo.host_type {db.save_remote(&repo.id,canonical.as_deref(),host)?;}
        }
        db.list()
    }).await.map_err(|e|e.to_string())?
}

#[tauri::command]
async fn configure_codex(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let service = state.codex.clone();
    tauri::async_runtime::spawn_blocking(move || service.configure(Path::new(&path))).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn install_provider(provider: String, approved: bool, output: tauri::ipc::Channel<setup_terminal::SetupOutput>, state: State<'_, AppState>) -> Result<(), String> {
    let terminal = state.setup_terminal.clone(); let root = state.data_dir.clone();
    let codex = state.codex.clone(); let cursor = state.cursor.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let executable = terminal.install(&root, &provider, approved, output)?;
        if provider == "codex" { codex.configure(&executable) } else if provider == "cursor" { cursor.configure(&executable) } else { provider_paths::save(&root, &provider, &executable) }
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command]
fn cancel_provider_install(state: State<'_, AppState>) { state.setup_terminal.cancel(); }

#[tauri::command]
async fn configure_cursor(path: String, state: State<'_, AppState>) -> Result<(), String> {
    let service = state.cursor.clone();
    tauri::async_runtime::spawn_blocking(move || service.configure(Path::new(&path))).await.map_err(|e| e.to_string())?
}
fn checkouts(db: &Database, root: &Path, repository_id: &str) -> Result<project_checkouts::Checkouts, String> {
    Ok(project_checkouts::Checkouts::of_project(&db.repository_path(repository_id)?, root, repository_id))
}
fn linked(thread: codex::ThreadSummary) -> codex::ThreadSummary {
    codex::ThreadSummary { linked_checkout: true, ..thread }
}
#[tauri::command]
async fn cursor_threads(repository_id: String, cursor: Option<String>, archived: bool, state: State<'_, AppState>) -> Result<codex::ThreadPage, String> {
    let db = state.db.clone();
    let root = state.data_dir.clone();
    let service = state.cursor.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let checkouts = checkouts(&db, &root, &repository_id)?;
        let path = checkouts.project();
        let editor = cursor_editor::threads(path, archived).map(|mut page| {
            page.data.extend(checkouts.linked().iter().filter_map(|folder| cursor_editor::threads(folder, archived).ok()).flat_map(|page| page.data).map(linked));
            page
        });
        match service.threads(path, cursor.clone(), archived) {
            Ok(mut page) => { if cursor.is_none() { if let Ok(editor) = editor { page.data.extend(editor.data); } } Ok(page) }
            Err(error) => editor.map(|page| if cursor.is_none() { page } else { codex::ThreadPage { data: vec![], next_cursor: None } }).map_err(|editor_error| format!("{error}\n{editor_error}")),
        }
    }).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn cursor_messages(repository_id: String, thread_id: String, state: State<'_, AppState>) -> Result<codex::MessagePage, String> {
    let db = state.db.clone();
    let root = state.data_dir.clone();
    let service = state.cursor.clone();
    tauri::async_runtime::spawn_blocking(move || { let checkouts = checkouts(&db, &root, &repository_id)?; if let Some(id) = thread_id.strip_prefix("editor:") { checkouts.find(|folder| cursor_editor::messages(folder, id)) } else { service.messages(checkouts.project(), thread_id) } }).await.map_err(|e| e.to_string())?
}
#[tauri::command]
async fn cursor_archive_thread(repository_id: String, thread_id: String, archived: bool, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.clone();
    let service = state.cursor.clone();
    tauri::async_runtime::spawn_blocking(move || { let path = db.repository_path(&repository_id)?; service.archive_thread(&path, &thread_id, archived) }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn codex_account(state: State<'_, AppState>) -> Result<Value, String> {
    let service = state.codex.clone();
    tauri::async_runtime::spawn_blocking(move || service.request("account/read", serde_json::json!({"refreshToken":false}))).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn codex_login(state: State<'_, AppState>) -> Result<String, String> {
    let service = state.codex.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let login = service.request("account/login/start", serde_json::json!({"type":"chatgpt"}))?;
        let url = login["authUrl"].as_str().ok_or("Codex did not return a sign-in URL")?;
        let parsed = url::Url::parse(url).map_err(|e| e.to_string())?;
        if parsed.scheme() != "https" || !matches!(parsed.host_str(), Some("auth.openai.com" | "auth0.openai.com" | "chatgpt.com")) {
            return Err("Codex returned an unexpected sign-in URL".into());
        }
        open_url::that(url.to_owned()).map_err(|e| e.to_string())?;
        Ok(login["loginId"].as_str().ok_or("Codex did not return a login ID")?.to_owned())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn codex_cancel_login(login_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let service = state.codex.clone();
    tauri::async_runtime::spawn_blocking(move || service.request("account/login/cancel", serde_json::json!({"loginId":login_id})).map(|_| ())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn copilot_threads(repository_id:String,archived:bool,state:State<'_,AppState>)->Result<codex::ThreadPage,String>{
    let db=state.db.clone();
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||{
        let checkouts=checkouts(&db,&root,&repository_id)?;
        let mut page=copilot_history::threads(checkouts.project(),archived)?;
        page.data.extend(checkouts.linked().iter().filter_map(|folder|copilot_history::threads(folder,archived).ok()).flat_map(|page|page.data).map(linked));
        Ok(page)
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn copilot_messages(repository_id:String,thread_id:String,state:State<'_,AppState>)->Result<codex::MessagePage,String>{
    let db=state.db.clone();
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||checkouts(&db,&root,&repository_id)?.find(|folder|copilot_history::messages(folder,&thread_id))).await.map_err(|e|e.to_string())?
}

#[tauri::command]
async fn claude_threads(repository_id:String, archived:bool, state:State<'_,AppState>)->Result<codex::ThreadPage,String>{
    let db=state.db.clone();
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||claude_history::threads(&checkouts(&db,&root,&repository_id)?,archived)).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn claude_messages(repository_id:String,thread_id:String,state:State<'_,AppState>)->Result<codex::MessagePage,String>{
    let db=state.db.clone();
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||claude_history::messages(&checkouts(&db,&root,&repository_id)?,&thread_id)).await.map_err(|e|e.to_string())?
}

#[tauri::command]
async fn codex_threads(repository_id: String, cursor: Option<String>, archived: bool, state: State<'_, AppState>) -> Result<codex::ThreadPage, String> {
    let db = state.db.clone();
    let root = state.data_dir.clone();
    let service = state.codex.clone();
    tauri::async_runtime::spawn_blocking(move || service.threads(&checkouts(&db, &root, &repository_id)?, cursor, archived)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn codex_messages(repository_id: String, thread_id: String, cursor: Option<String>, state: State<'_, AppState>) -> Result<codex::MessagePage, String> {
    let db = state.db.clone();
    let root = state.data_dir.clone();
    let service = state.codex.clone();
    tauri::async_runtime::spawn_blocking(move || service.messages(&checkouts(&db, &root, &repository_id)?, thread_id, cursor)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn codex_update_thread(repository_id: String, thread_id: String, action: String, name: Option<String>, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.clone();
    let root = state.data_dir.clone();
    let service = state.codex.clone();
    tauri::async_runtime::spawn_blocking(move || service.update_thread(&checkouts(&db, &root, &repository_id)?, &thread_id, &action, name.as_deref())).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_identities(state: State<'_,AppState>) -> Result<Vec<Identity>, String> {
    let db=state.db.clone();tauri::async_runtime::spawn_blocking(move||{
    let mut identities = db.identities()?;
    let connected = std::thread::scope(|scope| {
        let checks = identities.iter().map(|identity| {
            let id = identity.id.clone();
            scope.spawn(move || if identity.azure_organization.is_some() { let (connected,error)=azure::connection(identity);(connected,error,None,None) } else { oauth::github_connection(&id) })
        }).collect::<Vec<_>>();
        checks.into_iter().map(|check| check.join().unwrap_or((false,Some("Account verification failed; retry the check.".into()),Some("unknown".into()),None))).collect::<Vec<_>>()
    });
    for (identity, (connected,error,category,retry_after)) in identities.iter_mut().zip(connected) { identity.connected = connected; identity.connection_error=error; identity.connection_failure=category; identity.connection_retry_after_seconds=retry_after; }
    Ok(identities)
    }).await.map_err(|error|error.to_string())?
}

#[tauri::command]
async fn disconnect_github_identity(identity_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || oauth::disconnect_github_identity(&identity_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn github_auth_status() -> Result<GithubAuthStatus, String> {
    tauri::async_runtime::spawn_blocking(move || oauth::auth_status())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn begin_github_oauth(client_id: Option<String>) -> Result<GithubDeviceFlow, String> {
    tauri::async_runtime::spawn_blocking(move || oauth::begin(client_id.as_deref().unwrap_or("")))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn complete_github_oauth(
    client_id: String,
    device_code: String,
    state: State<'_, AppState>,
) -> Result<Option<Identity>, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || oauth::complete(&db, &client_id, &device_code))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn complete_github_token(
    token: String,
    state: State<'_, AppState>,
) -> Result<Identity, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || oauth::identity_from_token(&db, token.trim()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn import_github_cli_identity(state: State<'_, AppState>) -> Result<Identity, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let token = oauth::github_cli_token()?;
        oauth::identity_from_token(&db, &token)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn assign_repository_identity(
    repository_id: String,
    identity_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !identity_id.trim().is_empty() {
            let remote = db
                .list()?
                .into_iter()
                .find(|repo| repo.id == repository_id)
                .and_then(|repo| repo.canonical_remote);
            if let Some(azure_remote) = remote.as_deref().and_then(azure::remote) {
                azure::check_access(&db, &identity_id, &azure_remote)?;
            } else {
                github::ensure_identity_access(&identity_id, remote.as_deref())?;
            }
        }
        db.assign_identity(&repository_id, &identity_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn import_repository(
    path: String,
    state: State<'_, AppState>,
) -> Result<ImportResult, String> {
    let db = state.db.clone();
    let git = state.git.clone();
    let id = tauri::async_runtime::spawn_blocking(move || db.import(&git, Path::new(&path)))
        .await
        .map_err(|error| error.to_string())??;
    let repository = refresh_repository(id, state).await?;
    let mut warnings = Vec::new();
    if repository.canonical_remote.is_none() {
        warnings.push("Imported without a remote; hosted actions are unavailable.".into());
    }
    Ok(ImportResult {
        repository,
        warnings,
    })
}

#[tauri::command]
async fn refresh_repository(
    repository_id: String,
    state: State<'_, AppState>,
) -> Result<Repository, String> {
    let db = state.db.clone();
    let git = state.git.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let repository = db
            .list()?
            .into_iter()
            .find(|r| r.id == repository_id)
            .ok_or("Repository not found")?;
        let previous_remote = repository.canonical_remote.clone();
        let previous_host = repository.host_type.clone();
        let repository = scan(&git, repository)?;
        if repository.canonical_remote != previous_remote || repository.host_type != previous_host {
            db.save_remote(
                &repository_id,
                repository.canonical_remote.as_deref(),
                &repository.host_type,
            )?;
        }
        db.save_snapshot(&repository_id, &repository)?;
        Ok(repository)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn list_branches(
    repository_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<String>, String> {
    let db = state.db.clone();
    let git = state.git.clone();
    tauri::async_runtime::spawn_blocking(move || git.branches(&db.repository_path(&repository_id)?).map_err(|e| e.to_string()))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn branch_listing(repository_id:String,state:State<'_,AppState>)->Result<Vec<branch_listing::Branch>,String>{let db=state.db.clone();let root=state.data_dir.clone();let git=state.git.clone();tauri::async_runtime::spawn_blocking(move||{let path=db.repository_path(&repository_id)?;let names=git.branches(&path).map_err(|e|e.to_string())?;branch_listing::list(&root,&path,&repository_id,names)}).await.map_err(|e|e.to_string())?}
#[tauri::command]
async fn auto_fast_forward(repository_id:String,app:tauri::AppHandle,state:State<'_,AppState>)->Result<Vec<String>,String>{
 let db=state.db.clone();let id=repository_id.clone();
 let updated=tauri::async_runtime::spawn_blocking(move||branch_sync::advance_behind(&db.repository_path(&id)?)).await.map_err(|e|e.to_string())??;
 if !updated.is_empty(){let _=app.emit("automation-git-change",serde_json::json!({"repositoryId":repository_id}));}
 Ok(updated)
}
#[tauri::command]
async fn project_item_activity(repository_id: String, run_ids: Vec<String>, state: State<'_,AppState>) -> Result<Vec<item_activity::ItemActivity>,String> {
    let root=state.data_dir.clone();
    let db=state.db.clone();
    tauri::async_runtime::spawn_blocking(move|| {db.repository_path(&repository_id)?;item_activity::read(&root,&repository_id,&run_ids)}).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn stage_architecture_approval(repository_id: String, name: String, run_id: String, reviewed_sha: String, state: State<'_, AppState>) -> Result<bool, String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        handoffs::stage_architecture_approval(&db.repository_path(&repository_id)?, &name, &run_id, &reviewed_sha)
    }).await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn architecture_checkout_head(repository_id: String, run_id: String, state: State<'_, AppState>) -> Result<String, String> {
    let db = state.db.clone();
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = db.repository_path(&repository_id)?;
        let checkout = automation_worktrees::existing(&root, &path, &repository_id, &run_id)?;
        automation_worktrees::clean_head(&checkout)
    }).await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn architecture_delivery_base(repository_id:String,id:String,claimed:bool,state:State<'_,AppState>)->Result<Option<String>,String>{
    let db=state.db.clone();
    tauri::async_runtime::spawn_blocking(move||handoffs::architecture_delivery_base(&db.repository_path(&repository_id)?,&id,claimed)).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn architecture_approval_revision(repository_id:String,name:String,id:String,state:State<'_,AppState>)->Result<Option<handoffs::ArchitectureApproval>,String>{
    let db=state.db.clone();
    tauri::async_runtime::spawn_blocking(move||{
        let repository = db.repository_path(&repository_id)?;
        handoffs::outgoing_architecture_approval(&repository, &name, &id)
    }).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn architecture_handoff_target(repository_id:String,name:String,id:String,state:State<'_,AppState>)->Result<handoffs::ArchitectureApproval,String>{
    let db=state.db.clone();
    tauri::async_runtime::spawn_blocking(move||handoffs::architecture_target(&db.repository_path(&repository_id)?,&name,&id)).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn architecture_handoff_revision(repository_id:String,name:String,id:String,state:State<'_,AppState>)->Result<String,String>{
    let db=state.db.clone();
    tauri::async_runtime::spawn_blocking(move||handoffs::architecture_revision(&db.repository_path(&repository_id)?,&name,&id)).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn inspect_automation_commit(repository_id:String,sha:String,include_diff:Option<bool>,state:State<'_,AppState>)->Result<architecture_commit::CommitChange,String>{
    let db=state.db.clone();
    tauri::async_runtime::spawn_blocking(move||architecture_commit::inspect(&db.repository_path(&repository_id)?,&sha,include_diff.unwrap_or(false))).await.map_err(|error|error.to_string())?
}
/// The approved delivery that a merge commit brings up to date, if any.
#[tauri::command]
async fn automation_reconciliation(repository_id: String, sha: String, state: State<'_, AppState>) -> Result<Option<native_delivery::reconciled::Reconciliation>, String> {
    let (db, git, root) = (state.db.clone(), state.git.clone(), state.data_dir.clone());
    tauri::async_runtime::spawn_blocking(move || {
        native_delivery::reconciled::find(&git, &db.repository_path(&repository_id)?, &root, &repository_id, &sha)
    }).await.map_err(|error| error.to_string())?
}
#[tauri::command]
async fn repository_commit_origins(repository_id:String,state:State<'_,AppState>)->Result<std::collections::HashMap<String,Vec<String>>,String>{let root=state.data_dir.clone();tauri::async_runtime::spawn_blocking(move||commit_provenance::repository_commits(&root,&repository_id)).await.map_err(|e|e.to_string())}
#[tauri::command]
async fn repository_automation_logs(repository_id:String,state:State<'_,AppState>)->Result<Vec<automation_logs::Summary>,String>{
 let root=state.data_dir.clone();tauri::async_runtime::spawn_blocking(move||automation_logs::list_repository(&root,&repository_id)).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn branch_sync_status(repository_id:String,branch:String,state:State<'_,AppState>)->Result<branch_sync::Status,String>{let db=state.db.clone();tauri::async_runtime::spawn_blocking(move||branch_sync::status(&db.repository_path(&repository_id)?,&branch)).await.map_err(|e|e.to_string())?}
#[tauri::command]
async fn change_branch(repository_id:String,branch:String,create:bool,base:String,app:tauri::AppHandle,state:State<'_,AppState>)->Result<(),String>{
    let _project_activity=repository_activity::change(&repository_id)?;
    let db=state.db.clone();let git=state.git.clone();let id=repository_id.clone();
    tauri::async_runtime::spawn_blocking(move||{let path=db.repository_path(&id)?;git.change_branch(&path,&branch,create,&base)}).await.map_err(|e|e.to_string())??;
    let _=app.emit("automation-git-change",serde_json::json!({"repositoryId":repository_id}));Ok(())
}
#[tauri::command]
async fn fast_forward_branch(repository_id:String,branch:String,app:tauri::AppHandle,state:State<'_,AppState>)->Result<branch_sync::Status,String>{let db=state.db.clone();let id=repository_id.clone();let result=tauri::async_runtime::spawn_blocking(move||branch_sync::advance(&db.repository_path(&id)?,&branch)).await.map_err(|e|e.to_string())?;let _=app.emit("automation-git-change",serde_json::json!({"repositoryId":repository_id}));result}
#[tauri::command]
async fn branch_removal_plan(repository_id:String,branch:String,state:State<'_,AppState>)->Result<branch_removal::Plan,String>{
    let db=state.db.clone();
    let remote=std::env::var("REMOTE").ok().filter(|value|!value.is_empty()).unwrap_or_else(||"origin".into());
    tauri::async_runtime::spawn_blocking(move||branch_removal::plan(&db.repository_path(&repository_id)?,&branch,Some(&remote))).await.map_err(|error|error.to_string())?
}
#[tauri::command]
async fn remove_branch(repository_id:String,plan:branch_removal::Plan,confirmed_unmerged_head:Option<String>,state:State<'_,AppState>)->Result<branch_removal::ResultDetails,String>{
    let db=state.db.clone();
    tauri::async_runtime::spawn_blocking(move||branch_removal::remove(&db.repository_path(&repository_id)?,plan,confirmed_unmerged_head.as_deref())).await.map_err(|error|error.to_string())?
}

#[tauri::command]
async fn commit_history(repository_id: String, branch: Option<String>, skip: u32, state: State<'_,AppState>) -> Result<Vec<models::Commit>, String> {
    let db = state.db.clone();
    let git=state.git.clone();
    tauri::async_runtime::spawn_blocking(move||git.history(&db.repository_path(&repository_id)?, branch.as_deref(), skip).map_err(|e| e.to_string())).await.map_err(|error|error.to_string())?
}

#[tauri::command]
async fn reorder_repositories(repository_ids: Vec<String>, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.reorder(&repository_ids)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn update_repository(repository_id:String,update:RepositoryUpdate,state:State<'_,AppState>)->Result<Repository,String>{
    let db=state.db.clone();let git=state.git.clone();
    tauri::async_runtime::spawn_blocking(move||repository_creation::configure(&db,&git,&repository_id,update)).await.map_err(|error|error.to_string())?
}

#[tauri::command]
async fn remove_repository(repository_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || db.remove(&repository_id)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn create_repository(update:RepositoryUpdate,state:State<'_,AppState>)->Result<ImportResult,String>{
    let db=state.db.clone();let git=state.git.clone();
    tauri::async_runtime::spawn_blocking(move||repository_creation::create(&db,&git,update)).await.map_err(|error|error.to_string())?
}

#[tauri::command]
async fn delivery_producer_readiness(
    repository_id: String,
    name: String,
    id: String,
    state: State<'_, AppState>,
) -> Result<native_delivery::ProducerReadiness, String> {
    let db = state.db.clone();
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        native_delivery::producer_readiness(
            &db.repository_path(&repository_id)?,
            &data,
            &repository_id,
            &name,
            &id,
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn deliver_automation_approval(
    repository_id: String,
    route: String,
    id: String,
    run_id: String,
    outputs: Vec<String>,
    allow_merge: bool,
    state: State<'_, AppState>,
) -> Result<native_delivery::DeliveryResult, String> {
    let db = state.db.clone();
    let git = state.git.clone();
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = db.repository_path(&repository_id)?;
        let _job = repository_activity::wait_job(&repository_id)?;
        let _awake = awake::acquire();
        native_delivery::deliver(
            &git, &path, &data, &repository_id, &route, &id, &run_id,
            &outputs, allow_merge, Some(&db),
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn run_git_action(
    repository_id: String,
    operation: String,
    args: Value,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let db = state.db.clone();
    let owned: Vec<String> = match operation.as_str() {
        "fetch" => vec!["fetch".into(), "--prune".into()],
        "pull" => vec!["pull".into(), "--ff-only".into()],
        "push" => vec!["push".into()],
        "stage" => vec![
            "add".into(),
            "--".into(),
            args.get("path")
                .and_then(Value::as_str)
                .ok_or("stage requires a path")?
                .into(),
        ],
        "unstage" => vec![
            "restore".into(),
            "--staged".into(),
            "--".into(),
            args.get("path")
                .and_then(Value::as_str)
                .ok_or("unstage requires a path")?
                .into(),
        ],
        "commit" => vec![
            "commit".into(),
            "-m".into(),
            args.get("message")
                .and_then(Value::as_str)
                .ok_or("commit requires a message")?
                .into(),
        ],
        other => return Err(format!("Unsupported Git operation: {other}")),
    };
    let git = state.git.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = db.repository_path(&repository_id)?;
        let _job = repository_activity::wait_job(&repository_id)?;
        let _awake = awake::acquire();
        let refs: Vec<&str> = owned.iter().map(String::as_str).collect();
        git.mutate(&path, &refs).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(serde::Deserialize)]
struct EditorFile {
    path: String,
    line: Option<u32>,
    column: Option<u32>,
}

fn resolve_editor_file(root: &std::path::Path, file: &EditorFile) -> Result<std::path::PathBuf, String> {
    let path = std::path::Path::new(&file.path);
    if file.path.is_empty()
        || file.path.chars().any(char::is_control)
        || path.is_absolute()
        || path.components().any(|component| {
            matches!(
                component,
                std::path::Component::ParentDir
                    | std::path::Component::RootDir
                    | std::path::Component::Prefix(_)
            )
        })
    {
        return Err("Invalid local file link.".into());
    }
    let root = root
        .canonicalize()
        .map_err(|_| "The linked project folder is unavailable.".to_string())?;
    let resolved = std::fs::canonicalize(root.join(path))
        .map_err(|_| "This file is unavailable on this device.".to_string())?;
    if !resolved.starts_with(&root) || !resolved.is_file() {
        return Err("This file is unavailable on this device.".into());
    }
    Ok(resolved)
}

#[tauri::command]
async fn open_in_editor(
    repository_id: String,
    file: Option<EditorFile>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = db.repository_path(&repository_id)?;
        let mut editor = Command::new("code");
        if let Some(file) = file {
            let resolved = resolve_editor_file(&root, &file)?;
            let mut location = resolved.into_os_string();
            if let Some(line) = file.line.filter(|line| *line > 0) {
                location.push(format!(":{line}"));
                if let Some(column) = file.column.filter(|column| *column > 0) {
                    location.push(format!(":{column}"));
                }
            }
            editor.arg("--goto").arg(location);
        } else {
            editor.arg(root);
        }
        let status = editor
            .status()
            .map_err(|error| format!("Could not launch VS Code: {error}"))?;
        if !status.success() {
            return Err(format!("VS Code could not open the target ({status})."));
        }
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn open_hosted_repository(repository_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let repo = db.list()?.into_iter().find(|r| r.id == repository_id).ok_or("Repository not found")?;
        let url = repo.canonical_remote.ok_or("This repository has no hosted remote")?;
        open_url::that(url).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn open_local_folder(repository_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let path = db.repository_path(&repository_id)?;
        open_url::that(path.to_string_lossy().into_owned()).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())?
}

fn permitted_email_link(value:&str)->bool {
 if value.chars().any(char::is_control){return false;}
 let Ok(url)=url::Url::parse(value)else{return false;};
 matches!(url.scheme(),"http"|"https")&&url.host_str().is_some() || url.scheme()=="mailto"
}
#[tauri::command]
async fn open_project_webmail(repository_id:String,state:State<'_,AppState>)->Result<(),String>{
    let db=state.db.clone();let root=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move||{
        db.repository_path(&repository_id)?;
        let config=feedback::config(&root,&repository_id)?.ok_or("Configure email for this project first")?;
        open_url::that(feedback::webmail_url(&config)?).map_err(|error|error.to_string())
    }).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn open_email_link(url:String)->Result<(),String>{
    tauri::async_runtime::spawn_blocking(move||{if !permitted_email_link(&url){return Err("Email link protocol is not permitted".into());}open_url::that(url).map_err(|error|error.to_string())}).await.map_err(|e|e.to_string())?
}
#[tauri::command]
async fn open_external_url(url: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !permitted_external_url(&url) {
            return Err("External URL is not permitted".into());
        }
        open_url::that(url).map_err(|e| e.to_string())
    }).await.map_err(|e| e.to_string())?
}

fn permitted_external_url(url:&str)->bool{
    azure::permitted_url(url) || permitted_github_url(url) || permitted_github_issue_url(url) || feedback::documentation_url(url) || matches!(url, "https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate" | "https://help.gnome.org/seahorse/keyring-unlock.html" | "https://docs.kde.org/stable_kf6/en/kwalletmanager/kwalletmanager/introduction.html" | "https://platform.openai.com/settings/organization/billing/" | "https://platform.openai.com/api-keys" | "https://cursor.com/dashboard" | "https://cursor.com/dashboard/spending" | "https://claude.ai/settings/usage" | "https://developers.openai.com/codex/cli/" | "https://cursor.com/docs/cli/installation" | "https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli" | "https://code.claude.com/docs/en/setup")
}

#[cfg(test)]
mod external_url_tests {
    use std::fs;

    #[test] fn email_links_allow_browser_and_mail_only(){for link in ["https://example.org/path","http://example.org","mailto:hello@example.org"]{assert!(super::permitted_email_link(link));}for link in ["javascript:alert(1)","file:///etc/passwd","data:text/html,test","https://example.org\n"]{assert!(!super::permitted_email_link(link));}}
    #[test]
    fn editor_files_must_resolve_inside_the_linked_project() {
        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::NamedTempFile::new().unwrap();
        let inside = root.path().join("src");
        fs::create_dir(&inside).unwrap();
        fs::write(inside.join("main.rs"), "fn main() {}").unwrap();

        let valid = super::EditorFile {
            path: "src/main.rs".into(),
            line: Some(1),
            column: None,
        };
        assert_eq!(
            super::resolve_editor_file(root.path(), &valid).unwrap(),
            fs::canonicalize(inside.join("main.rs")).unwrap()
        );

        for path in ["../outside.rs", outside.path().to_string_lossy().as_ref(), "/tmp/outside.rs"] {
            let invalid = super::EditorFile {
                path: path.into(),
                line: None,
                column: None,
            };
            assert!(super::resolve_editor_file(root.path(), &invalid).is_err(), "{path}");
        }
    }
    use super::permitted_external_url;
    #[test]
    fn github_issue_links_are_allowed_without_opening_arbitrary_destinations() {
        for value in [
            "https://github.com/1100soft/mountlet-report/issues/49",
            "https://github.com/org/project/issues/1/",
        ] {
            assert!(permitted_external_url(value));
        }
        for value in [
            "http://github.com/org/project/issues/1",
            "https://github.com.evil.test/org/project/issues/1",
            "https://github.com@evil.test/org/project/issues/1",
            "https://user@github.com/org/project/issues/1",
            "https://github.com:444/org/project/issues/1",
            "https://github.com/org/project/issues/1?redirect=https://evil.test",
            "https://github.com/org/project/issues/not-a-number",
            "https://github.com/org/project/issues/0",
            "https://github.com/org/project/issues/1/extra",
            "https://github.com/org/project/issues/1\n",
        ] {
            assert!(!permitted_external_url(value), "{value}");
        }
    }
    #[test]
    fn usage_pages_are_permitted(){
        for url in ["https://help.gnome.org/seahorse/keyring-unlock.html","https://docs.kde.org/stable_kf6/en/kwalletmanager/kwalletmanager/introduction.html","https://cursor.com/dashboard/spending","https://claude.ai/settings/usage","https://github.com/settings/copilot","https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli","https://code.claude.com/docs/en/setup"]{
            assert!(permitted_external_url(url),"{url}");
        }
        assert!(!permitted_external_url("https://cursor.com/dashboard/spending?redirect=https://example.com"));
        assert!(!permitted_external_url("https://help.gnome.org/seahorse/keyring-unlock.html?redirect=https://example.com"));
    }
}

fn permitted_github_issue_url(value: &str) -> bool {
    if value.trim() != value || value.chars().any(char::is_control) {
        return false;
    }
    let Ok(url) = url::Url::parse(value) else {
        return false;
    };
    if url.scheme() != "https"
        || url.host_str() != Some("github.com")
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return false;
    }
    let parts: Vec<_> = url.path().trim_matches('/').split('/').collect();
    parts.len() == 4
        && parts[..2].iter().all(|part| {
            !part.is_empty()
                && *part != "."
                && *part != ".."
                && part
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
        })
        && parts[2] == "issues"
        && parts[3].parse::<u64>().is_ok_and(|n| n > 0)
}

fn permitted_github_url(url: &str) -> bool {
    let Ok(parsed) = url::Url::parse(url) else {
        return false;
    };
    if parsed.scheme() != "https" || parsed.host_str() != Some("github.com") {
        return false;
    }
    if parsed.query().is_none() && parsed.fragment().is_none() && parsed.username().is_empty() && parsed.password().is_none() {
        let parts: Vec<_> = parsed.path().trim_matches('/').split('/').collect();
        if parts.len() == 2 && parts.iter().all(|part| !part.is_empty() && part.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))) {
            return true;
        }
    }
    matches!(
        parsed.path(),
        "/login/device" | "/login/device/" | "/settings/tokens" | "/settings/tokens/" | "/settings/tokens/new"
    )
}

mod open_url {
    use std::process::Command;
    pub fn that(url: String) -> std::io::Result<()> {
        #[cfg(target_os = "windows")]
        {
            Command::new("cmd")
                .args(["/C", "start", "", &url])
                .spawn()?;
        }
        #[cfg(target_os = "macos")]
        {
            Command::new("open").arg(url).spawn()?;
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            Command::new("xdg-open").arg(url).spawn()?;
        }
        Ok(())
    }
}

fn show_dashboard(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

pub fn run() {
    commit_provenance::detach_inherited_tracking();
    for key in ["CERBERUS_EMAIL_ATTACHMENT_DIR","CERBERUS_EMAIL_DATA_DIR","CERBERUS_EMAIL_ROOT_FOLDER","CERBERUS_PROJECT_ID","CERBERUS_PROJECT_NAME","CERBERUS_PROJECT_PATH","CERBERUS_EMAIL_PROJECT","CERBERUS_EMAIL_TOOL","CERBERUS_EMAIL_READ_ONLY","CERBERUS_FEEDBACK_ROOT","CERBERUS_FEEDBACK_REPOSITORY","CERBERUS_FEEDBACK_TOOL","CERBERUS_FEEDBACK_READ_ONLY"] {std::env::remove_var(key);}
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data = app.path().app_data_dir()?;
            let db = Database::open(data.join("gitcerberus.db")).map_err(std::io::Error::other)?;
            cursor_notifications::start(app.handle().clone());
            agent_activity_watcher::start(app.handle().clone(),data.clone());
            app.manage(AppState {
                conversations:Arc::new(conversation_store::ConversationStore::open(&data).map_err(std::io::Error::other)?),
                db: Arc::new(db),
                git: GitService::default(),
                agents: Arc::new(agents::Agents::default()),
                drafts: Arc::new(draft_runs::DraftRuns::default()),
                repository_watchers: Arc::new(repository_watcher::RepositoryWatchers::default()),
                chatgpt:Arc::new(chatgpt_accounts::ChatgptAccounts::default()),
                setup_terminal: Arc::new(setup_terminal::SetupTerminal::default()),
                data_dir: data.clone(),
                cursor: Arc::new(cursor::CursorService::new(data.join("cursor-executable.txt"))),
                codex: Arc::new(codex::CodexService::new(data.join("codex-executable.txt"))),
            });

            let open = MenuItem::with_id(app, "open", "Open GitCerberus", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;
            let tray = TrayIconBuilder::with_id("main")
                .icon(
                    app.default_window_icon()
                        .cloned()
                        .expect("application icon missing"),
                )
                .tooltip("GitCerberus — repository guardian")
                .menu(&menu);
            // Linux tray hosts (including Plasma and AppIndicator-compatible GNOME
            // extensions) own click/menu behavior. Keep the default menu-on-click
            // there; other platforms use a direct left-click to restore the window.
            #[cfg(not(target_os = "linux"))]
            let tray = tray.show_menu_on_left_click(false);
            tray.on_menu_event(|app, event| match event.id().as_ref() {
                "open" => show_dashboard(app),
                "quit" => app.exit(0),
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    show_dashboard(tray.app_handle());
                }
            })
            .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![list_plans,active_plans,save_plan,finish_plan_turn,plan_guide,set_plan_status,delete_plan,workflow_config_sync,workflow_config_read,workflow_config_open, workflow_config_pending_update, workflow_config_acknowledge_update,
            provider_setup_status, set_provider_path,
            chatgpt_settings, assign_chatgpt_account, begin_chatgpt_login, poll_chatgpt_login, cancel_chatgpt_login, disconnect_chatgpt,
            external_identities, external_identity_snapshot, external_identity_settings, assign_external_identity, default_external_identity, login_external_identity, logout_external_identity,
            copilot_repository_snapshot,
            read_architect_state,
            save_architect_state,
            save_agent_conversation,
            agent_conversations, agent_conversation_page, read_agent_conversation,
            local_activity_presence,
            cleanup_automation_checkout,
            agent_profiles,
            chatgpt_capabilities,
            save_agent_profile,
            remove_agent_profile,
            run_agent,
            run_cerberus_agent,
            provider_capabilities,
            agent_resume_status,
            cancel_agent,
            prompt_capability,
            submit_saved_prompt,
            run_new_agent_conversation,
            cancel_draft,
            run_automation_shell,
            script_runtime_platform,
            script_runtime_settings,
            save_script_runtime,
            check_script_runtime,
            script_runtime_candidates,
            watch_automation_repositories,
            repository_changed_lines,
            repository_changed_lines_batch,
            repository_change_summary,
            repository_commit_state,
            repository_commit_states_batch,
            delete_automation_log, claim_automation_resume, reserve_automation_retry, release_automation_retry, automation_retry_successor_active,
            automation_history_pending,
            automation_history_finish,
            sweep_automation_checkouts,
            write_automation_log,
            list_automation_logs,
            repository_automation_logs,
            automation_reconciliation, repository_commit_origins, inspect_automation_commit, architecture_handoff_revision, architecture_approval_revision, architecture_handoff_target, architecture_delivery_base, architecture_checkout_head, stage_architecture_approval,
            feedback_commands::sync_email_senders,
            project_item_activity,
            issue_feedback_commands::issue_feedback_settings,
            issue_feedback_commands::save_issue_feedback_settings,
            issue_feedback_commands::issue_feedback_scope,
            issue_feedback_commands::issue_feedback_request,
            feedback_commands::feedback_config,
            feedback_commands::save_feedback_config,
            feedback_commands::feedback_setup,
            feedback_commands::feedback_folder_batch,
            feedback_commands::feedback_request,
            read_automation_log,
            handoff_output_path,
            publish_handoff, review_handoff_verdict,
            has_pending_handoff,
            handoff_settings,
            save_handoff_settings,
            list_matching_handoffs,
            claim_selected_handoff,
            claim_handoff, fork_handoff_claim,
            retry_handoff,
            handoff_retained,
            finish_handoff,
            release_handoff,
            cleanup_stale_handoffs,
            install_provider,
            cancel_provider_install,
            configure_cursor,
            claude_threads, claude_messages, copilot_threads, copilot_messages,
            cursor_threads,
            cursor_messages,
            cursor_archive_thread,
            configure_codex,
            codex_account,
            codex_login,
            codex_cancel_login,
            codex_threads,
            codex_messages,
            codex_update_thread,
            list_repositories, sync_repository_remotes,
            github_repositories,
            azure_connect, open_azure_token_settings, azure_disconnect, azure_projects, azure_repositories, clone_azure_repository,
            github_organizations,
            github_ci_runs, retry_ci_startup,
            github_repository_events,
            repository_folder_picker::select_link_repository_folder,
            link_repository_folder,
            clone_github_repository,
            open_in_cursor,
            list_branches, branch_listing, auto_fast_forward, branch_sync_status, change_branch, fast_forward_branch, branch_removal_plan, remove_branch,
            commit_history,
            list_identities,
            disconnect_github_identity,
            begin_github_oauth,
            complete_github_oauth,
            complete_github_token,
            import_github_cli_identity,
            github_auth_status,
            assign_repository_identity,
            import_repository,
            create_repository,
            refresh_repository,
            reorder_repositories,
            update_repository,
            remove_repository,
            run_git_action, deliver_automation_approval, delivery_producer_readiness,
            open_in_editor,
            open_hosted_repository,
            open_local_folder,
            open_external_url, open_email_link, open_project_webmail
        ])
        .build(tauri::generate_context!())
        .expect("error while building GitCerberus")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::ExitRequested { .. }) { app.state::<AppState>().agents.cancel_all(); }
        });
}

#[cfg(test)] mod codex_catalog_tests {
 use super::*;
 #[test] fn signed_out_account_keeps_runtime_catalog_without_reading_usage(){
  let mut calls=Vec::new();
  let result=codex_capabilities(|method,_|{calls.push(method.to_owned());match method{"account/read"=>Ok(serde_json::json!({"account":null})),"model/list"=>Ok(serde_json::json!({"data":[{"model":"gpt-6.1-sol"},{"model":"gpt-6-luna"}],"nextCursor":null})),_=>panic!("Usage must not be read for an unverified account")}},None,vec![]).unwrap();
  assert_eq!(result["models"].as_array().unwrap().len(),2);assert_eq!(result["models"][0]["model"],"gpt-6.1-sol");assert!(result["usage"].is_null());assert!(!result["usageError"].as_str().unwrap().is_empty());assert_eq!(calls,vec!["account/read","model/list"]);
 }
 #[test] fn verified_account_retains_paginated_catalog_and_usage(){
  let result=codex_capabilities(|method,params|Ok(match method{"account/read"=>serde_json::json!({"account":{"type":"chatgpt","email":"test@example.test"}}),"model/list" if params["cursor"].is_null()=>serde_json::json!({"data":[{"model":"first"}],"nextCursor":"page-two"}),"model/list"=>serde_json::json!({"data":[{"model":"second"}],"nextCursor":null}),"account/rateLimits/read"=>serde_json::json!({"rateLimits":{}}),_=>panic!("Unexpected request")}),Some("test@example.test"),vec![]).unwrap();
  assert_eq!(result["models"].as_array().unwrap().len(),2);assert!(!result["usage"].is_null());assert!(result["usageError"].is_null());
 }
}
