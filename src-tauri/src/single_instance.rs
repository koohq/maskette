//! One Maskette at a time for each data folder.
//!
//! Every running copy keeps the projects in memory and writes them back
//! whole (`backend::agent::store`), so two on the same folder would save over
//! each other's changes. Starting Maskette again brings the open window to
//! the front instead.

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};
use tauri::plugin::TauriPlugin;
use tauri::utils::config::{AppDirectoriesOverride, AppDirectoryOverrides, Config};
use tauri::{AppHandle, Manager, Runtime};

/// The plugin that ends a second copy before it opens anything. It has to be
/// the first one registered.
pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    tauri_plugin_single_instance::init(|app, _args, _cwd| show_window(app))
}

/// Runs in the copy that is already open.
fn show_window<R: Runtime>(app: &AppHandle<R>) {
    // There is none while that copy is still starting; it is about to open.
    let Some(window) = app.get_webview_window(crate::MAIN_WINDOW) else {
        return;
    };
    // Focusing a minimized window does nothing on Windows.
    if let Err(error) = window.unminimize().and_then(|()| window.set_focus()) {
        log::warn!("could not bring the window to the front: {error}");
    }
}

/// Lets a debug build run beside the installed app, and beside a debug build
/// on another data folder (`custom_data_dir`).
///
/// The plugin tells apps apart by their identifier alone, so a debug build
/// gets one of its own. Tauri also names the app's folders after it; those
/// are kept where the installed app has them, but for the custom one.
pub fn set_debug_build_apart(
    config: &mut Config,
    custom_data_dir: Option<&Path>,
) -> std::io::Result<()> {
    let custom_data_dir = custom_data_dir.map(std::path::absolute).transpose()?;
    let installed = config.identifier.clone();
    let folder = |base: &str| Some(PathBuf::from(base).join(&installed));

    config.identifier = match &custom_data_dir {
        None => format!("{installed}.dev"),
        Some(dir) => format!("{installed}.dev-{}", short_hash(dir)),
    };
    config.app.app_directories_override =
        Some(AppDirectoriesOverride::Directories(AppDirectoryOverrides {
            config: folder("$CONFIG"),
            data: custom_data_dir.or_else(|| folder("$DATA")),
            local_data: folder("$LOCALDATA"),
            cache: folder("$CACHE"),
            log: if cfg!(target_os = "macos") {
                folder("$HOME/Library/Logs")
            } else {
                folder("$LOCALDATA").map(|dir| dir.join("logs"))
            },
        }));
    Ok(())
}

/// Short, as macOS limits the length of the socket path the identifier goes
/// into, and of characters a D-Bus name may have.
fn short_hash(path: &Path) -> String {
    Sha256::digest(path.as_os_str().as_encoded_bytes())
        .iter()
        .take(4)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn installed() -> Config {
        serde_json::from_str(include_str!("../tauri.conf.json")).expect("tauri.conf.json")
    }

    fn debug_build(custom_data_dir: Option<&Path>) -> Config {
        let mut config = installed();
        set_debug_build_apart(&mut config, custom_data_dir).expect("set apart");
        config
    }

    fn directories(config: Config) -> AppDirectoryOverrides {
        match config.app.app_directories_override {
            Some(AppDirectoriesOverride::Directories(directories)) => directories,
            other => panic!("unexpected directories: {other:?}"),
        }
    }

    #[test]
    fn a_debug_build_is_one_app_per_data_folder() {
        let root = tempfile::tempdir().expect("tempdir");
        let (one, other) = (root.path().join("one"), root.path().join("other"));
        let identifiers = [
            installed().identifier,
            debug_build(None).identifier,
            debug_build(Some(&one)).identifier,
            debug_build(Some(&other)).identifier,
        ];
        for (index, identifier) in identifiers.iter().enumerate() {
            assert!(!identifiers[..index].contains(identifier), "{identifier}");
        }
        // The first launch makes the folder; the second one finds it there.
        std::fs::create_dir(&one).expect("create the folder");
        assert_eq!(debug_build(Some(&one)).identifier, identifiers[2]);
    }

    #[test]
    fn a_debug_build_keeps_the_folders_of_the_installed_app() {
        let identifier = installed().identifier;
        let kept = directories(debug_build(None));
        assert_eq!(kept.data, Some(Path::new("$DATA").join(&identifier)));
        assert_eq!(
            kept.local_data,
            Some(Path::new("$LOCALDATA").join(&identifier))
        );

        let root = tempfile::tempdir().expect("tempdir");
        let custom = directories(debug_build(Some(root.path())));
        assert_eq!(custom.data.as_deref(), Some(root.path()));
        assert_eq!(custom.local_data, kept.local_data);
        assert_eq!(custom.log, kept.log);
    }

    #[test]
    fn a_relative_data_folder_is_taken_from_the_working_directory() {
        let custom = directories(debug_build(Some(Path::new("trial"))));
        let expected = std::env::current_dir()
            .expect("working directory")
            .join("trial");
        assert_eq!(custom.data, Some(expected));
    }
}
