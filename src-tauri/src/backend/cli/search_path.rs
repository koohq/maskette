//! Where to look for the CLIs, and the environment they run in.
//!
//! An app started from the macOS Finder or Dock does not get the `PATH` the
//! user's shell builds: it has only the system folders, not Homebrew's
//! `/opt/homebrew/bin`, npm's global folder or nvm, so Codex and Claude Code
//! would look missing. A Linux desktop menu can leave out nvm in the same
//! way. On those systems the user's login shell is asked once for its
//! `PATH`, which goes before the inherited one. Only the CLI lookups and the
//! CLIs' own environment use it; the app's environment is left alone. An
//! app started from a terminal already has the shell's `PATH`, so the shell
//! is not asked then. Windows apps inherit the user's `PATH`, so nothing
//! changes there.
//!
//! An AppImage's launcher points `LD_LIBRARY_PATH`, Python, the GTK modules
//! and the front of `PATH` into the AppImage, at libraries built for an
//! older system. A program of the user's that loads them can fail (the
//! shell's `printenv` did, on a newer libsystemd), so the shell and the CLIs
//! run with those parts taken out.

use std::ffi::OsStr;
#[cfg(any(unix, test))]
use std::ffi::OsString;
#[cfg(any(unix, test))]
use std::path::Path;
use std::path::PathBuf;
#[cfg(unix)]
use std::sync::LazyLock;
#[cfg(unix)]
use std::time::Duration;

/// Printed around the shell's `PATH`, apart from whatever its startup files
/// print.
#[cfg(any(unix, test))]
const START: &str = "__MASKETTE_PATH_START__";
#[cfg(any(unix, test))]
const END: &str = "__MASKETTE_PATH_END__";

/// How long a login shell may take to start; past it the inherited `PATH`
/// is used.
#[cfg(unix)]
const SHELL_TIMEOUT: Duration = Duration::from_secs(10);

/// Variables to set (`Some`) or remove (`None`) for a child process.
#[cfg(any(unix, test))]
type EnvChanges = Vec<(OsString, Option<OsString>)>;

#[cfg(unix)]
struct ChildEnv {
    /// Inside an AppImage, the variables its launcher pointed into it.
    outside_appimage: EnvChanges,
    /// The search path, when it differs from the inherited `PATH`.
    path: Option<OsString>,
}

#[cfg(unix)]
static CHILD_ENV: LazyLock<ChildEnv> = LazyLock::new(|| {
    let outside_appimage = match (std::env::var_os("APPIMAGE"), std::env::var_os("APPDIR")) {
        (Some(_), Some(appdir)) if !appdir.is_empty() => {
            outside_dir(Path::new(&appdir), std::env::vars_os())
        }
        _ => Vec::new(),
    };
    let inherited = match outside_appimage.iter().find(|(name, _)| name == "PATH") {
        Some((_, path)) => path.clone(),
        None => std::env::var_os("PATH"),
    };
    // Only a process with a controlling terminal can open /dev/tty: one
    // started from a terminal, which already has the shell's PATH.
    let login = if std::fs::File::open("/dev/tty").is_ok() {
        None
    } else {
        let shell = std::env::var_os("SHELL")
            .filter(|shell| !shell.is_empty())
            .unwrap_or_else(|| {
                OsString::from(if cfg!(target_os = "macos") {
                    "/bin/zsh"
                } else {
                    "/bin/sh"
                })
            });
        login_shell_path(&shell, &outside_appimage, SHELL_TIMEOUT)
    };
    let path = match login {
        Some(login) => merge(&login, inherited.as_deref()),
        // The inherited PATH, without the AppImage's folders.
        None if !outside_appimage.is_empty() => inherited,
        None => None,
    };
    ChildEnv {
        outside_appimage,
        path,
    }
});

/// The `PATH` to find and run the CLIs with; `None` keeps the inherited one.
/// The first call on macOS and Linux waits for the login shell, unless
/// [`prepare`] already did.
pub fn search_path() -> Option<&'static OsStr> {
    #[cfg(unix)]
    {
        CHILD_ENV.path.as_deref()
    }
    #[cfg(not(unix))]
    {
        None
    }
}

/// What a CLI's environment changes from the app's: variables to set
/// (`Some`) or remove (`None`), `PATH` last.
pub fn child_env() -> Vec<(&'static OsStr, Option<&'static OsStr>)> {
    #[cfg(unix)]
    {
        let env = &*CHILD_ENV;
        env.outside_appimage
            .iter()
            .map(|(name, value)| (name.as_os_str(), value.as_deref()))
            .chain(
                env.path
                    .as_deref()
                    .map(|path| (OsStr::new("PATH"), Some(path))),
            )
            .collect()
    }
    #[cfg(not(unix))]
    {
        Vec::new()
    }
}

/// Asks the login shell now, on a thread of its own, so the first lookup
/// need not wait for it.
pub fn prepare() {
    #[cfg(unix)]
    std::thread::spawn(|| {
        LazyLock::force(&CHILD_ENV);
    });
}

