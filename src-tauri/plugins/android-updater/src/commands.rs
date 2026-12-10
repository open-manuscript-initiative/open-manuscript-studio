use std::collections::BTreeMap;
use tauri::{command, AppHandle, Runtime};

use crate::{AndroidUpdaterExt, Result};

#[command]
pub(crate) async fn install_update<R: Runtime>(
    app: AppHandle<R>,
    url: String,
    sha256: String,
) -> Result<()> {
    app.android_updater().install_update(url, sha256).await
}

#[command]
pub(crate) async fn open_play_store<R: Runtime>(app: AppHandle<R>) -> Result<()> {
    app.android_updater().open_play_store().await
}

#[command]
pub(crate) async fn play_catalog<R: Runtime>(
    app: AppHandle<R>,
    locale: String,
) -> Result<BTreeMap<String, String>> {
    app.android_updater().play_catalog(locale).await
}
