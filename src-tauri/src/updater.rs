//! The Tauri updater plugin, behind the backend's update routes
//! ([`crate::backend::update`]). The endpoint and the public key that
//! release files must be signed with are in `tauri.conf.json`.
//!
//! `latest.json` has one version for every system but files only for
//! Windows (`scripts/copy-installer.ts`). Elsewhere the check reads the
//! version from the Windows entry, so the screen can say a new one is out,
//! and nothing is installed: the user downloads it from the release page.

use std::sync::Mutex;
use std::time::Duration;

use tauri::AppHandle;
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::backend::update::{CheckFuture, InstallFuture, Progress, Release, Updater};

/// How long a check may wait. Small: it runs at every launch.
const CHECK_TIMEOUT: Duration = Duration::from_secs(30);
/// The entry of `latest.json` that macOS and Linux read the version from.
const WINDOWS_TARGET: &str = "windows-x86_64";
/// How long the download of the installer (about 20 MiB) may take.
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(15 * 60);

pub struct TauriUpdater {
    app: AppHandle,
    /// What the last check found, for `install`.
    found: Mutex<Option<Update>>,
}

impl TauriUpdater {
    pub fn new(app: AppHandle) -> Self {
        Self {
            app,
            found: Mutex::new(None),
        }
    }
}

impl Updater for TauriUpdater {
    fn can_install(&self) -> bool {
        cfg!(windows)
    }

    fn check(&self) -> CheckFuture<'_> {
        Box::pin(async move {
            let mut builder = self.app.updater_builder().timeout(CHECK_TIMEOUT);
            if !self.can_install() {
                builder = builder.target(WINDOWS_TARGET);
            }
            let updater = builder.build().map_err(|error| error.to_string())?;
            let update = updater.check().await.map_err(|error| error.to_string())?;
            let release = update.as_ref().map(|update| Release {
                version: update.version.clone(),
                notes: update.body.clone(),
                published_at: update.date.map(|date| date.unix_timestamp()),
            });
            // Keep the Windows installer out of reach of `install` elsewhere.
            *self.found.lock().expect("found update") = update.filter(|_| self.can_install());
            Ok(release)
        })
    }

    fn install(&self, version: String, mut progress: Progress) -> InstallFuture<'_> {
        Box::pin(async move {
            let found = self.found.lock().expect("found update").clone();
            let Some(mut update) = found.filter(|update| update.version == version) else {
                return Err(format!("version {version} was not found by the last check"));
            };
            update.timeout = Some(DOWNLOAD_TIMEOUT);
            let mut downloaded = 0u64;
            update
                .download_and_install(
                    |chunk, total| {
                        downloaded += chunk as u64;
                        progress(downloaded, total);
                    },
                    || {},
                )
                .await
                .map_err(|error| error.to_string())
        })
    }
}
