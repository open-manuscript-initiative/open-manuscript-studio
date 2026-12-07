//! Narrow IPC adapter: target must already be authorized by a native dialog.
use std::{path::PathBuf, sync::Mutex};
use tauri_plugin_fs::FsExt;

#[path = "native_existing_write.rs"]
mod storage;
static SAVES: Mutex<()> = Mutex::new(());

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveReceipt {
    directory_synced: bool,
    location_current: bool,
}

#[tauri::command]
pub async fn save_manuscript_atomically(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    path: String,
    serialized: String,
    expected_digest: Option<String>,
) -> Result<SaveReceipt, String> {
    if webview.label() != "main" || serialized.is_empty() || serialized.len() > 256 * 1024 * 1024 {
        return Err("Invalid native manuscript save request.".into());
    }
    let target = PathBuf::from(path);
    let scope = app.fs_scope();
    if !target.is_absolute() || !scope.is_allowed(&target) {
        return Err("Select the manuscript in a native file dialog before saving it.".into());
    }
    // No parent-directory scope is granted to JavaScript. Only Rust creates
    // its owned sibling stage, after checking the selected target's scope.
    tauri::async_runtime::spawn_blocking(move || {
        let _lock = SAVES.lock().map_err(|_| "A prior native save did not complete. Reopen the working file.".to_string())?;
        if !scope.is_allowed(&target) { return Err("The selected file's authorization changed.".into()); }
        let result = storage::save(&target, serialized.as_bytes(), expected_digest.as_deref())
            .map_err(|e| format!("Safe manuscript save did not complete: {e}. Keep the recovery checkpoint and save a separate copy; no direct-write fallback was attempted."))?;
        if !result.location_current { return Err("Manuscript was published, but its directory moved. Keep the editor open and choose a new destination.".into()); }
        Ok(SaveReceipt { directory_synced: result.directory_synced, location_current: result.location_current })
    }).await.map_err(|e| format!("Native save task stopped: {e}. Keep the recovery checkpoint."))?
}