/// The program's file: a name looked up on [`search_path`], or a path.
pub fn find(program: &str) -> Option<PathBuf> {
    match search_path() {
        Some(path) => which::which_in(program, Some(path), std::env::current_dir().ok()?).ok(),
        None => which::which(program).ok(),
    }
}

/// Runs the shell as a login, interactive one, so both its profile and its
/// rc files run (nvm and the like are set up in `.zshrc` or `.bashrc`), and
/// reads the `PATH` it ends up with. `env` changes the shell's environment
/// from the app's. `None` when it fails, prints no `PATH` or takes longer
/// than `timeout`.
#[cfg(unix)]
fn login_shell_path(
    shell: &OsStr,
    env: &[(OsString, Option<OsString>)],
    timeout: Duration,
) -> Option<OsString> {
    use std::io::Read as _;
    use std::os::unix::ffi::OsStringExt as _;
    use std::os::unix::process::CommandExt as _;
    use std::process::{Command, Stdio};

    let mut command = Command::new(shell);
    command
        .args([
            "-l",
            "-i",
            "-c",
            &format!("echo {START}; printenv PATH; echo {END}"),
        ])
        // A group of its own, so an interactive shell cannot take a terminal
        // from the app: one that tries stops itself and runs out of time.
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    for (name, value) in env {
        match value {
            Some(value) => command.env(name, value),
            None => command.env_remove(name),
        };
    }
    let mut child = command.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        // Stop at the end marker rather than at the end of the output: a
        // program the startup files leave running can hold the pipe open.
        let mut output = Vec::new();
        let mut chunk = [0; 4096];
        while let Ok(read) = stdout.read(&mut chunk) {
            if read == 0 {
                break;
            }
            output.extend_from_slice(&chunk[..read]);
            if let Some(path) = between_markers(&output) {
                let _ = sender.send(path.to_vec());
                break;
            }
        }
    });
    let path = receiver.recv_timeout(timeout).ok();
    // Exited already, or still running its exit files: either way, done.
    let _ = child.kill();
    let _ = child.wait();
    path.map(OsString::from_vec)
}

/// The variables with entries inside `dir`, with those entries taken out;
/// `None` when nothing is left. Empty entries go too.
#[cfg(any(unix, test))]
fn outside_dir(dir: &Path, vars: impl IntoIterator<Item = (OsString, OsString)>) -> EnvChanges {
    let mut changes: EnvChanges = vars
        .into_iter()
        .filter_map(|(name, value)| {
            let entries: Vec<PathBuf> = std::env::split_paths(&value).collect();
            if !entries.iter().any(|entry| entry.starts_with(dir)) {
                return None;
            }
            let kept: Vec<PathBuf> = entries
                .into_iter()
                .filter(|entry| !entry.as_os_str().is_empty() && !entry.starts_with(dir))
                .collect();
            let value = if kept.is_empty() {
                None
            } else {
                std::env::join_paths(kept).ok()
            };
            Some((name, value))
        })
        .collect();
    changes.sort();
    changes
}

/// The `PATH` the shell printed between the markers, once it has.
#[cfg(any(unix, test))]
fn between_markers(output: &[u8]) -> Option<&[u8]> {
    let start = position(output, START.as_bytes())? + START.len();
    let rest = &output[start..];
    let path = rest[..position(rest, END.as_bytes())?].trim_ascii();
    (!path.is_empty()).then_some(path)
}

