#[cfg(desktop)]
mod updater;

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
mod atomic_new_copy;

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
mod native_manuscript_save;

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
mod native_workstation;

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
mod native_workstation_package;

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
mod native_workstation_catalog;

#[cfg(target_os = "android")]
mod opened_documents;

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
mod windows_opened_document;

#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
#[tauri::command]
async fn take_windows_opened_document(
    webview: tauri::Webview,
    document: tauri::State<'_, windows_opened_document::WindowsOpenedDocument>,
) -> Result<tauri::ipc::Response, String> {
    if webview.label() != "main" || !cfg!(target_os = "windows") {
        return Err("Only the Windows Studio main WebView can receive an activated document.".into());
    }
    let path = document.take_path()?;
    let bytes = tauri::async_runtime::spawn_blocking(move || windows_opened_document::read_document(path))
        .await.map_err(|_| "Unable to finish reading the activated OMI document.".to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(target_os = "android")]
mod editor_memory;

#[cfg(mobile)]
fn install_mobile_crypto_provider() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(mobile)]
    install_mobile_crypto_provider();

    // The persisted-scope plugin must be registered after the filesystem
    // plugin. It restores only paths the author explicitly granted through a
    // native dialog, so synchronized folders remain usable after a restart
    // without broadening the static filesystem capability.
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_persisted_scope::init());

    #[cfg(target_os = "windows")]
    let builder = builder.manage(windows_opened_document::WindowsOpenedDocument::from_args(std::env::args_os().skip(1)));

    #[cfg(any(target_os = "linux", target_os = "macos"))]
    let builder = builder.manage(windows_opened_document::WindowsOpenedDocument::default());

    #[cfg(target_os = "android")]
    let builder = builder.plugin(tauri_plugin_android_updater::init());

    #[cfg(target_os = "android")]
    let builder = builder
        .manage(opened_documents::OpenedDocuments::default())
        .invoke_handler(tauri::generate_handler![opened_documents::take_opened_documents, editor_memory::editor_memory_info]);

    #[cfg(all(desktop, not(any(target_os = "linux", target_os = "windows", target_os = "macos"))))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        updater::desktop_updates_managed,
        updater::check_for_update,
        updater::install_update,
    ]);

    #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
    let builder = builder.invoke_handler(tauri::generate_handler![
        updater::desktop_updates_managed,
        updater::check_for_update,
        updater::install_update,
        take_windows_opened_document,
        atomic_new_copy::save_atomic_new_copy,
        atomic_new_copy::save_verified_project_rescue,
        native_manuscript_save::save_manuscript_atomically,
        native_workstation::native_workstation_capability,
        native_workstation::native_workstation_process_resources,
        native_workstation::start_native_workstation,
        native_workstation::stop_native_workstation,
        native_workstation::native_workstation_package_status,
        native_workstation::initialize_native_workstation_store,
        native_workstation::install_native_workstation_package,
        native_workstation::install_native_workstation_archive,
        native_workstation::rollback_native_workstation_package,
        native_workstation::check_native_workstation_catalog,
        native_workstation::install_native_workstation_online,
        native_workstation::native_workstation_download_progress,
        native_workstation::cancel_native_workstation_download,
    ]);

    builder
        .build(tauri::generate_context!())
        .expect("error while building Open Manuscript Studio")
        .run(|_app, _event| {
            #[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
            if matches!(&_event, tauri::RunEvent::Exit) {
                native_workstation::shutdown();
            }
            #[cfg(target_os = "android")]
            if let tauri::RunEvent::Opened { urls } = _event {
                opened_documents::enqueue(_app, urls);
            }
        });
}
