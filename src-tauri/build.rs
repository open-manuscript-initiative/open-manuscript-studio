fn main() {
    println!("cargo:rerun-if-env-changed=OMI_WORKSTATION_PACKAGE_PUBLIC_KEY_HEX");
    println!("cargo:rerun-if-env-changed=OMI_WORKSTATION_CATALOG_BASE_URL");
    // build.rs runs on the host, so use Cargo's target metadata, not cfg!(android).
    let android = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android");
    let bits64 = std::env::var("CARGO_CFG_TARGET_POINTER_WIDTH").as_deref() == Ok("64");
    if android && bits64 {
        println!("cargo:rustc-link-arg-cdylib=-Wl,-z,max-page-size=16384");
        println!("cargo:rustc-link-arg-cdylib=-Wl,-z,common-page-size=16384");
    }
    if android {
        tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&["take_opened_documents", "editor_memory_info"]),
        ))
        .expect("failed to build Studio permissions")
    } else if matches!(std::env::var("CARGO_CFG_TARGET_OS").as_deref(), Ok("linux" | "windows" | "macos")) {
        tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "desktop_updates_managed",
                "check_for_update", "install_update", "take_windows_opened_document", "save_atomic_new_copy", "save_verified_project_rescue", "save_manuscript_atomically",
                "native_workstation_capability", "native_workstation_process_resources", "start_native_workstation", "stop_native_workstation",
                "native_workstation_package_status", "initialize_native_workstation_store",
                "install_native_workstation_package", "install_native_workstation_archive", "rollback_native_workstation_package",
                "check_native_workstation_catalog", "install_native_workstation_online",
                "native_workstation_download_progress", "cancel_native_workstation_download",
            ]),
        ))
        .expect("failed to build desktop Studio permissions")
    } else {
        tauri_build::build()
    }
}
