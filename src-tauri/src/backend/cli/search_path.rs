//! Where to look for the CLIs.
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

use std::ffi::OsStr;
#[cfg(any(unix, test))]
use std::ffi::OsString;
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

#[cfg(unix)]
static SEARCH_PATH: LazyLock<Option<OsString>> = LazyLock::new(|| {
    // Only a process with a controlling terminal can open /dev/tty: one
    // started from a terminal, which already has the shell's PATH.
    if std::fs::File::open("/dev/tty").is_ok() {
        return None;
    }
    let shell = std::env::var_os("SHELL")
        .filter(|shell| !shell.is_empty())
        .unwrap_or_else(|| {
            OsString::from(if cfg!(target_os = "macos") {
                "/bin/zsh"
            } else {
                "/bin/sh"
            })
        });
    let login = login_shell_path(&shell, SHELL_TIMEOUT)?;
    merge(&login, std::env::var_os("PATH").as_deref())
});

/// The `PATH` to find and run the CLIs with; `None` keeps the inherited one.
/// The first call on macOS and Linux waits for the login shell, unless
/// [`prepare`] already did.
pub fn search_path() -> Option<&'static OsStr> {
    #[cfg(unix)]
    {
        SEARCH_PATH.as_deref()
    }
    #[cfg(not(unix))]
    {
        None
    }
}

/// Asks the login shell now, on a thread of its own, so the first lookup
/// need not wait for it.
pub fn prepare() {
    #[cfg(unix)]
    std::thread::spawn(|| {
        LazyLock::force(&SEARCH_PATH);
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
/// reads the `PATH` it ends up with. `None` when it fails, prints no `PATH`
/// or takes longer than `timeout`.
#[cfg(unix)]
fn login_shell_path(shell: &OsStr, timeout: Duration) -> Option<OsString> {
    use std::io::Read as _;
    use std::os::unix::ffi::OsStringExt as _;
    use std::os::unix::process::CommandExt as _;
    use std::process::{Command, Stdio};

    let mut child = Command::new(shell)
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
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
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
            let path = login_shell_path(shell.as_os_str(), Duration::from_secs(10)).unwrap();
            let first = std::env::split_paths(&path).next().unwrap();
            assert_eq!(first, PathBuf::from("/opt/maskette-test/bin"));
        }

        #[test]
        fn a_shell_that_keeps_running_or_never_answers_does_not_hold_things_up() {
            let dir = tempfile::tempdir().unwrap();
            // Prints the PATH, then keeps the pipe open.
            let lingering = fake_shell(dir.path(), "lingering", "eval \"$4\"\nsleep 30");
            let silent = fake_shell(dir.path(), "silent", "sleep 30");
            let broken = fake_shell(dir.path(), "broken", "exit 1");

            let started = std::time::Instant::now();
            assert!(login_shell_path(lingering.as_os_str(), Duration::from_secs(10)).is_some());
            assert!(started.elapsed() < Duration::from_secs(5));

            let started = std::time::Instant::now();
            assert_eq!(
                login_shell_path(silent.as_os_str(), Duration::from_millis(300)),
                None
            );
            assert!(started.elapsed() < Duration::from_secs(5));

            assert_eq!(
                login_shell_path(broken.as_os_str(), Duration::from_secs(10)),
                None
            );
            assert_eq!(
                login_shell_path(OsStr::new("/no/such/shell"), Duration::from_secs(10)),
                None
            );
        }
    }
}
