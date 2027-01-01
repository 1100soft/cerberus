use super::{feedback, sender_sync, AppState};
use tauri::State;

#[tauri::command]
pub(super) async fn sync_email_senders(repository_id:String,config:Option<feedback::Config>,token:Option<String>,push:bool,state:State<'_,AppState>)->Result<feedback::Config,String>{let db=state.db.clone();let root=state.data_dir.clone();tauri::async_runtime::spawn_blocking(move||{db.repository_path(&repository_id)?;sender_sync::synchronize(&root,&repository_id,config,token,push)}).await.map_err(|e|e.to_string())?}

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
