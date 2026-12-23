//! Explicit new-copy action; destination is always chosen by the OS dialog.
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::io;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri_plugin_dialog::DialogExt;

const MAX_COPY_BYTES: usize = 256 * 1024 * 1024;
const MAX_PROJECT_COPY_BYTES: usize = 64 * 1024 * 1024;

#[derive(Clone, Copy)]
enum CopyKind {
    Manuscript,
    ResearchProject,
}
impl CopyKind {
    fn suffix(self) -> &'static str {
        match self { Self::Manuscript => ".omi.json", Self::ResearchProject => ".omi-project.json" }
    }
    fn max_bytes(self) -> usize {
        match self { Self::Manuscript => MAX_COPY_BYTES, Self::ResearchProject => MAX_PROJECT_COPY_BYTES }
    }
    fn file_name(self) -> &'static str {
        match self { Self::Manuscript => "manuscript-copy.omi.json", Self::ResearchProject => "OMI-project-rescue.omi-project.json" }
    }
    fn filter(self) -> &'static str {
        match self { Self::Manuscript => "Open Manuscript", Self::ResearchProject => "OMI research project" }
    }
}

fn verify_rescue_transport(serialized: &str, size_bytes: usize, expected_sha256: &str) -> Result<(), String> {
    let bytes = serialized.as_bytes();
    if bytes.is_empty() || bytes.len() > MAX_PROJECT_COPY_BYTES || bytes.len() != size_bytes {
        return Err("Research project rescue size mismatch.".into());
    }
    let digest: String = Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect();
    if digest != expected_sha256 {
        return Err("Research project rescue SHA-256 mismatch.".into());
    }
    Ok(())
}

static DIALOG_ACTIVE: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AtomicCopyReceipt {
    directory_synced: bool,
    location_current: bool,
}

fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message)
}

#[cfg(target_os = "linux")]
#[path = "atomic_new_copy_linux.rs"]
mod platform;

#[cfg(target_os = "windows")]
#[path = "atomic_new_copy_windows.rs"]
mod platform;

#[cfg(target_os = "macos")]
#[path = "atomic_new_copy_macos.rs"]
mod platform;

use platform::PreparedCopy;

struct DialogGuard;
impl Drop for DialogGuard {
    fn drop(&mut self) {
        DIALOG_ACTIVE.store(false, Ordering::Release);
    }
}

#[tauri::command]
pub async fn save_atomic_new_copy(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    serialized: String,
) -> Result<Option<AtomicCopyReceipt>, String> {
    save_copy(webview, app, serialized, CopyKind::Manuscript).await
}

// The frontend has already validated the canonical project and receipt. The
// native boundary independently verifies the byte transport before opening any
// picker; it never deserializes, migrates or normalizes the project.
#[tauri::command]
pub async fn save_verified_project_rescue(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    serialized: String,
    size_bytes: usize,
    expected_sha256: String,
) -> Result<Option<AtomicCopyReceipt>, String> {
    if webview.label() != "main" {
        return Err("Only the Studio main WebView may save a new copy.".into());
    }
    verify_rescue_transport(&serialized, size_bytes, &expected_sha256)?;
    save_copy(webview, app, serialized, CopyKind::ResearchProject).await
}

async fn save_copy(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    serialized: String,
    kind: CopyKind,
) -> Result<Option<AtomicCopyReceipt>, String> {
    if webview.label() != "main" {
        return Err("Only the Studio main WebView may save a new copy.".into());
    }
    if serialized.is_empty() || serialized.len() > kind.max_bytes() {
        return Err("Copy exceeds the supported size limit.".into());
    }
    DIALOG_ACTIVE.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .map_err(|_| "Another atomic copy dialog is active.".to_string())?;
    let guard = DialogGuard;
    let parent = webview.window();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let selected = app.dialog().file()
            .set_parent(&parent)
            .set_file_name(kind.file_name())
            .add_filter(kind.filter(), &["json"])
            .blocking_save_file();
        let Some(selected) = selected else { return Ok(None); };
        let target = selected.into_path()
            .map_err(|_| "Choose a local filesystem destination.".to_string())?;
        let prepared = match kind {
            CopyKind::Manuscript => PreparedCopy::prepare(&target, serialized.as_bytes()),
            CopyKind::ResearchProject => PreparedCopy::prepare_with_kind(&target, serialized.as_bytes(), kind),
        }
            .map_err(|error| format!("Atomic copy preparation failed: {error}. No direct-write fallback was attempted."))?;
        prepared.publish().map(Some)
            .map_err(|error| format!("Atomic copy publication failed: {error}. Choose an unused name on a supported filesystem; no existing file was overwritten."))
    }).await.map_err(|error| format!("Atomic copy task did not complete: {error}"))?
}


#[cfg(test)]
#[path = "atomic_new_copy_crash_tests.rs"]
mod crash_tests;
