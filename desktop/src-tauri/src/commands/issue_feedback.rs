use crate::{issue_feedback, AppState};
use serde_json::Value;
use tauri::State;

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
    tauri::async_runtime::spawn_blocking(move || {
        issue_feedback::save_with_acquisition(
            &root,
            &db,
            settings,
            acquire_existing.unwrap_or(false),
        )
    })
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
