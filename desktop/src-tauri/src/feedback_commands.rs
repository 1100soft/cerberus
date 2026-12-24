use super::{feedback, issue_feedback, sender_sync, AppState};
use serde_json::Value;
use tauri::State;

#[tauri::command]
pub(super) async fn sync_email_senders(repository_id:String,config:Option<feedback::Config>,token:Option<String>,push:bool,state:State<'_,AppState>)->Result<feedback::Config,String>{let db=state.db.clone();let root=state.data_dir.clone();tauri::async_runtime::spawn_blocking(move||{db.repository_path(&repository_id)?;sender_sync::synchronize(&root,&repository_id,config,token,push)}).await.map_err(|e|e.to_string())?}

#[tauri::command]
pub(super) async fn issue_feedback_settings(
    state: State<'_, AppState>,
) -> Result<issue_feedback::Settings, String> {
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || issue_feedback::settings(&root))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(super) async fn save_issue_feedback_settings(
    settings: issue_feedback::Settings,
    acquire_existing: Option<bool>,
    state: State<'_, AppState>,
) -> Result<issue_feedback::SaveOutcome, String> {
    let root = state.data_dir.clone();
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || issue_feedback::save_with_acquisition(&root, &db, settings, acquire_existing.unwrap_or(false)))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(super) async fn issue_feedback_scope(
    repository_id: String,
    state: State<'_, AppState>,
) -> Result<Option<issue_feedback::Scope>, String> {
    let root = state.data_dir.clone();
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || issue_feedback::scope(&root, &db, &repository_id))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(super) async fn issue_feedback_request(
    repository_id: String,
    request: issue_feedback::Request,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let root = state.data_dir.clone();
    let db = state.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        issue_feedback::execute(&root, &db, &repository_id, request, false)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(super) async fn feedback_config(
    repository_id: String,
    state: State<'_, AppState>,
) -> Result<Option<feedback::Config>, String> {
    let db = state.db.clone();
    let root = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        db.repository_path(&repository_id)?;
        feedback::config(&root, &repository_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(super) async fn save_feedback_config(repository_id:String,config:feedback::Config,password:Option<String>,state:State<'_,AppState>)->Result<(),String>{let db=state.db.clone();let root=state.data_dir.clone();tauri::async_runtime::spawn_blocking(move||{db.repository_path(&repository_id)?;feedback::save(&root,&repository_id,config,password)}).await.map_err(|e|e.to_string())?}
#[tauri::command]
pub(super) async fn feedback_setup(repository_id:String,config:feedback::Config,password:Option<String>,parent:Option<String>,name:Option<String>,operation:Option<String>,state:State<'_,AppState>)->Result<Vec<feedback::FolderNode>,String>{let db=state.db.clone();let root=state.data_dir.clone();tauri::async_runtime::spawn_blocking(move||{db.repository_path(&repository_id)?;feedback::setup_operation(&root,&repository_id,config,password,parent,name,operation)}).await.map_err(|e|e.to_string())?}
#[tauri::command]
pub(super) async fn feedback_folder_batch(repository_id:String,config:feedback::Config,password:Option<String>,operations:Vec<feedback::FolderOperation>,state:State<'_,AppState>)->Result<feedback::FolderBatch,String>{let db=state.db.clone();let root=state.data_dir.clone();tauri::async_runtime::spawn_blocking(move||{db.repository_path(&repository_id)?;feedback::setup_batch(&root,&repository_id,config,password,operations)}).await.map_err(|e|e.to_string())?}
#[tauri::command]
pub(super) async fn feedback_request(repository_id:String,request:feedback::Request,state:State<'_,AppState>)->Result<serde_json::Value,String>{let db=state.db.clone();let root=state.data_dir.clone();tauri::async_runtime::spawn_blocking(move||{db.repository_path(&repository_id)?;feedback::execute(&root,&repository_id,request)}).await.map_err(|e|e.to_string())?}