#[cfg(any(unix, test))]
fn position(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

/// The login shell's folders first, then the inherited ones it lacks. Empty
/// entries (the current folder) are dropped.
#[cfg(any(unix, test))]
fn merge(login: &OsStr, inherited: Option<&OsStr>) -> Option<OsString> {
    let mut entries: Vec<PathBuf> = Vec::new();
    for entry in
        std::env::split_paths(login).chain(inherited.into_iter().flat_map(std::env::split_paths))
    {
        if !entry.as_os_str().is_empty() && !entries.contains(&entry) {
            entries.push(entry);
        }
    }
    if entries.is_empty() {
        return None;
    }
    std::env::join_paths(entries).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn joined(entries: &[&str]) -> OsString {
        std::env::join_paths(entries).unwrap()
    }

    #[test]
    fn the_path_is_read_between_the_markers() {
        let output = format!("Welcome back!\n{START}\n/opt/homebrew/bin:/usr/bin\n{END}\nlogout\n");
        assert_eq!(
            between_markers(output.as_bytes()),
            Some(&b"/opt/homebrew/bin:/usr/bin"[..])
        );
        // Not there yet, or the shell printed no PATH.
        assert_eq!(
            between_markers(format!("{START}\n/usr/bin\n").as_bytes()),
            None
        );
        assert_eq!(
            between_markers(format!("{START}\n\n{END}\n").as_bytes()),
            None
        );
        assert_eq!(between_markers(b"zsh: command not found: printenv\n"), None);
    }

    #[test]
    fn the_login_folders_come_first_and_nothing_is_repeated() {
        let merged = merge(
            &joined(&["/opt/homebrew/bin", "/usr/bin", "/bin"]),
            Some(&joined(&[
                "/usr/bin",
                "/bin",
                "/tmp/.mount_maskette/usr/bin",
            ])),
        );
        assert_eq!(
            merged,
            Some(joined(&[
                "/opt/homebrew/bin",
                "/usr/bin",
                "/bin",
                "/tmp/.mount_maskette/usr/bin"
            ]))
        );
        assert_eq!(
            merge(&joined(&["/usr/bin"]), None),
            Some(joined(&["/usr/bin"]))
        );
        assert_eq!(merge(OsStr::new(""), None), None);
    }

    #[test]
    fn an_appimage_s_own_folders_are_taken_out() {
        let appdir = Path::new("/tmp/.mount_maskette");
        let vars = [
            (
                "LD_LIBRARY_PATH",
                joined(&[
                    "/tmp/.mount_maskette/usr/lib",
                    "/tmp/.mount_maskette/usr/lib64",
                ]),
            ),
            (
                "PATH",
                joined(&["/tmp/.mount_maskette/usr/bin", "/usr/bin", "/bin"]),
            ),
            (
                "XDG_DATA_DIRS",
                joined(&["/tmp/.mount_maskette/usr/share", "/usr/share", ""]),
            ),
            ("HOME", OsString::from("/home/test_user")),
            ("GTK_THEME", OsString::from("Adwaita:light")),
        ]
        .map(|(name, value)| (OsString::from(name), value));
        assert_eq!(
            outside_dir(appdir, vars),
            vec![
                (OsString::from("LD_LIBRARY_PATH"), None),
                (OsString::from("PATH"), Some(joined(&["/usr/bin", "/bin"]))),
                (
                    OsString::from("XDG_DATA_DIRS"),
                    Some(joined(&["/usr/share"]))
                ),
            ]
        );
    }

    #[cfg(unix)]
    mod shell {
        use super::super::*;
        use std::os::unix::fs::PermissionsExt as _;
        use std::path::Path;

        /// A stand-in for the user's shell: it is run as `shell -l -i -c <command>`.
        fn fake_shell(dir: &Path, name: &str, body: &str) -> PathBuf {
            let path = dir.join(name);
            std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
            path
        }

        #[test]
        fn the_shell_s_path_is_read_past_what_its_startup_files_print() {
            let dir = tempfile::tempdir().unwrap();
            let shell = fake_shell(
                dir.path(),
                "chatty",
                "echo 'Welcome back!'\nPATH=/opt/maskette-test/bin:$PATH\nexport PATH\neval \"$4\"",
            );
            let path = login_shell_path(shell.as_os_str(), &[], Duration::from_secs(10)).unwrap();
            let first = std::env::split_paths(&path).next().unwrap();
            assert_eq!(first, PathBuf::from("/opt/maskette-test/bin"));
        }

        #[test]
        fn the_shell_runs_with_the_changed_environment() {
            let dir = tempfile::tempdir().unwrap();
            // Fails while HOME is set, as a shell fails on an AppImage's libraries.
            let shell = fake_shell(
                dir.path(),
                "picky",
                "[ -z \"${HOME+x}\" ] || exit 1\neval \"$4\"",
            );
            assert_eq!(
                login_shell_path(shell.as_os_str(), &[], Duration::from_secs(10)),
                None
            );
            let env = vec![
                (OsString::from("HOME"), None),
                (
                    OsString::from("PATH"),
                    Some(OsString::from("/opt/maskette-test/bin:/usr/bin:/bin")),
                ),
            ];
            assert_eq!(
                login_shell_path(shell.as_os_str(), &env, Duration::from_secs(10)),
                Some(OsString::from("/opt/maskette-test/bin:/usr/bin:/bin"))
            );
        }

        #[test]
        fn a_shell_that_keeps_running_or_never_answers_does_not_hold_things_up() {
            let dir = tempfile::tempdir().unwrap();
            // Prints the PATH, then keeps the pipe open.
            let lingering = fake_shell(dir.path(), "lingering", "eval \"$4\"\nsleep 30");
            let silent = fake_shell(dir.path(), "silent", "sleep 30");
            let broken = fake_shell(dir.path(), "broken", "exit 1");

            let started = std::time::Instant::now();
            assert!(
                login_shell_path(lingering.as_os_str(), &[], Duration::from_secs(10)).is_some()
            );
            assert!(started.elapsed() < Duration::from_secs(5));

            let started = std::time::Instant::now();
            assert_eq!(
                login_shell_path(silent.as_os_str(), &[], Duration::from_millis(300)),
                None
            );
            assert!(started.elapsed() < Duration::from_secs(5));

            assert_eq!(
                login_shell_path(broken.as_os_str(), &[], Duration::from_secs(10)),
                None
            );
            assert_eq!(
                login_shell_path(
                    OsStr::new("/no/such/shell"),
                    &Vec::new(),
                    Duration::from_secs(10)
                ),
                None
            );
        }
    }
}
