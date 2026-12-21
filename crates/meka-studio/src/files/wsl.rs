//! WSL distributions on Windows, and the one spelling of the paths into them.
//!
//! Installed distribution names come from a bounded, cached run of `wsl.exe --list --quiet`: fixed
//! arguments, the executable run directly, never a shell and never anything a request holds. The
//! run lists names only, which starts no distribution; opening a share may start one, which is
//! just a folder listing over the UNC path like any other.
//!
//! Paths into a distribution reach it by its share, spelled `\\wsl.localhost\<distro>\…`. Windows
//! shows the same share under other spellings — `\\wsl$\…`, the verbatim `\\?\UNC\…`, or `/`
//! separators — and all are canonicalized to that one. The distribution and the guest path's
//! components keep their exact case and spelling, and nothing significant is trimmed: they are
//! case-sensitive, and the distribution is part of a path's identity. Only WSL shares are
//! rewritten; a generic UNC or drive path goes on as it came.

use std::{
    ffi::OsStr,
    path::{Component, Path, Prefix},
};
#[cfg(windows)]
use std::{
    sync::{Mutex, PoisonError},
    time::{Duration, Instant},
};

/// How long one discovery answers for, before the next ask runs `wsl.exe` again.
#[cfg(windows)]
const CACHED_FOR: Duration = Duration::from_secs(30);

/// How long a run of `wsl.exe` may take before it is killed.
#[cfg(windows)]
const RUN_TIMEOUT: Duration = Duration::from_secs(5);

/// How often a run is looked at while it waits to end.
#[cfg(windows)]
const POLL: Duration = Duration::from_millis(25);

/// The canonical `\\wsl.localhost\<distro>\…` spelling of the WSL share `path` names, whatever
/// alias it came by (`\\wsl$\…`, `\\?\UNC\wsl.localhost\…`, or `/` separators). `Ok(None)` where
/// `path` names no WSL share, and is left as it came; an `Err` where it tries to name one but
/// cannot. `.` and `..` are resolved as written, and the guest components keep their exact case,
/// spelling and whitespace: a name's spaces are its own.
pub(crate) fn canonical(path: &str) -> Result<Option<String>, &'static str> {
    let separators = ['\\', '/'];
    let rest = path.trim_start_matches(separators);
    if path.len() - rest.len() < 2 {
        return Ok(None);
    }
    if path.chars().any(char::is_control) {
        return Err("a WSL path must hold no control characters");
    }
    let mut parts = rest.split(separators);
    let server = match parts.next() {
        // `\\?\UNC\server\share` and `\\.\UNC\server\share` name a share outright.
        Some("?" | ".") => match parts.next() {
            Some(namespace) if namespace.eq_ignore_ascii_case("unc") => parts.next(),
            _ => None,
        },
        server => server,
    };
    if !server.is_some_and(|server| {
        server.eq_ignore_ascii_case("wsl.localhost") || server.eq_ignore_ascii_case("wsl$")
    }) {
        return Ok(None);
    }
    let distribution = parts
        .next()
        .filter(|name| !matches!(*name, "" | "." | ".."))
        .ok_or("a WSL path must name a distribution")?;
    // Doubled and trailing separators leave empty parts behind, which name nothing; `.` and `..`
    // are navigation, resolved here so no alias of one path can answer two ways.
    let mut guest: Vec<&str> = Vec::new();
    for part in parts {
        match part {
            "" | "." => {}
            ".." => {
                guest.pop();
            }
            name => guest.push(name),
        }
    }
    let mut canonical = format!(r"\\wsl.localhost\{distribution}");
    for name in guest {
        canonical.push('\\');
        canonical.push_str(name);
    }
    Ok(Some(canonical))
}

/// Whether `path` is inside a WSL distribution's share. On a system without WSL it is never true.
pub(crate) fn is_wsl(path: &Path) -> bool {
    distribution(path).is_some()
}

/// The distribution `path` is within the share of, as its share name; none where `path` is within
/// no WSL share. The verbatim `\\?\UNC\…` spelling counts, as a path resolved on this machine's
/// behalf comes back in it.
pub(crate) fn distribution(path: &Path) -> Option<&OsStr> {
    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return None;
    };
    let (server, share) = match prefix.kind() {
        Prefix::UNC(server, share) | Prefix::VerbatimUNC(server, share) => (server, share),
        _ => return None,
    };
    share_server(server).then_some(share)
}

/// Whether `installed`, as discovery listed them, holds the distribution `path` is within the
/// share of. A share is found whatever case it is spelled in, as Windows finds it: what a path
/// spells exactly is kept for what is done in it, never for which distribution it names.
pub(crate) fn is_installed(path: &Path, installed: &[String]) -> bool {
    distribution(path).is_some_and(|distribution| {
        let named = distribution.to_string_lossy().to_lowercase();
        installed.iter().any(|name| name.to_lowercase() == named)
    })
}

/// The guest POSIX path `path` names within its distribution, with the distribution:
/// `\\wsl.localhost\Ubuntu 24.04\home\dev\repo` is `("Ubuntu 24.04", "/home/dev/repo")`, and
/// the share's root is its guest's `/`. None where `path` is within no WSL share.
pub(crate) fn guest_path(path: &Path) -> Option<(String, String)> {
    let distribution = distribution(path)?.to_string_lossy().into_owned();
    let mut guest = String::from("/");
    let mut first = true;
    for component in path.components().skip(1) {
        if let Component::Normal(name) = component {
            if !first {
                guest.push('/');
            }
            first = false;
            guest.push_str(&name.to_string_lossy());
        }
    }
    Some((distribution, guest))
}

/// Whether `server` names the WSL share's own server, `wsl.localhost` or `wsl$`.
fn share_server(server: &OsStr) -> bool {
    server.to_str().is_some_and(|server| {
        server.eq_ignore_ascii_case("wsl.localhost") || server.eq_ignore_ascii_case("wsl$")
    })
}

/// The distribution names in what `wsl.exe --list --quiet` printed: UTF-16LE text, with or
/// without a byte-order mark, one name per line ending in `\r\n`. Names are kept exactly as
/// printed, save for the line's ending; a line that is not valid UTF-16, and a name that could
/// not stand in a UNC path at all, is left out rather than turned into another name.
#[cfg(any(windows, test))]
fn names_in(output: &[u8]) -> Vec<String> {
    let bom = output.strip_prefix(&[0xFF, 0xFE]);
    let units = bom.unwrap_or(output);
    // Every real answer has a `\r\n` in it, whose UTF-16LE holds a zero byte; text without one is
    // not wsl.exe's own encoding, and is read as UTF-8 rather than as pairs of bytes.
    if bom.is_some() || output.contains(&0) {
        let (pairs, _rest) = units.as_chunks::<2>();
        let units: Vec<u16> = pairs.iter().map(|pair| u16::from_le_bytes(*pair)).collect();
        return units
            .split(|&unit| unit == u16::from(b'\n'))
            .filter_map(|line| {
                let line = line.strip_suffix(&[u16::from(b'\r')]).unwrap_or(line);
                let name = char::decode_utf16(line.iter().copied())
                    .collect::<Result<String, _>>()
                    .ok()?;
                addressable(&name).then_some(name)
            })
            .collect();
    }
    String::from_utf8_lossy(output)
        .lines()
        .filter(|name| addressable(name))
        .map(str::to_owned)
        .collect()
}

/// Whether `name` could be a distribution in a UNC path at all.
#[cfg(any(windows, test))]
fn addressable(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.contains(['\\', '/'])
        && !name.chars().any(char::is_control)
}

/// The names of the installed WSL distributions, as the last run found them, or why they could
/// not be listed. Kept for [`CACHED_FOR`], failures too, so a broken WSL is asked at most once a
/// window and never holds a listing up for long. [`fresh`] runs `wsl.exe` again at once, for a
/// browse a cached answer would turn away. Discovery failure is the caller's to report beside
/// the native roots; it is never a failed request.
#[cfg(windows)]
pub(crate) async fn distributions() -> Result<Vec<String>, String> {
    listed(false).await
}

/// The names of the installed WSL distributions, run for now rather than from the cache.
#[cfg(windows)]
pub(crate) async fn fresh() -> Result<Vec<String>, String> {
    listed(true).await
}

#[cfg(windows)]
async fn listed(again: bool) -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(move || {
        let mut cached = CACHED.lock().unwrap_or_else(PoisonError::into_inner);
        if !again
            && let Some((at, found)) = &*cached
            && at.elapsed() < CACHED_FOR
        {
            return found.clone();
        }
        let found = discover();
        *cached = Some((Instant::now(), found.clone()));
        found
    })
    .await
    .map_err(|error| format!("the WSL distributions could not be listed: {error}"))?
}

/// WSL is a Windows affair; elsewhere there are no distributions to list and nothing to report.
#[cfg(not(windows))]
#[allow(
    clippy::unused_async,
    reason = "the signature matches the windows variant, so callers await it on every platform"
)]
pub(crate) async fn distributions() -> Result<Vec<String>, String> {
    Ok(Vec::new())
}

/// The names of the installed WSL distributions, for now; nothing anywhere to run them on.
#[cfg(not(windows))]
#[allow(
    clippy::unused_async,
    reason = "the signature matches the windows variant, so callers await it on every platform"
)]
pub(crate) async fn fresh() -> Result<Vec<String>, String> {
    Ok(Vec::new())
}

/// What discovery found last, and when.
#[cfg(windows)]
type Found = (Instant, Result<Vec<String>, String>);

/// The last discovery, kept for [`CACHED_FOR`].
#[cfg(windows)]
static CACHED: Mutex<Option<Found>> = Mutex::new(None);

/// One bounded run of `wsl.exe --list --quiet`, read as distribution names.
#[cfg(windows)]
fn discover() -> Result<Vec<String>, String> {
    Ok(names_in(&run_list_quiet()?))
}

/// One run of `wsl.exe --list --quiet`: fixed arguments, never built from anything a request
/// holds, and the executable run directly rather than through a shell. What it printed, or why it
/// could not be had; a run that outstays [`RUN_TIMEOUT`] is killed, so WSL that will not answer
/// cannot hold up the roots.
#[cfg(windows)]
fn run_list_quiet() -> Result<Vec<u8>, String> {
    run_bounded("wsl.exe", &["--list", "--quiet"], RUN_TIMEOUT)
}

/// Runs `program` with `args` and returns what it printed, killing it if it outstays `timeout`.
#[cfg(windows)]
fn run_bounded(program: &str, args: &[&str], timeout: Duration) -> Result<Vec<u8>, String> {
    use std::{
        io::Read,
        process::{Command, Stdio},
    };
    let named = format!("{program} {}", args.join(" "))
        .trim_end()
        .to_owned();
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|error| match error.kind() {
            std::io::ErrorKind::NotFound => format!("{program} was not found"),
            _ => format!("{named} could not be run: {error}"),
        })?;
    // What it prints is read as it prints it: an answer longer than a pipe holds must not wait for
    // a reader that waits for the run to end.
    let stdout = child.stdout.take();
    let printed = std::thread::spawn(move || {
        let mut printed = Vec::new();
        if let Some(mut stdout) = stdout {
            let _ = stdout.read_to_end(&mut printed);
        }
        printed
    });
    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(POLL),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = printed.join();
                return Err(format!(
                    "{named} took longer than {} seconds and was stopped",
                    timeout.as_secs()
                ));
            }
            Err(error) => {
                let _ = printed.join();
                return Err(format!("{named} could not be waited for: {error}"));
            }
        }
    };
    let printed = printed.join().unwrap_or_default();
    if !status.success() {
        return Err(format!("{named} failed: {status}"));
    }
    Ok(printed)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `text` as wsl.exe writes it: UTF-16LE, with a byte-order mark as it usually has.
    fn captured(text: &str, bom: bool) -> Vec<u8> {
        let mut bytes = if bom { vec![0xFF, 0xFE] } else { Vec::new() };
        for unit in text.encode_utf16() {
            bytes.extend(unit.to_le_bytes());
        }
        bytes
    }

    #[test]
    fn wsl_output_decodes_with_and_without_a_byte_order_mark() {
        for bom in [true, false] {
            assert_eq!(
                names_in(&captured("Ubuntu\r\nDebian\r\n", bom)),
                ["Ubuntu", "Debian"],
                "byte-order mark: {bom}"
            );
            assert_eq!(
                names_in(&captured("Ubuntu 24.04\r\nopenSUSE Tumbleweed\r\n", bom)),
                ["Ubuntu 24.04", "openSUSE Tumbleweed"],
                "byte-order mark: {bom}"
            );
        }
        assert_eq!(names_in(&captured("Ubuntu\r\n", true)), ["Ubuntu"]);
        assert_eq!(names_in(&captured("Ubuntu", true)), ["Ubuntu"]);
        assert!(names_in(&[]).is_empty());
        assert!(names_in(&[0xFF, 0xFE]).is_empty());
    }

    #[test]
    fn names_keep_their_case_spaces_and_unicode() {
        let output = captured("Ubuntu\r\nÜbuntu\r\n  spaced  \r\n", true);
        assert_eq!(names_in(&output), ["Ubuntu", "Übuntu", "  spaced  "]);
    }

    #[test]
    fn names_that_could_not_be_a_share_are_left_out() {
        let output = captured("Ubuntu\r\n.\r\n..\r\nbad\\name\r\nbad/name\r\n\r\n", true);
        assert_eq!(names_in(&output), ["Ubuntu"]);
    }

    #[test]
    fn every_wsl_alias_comes_to_one_spelling() {
        let canonical = r"\\wsl.localhost\Ubuntu 24.04\home\dev\Build Tools\Éxample";
        for alias in [
            r"\\wsl.localhost\Ubuntu 24.04\home\dev\Build Tools\Éxample",
            r"\\wsl$\Ubuntu 24.04\home\dev\Build Tools\Éxample",
            r"\\?\UNC\wsl.localhost\Ubuntu 24.04\home\dev\Build Tools\Éxample",
            r"\\?\UNC\wsl$\Ubuntu 24.04\home\dev\Build Tools\Éxample",
            "//wsl.localhost/Ubuntu 24.04/home/dev/Build Tools/Éxample",
            "//wsl$/Ubuntu 24.04/home/dev/Build Tools/Éxample",
            r"\\wsl$\Ubuntu 24.04\home\dev\Build Tools\Éxample\",
        ] {
            assert_eq!(
                super::canonical(alias).unwrap().as_deref(),
                Some(canonical),
                "{alias}"
            );
        }
    }

    #[test]
    fn guest_components_keep_their_case_and_their_spaces() {
        assert_eq!(
            canonical(r"\\wsl$\UBUNTU\Home\A b\c ").unwrap().as_deref(),
            Some(r"\\wsl.localhost\UBUNTU\Home\A b\c ")
        );
        assert_eq!(
            canonical(r"\\wsl.localhost\Ubuntu\home\dev\Build Tools")
                .unwrap()
                .as_deref(),
            Some(r"\\wsl.localhost\Ubuntu\home\dev\Build Tools")
        );
    }

    #[test]
    fn one_path_has_one_spelling_at_the_distribution_root() {
        for alias in [
            r"\\wsl.localhost\Ubuntu",
            r"\\wsl$\Ubuntu",
            r"\\wsl$\Ubuntu\",
            r"\\wsl$\Ubuntu\.",
            r"\\wsl$\Ubuntu\home\..",
        ] {
            assert_eq!(
                canonical(alias).unwrap().as_deref(),
                Some(r"\\wsl.localhost\Ubuntu"),
                "{alias}"
            );
        }
    }

    #[test]
    fn dots_are_resolved_as_written() {
        assert_eq!(
            canonical(r"\\wsl$\Ubuntu\home\.\dev\..\src")
                .unwrap()
                .as_deref(),
            Some(r"\\wsl.localhost\Ubuntu\home\src")
        );
    }

    #[test]
    fn what_is_no_wsl_share_is_left_alone() {
        for path in [
            r"C:\work",
            r"\\server\share\home",
            r"\\?\UNC\server\share\home",
            r"\\wsl.localhost.example.net\Ubuntu\home",
            r"\\example.net\wsl$\Ubuntu\home",
            r"\\?\C:\work",
            r"\\.\COM1",
            "/home/dev",
            "",
        ] {
            assert_eq!(canonical(path).unwrap(), None, "{path}");
        }
    }

    #[test]
    fn a_wsl_spelling_that_names_no_distribution_is_an_error() {
        for path in [
            r"\\wsl.localhost",
            r"\\wsl$\",
            r"\\wsl.localhost\",
            r"\\wsl$\.",
            r"\\wsl$\..\home",
            "//wsl.localhost",
        ] {
            assert!(canonical(path).is_err(), "{path}");
        }
    }

    #[test]
    fn a_wsl_path_with_a_control_character_is_an_error() {
        assert!(canonical("\\\\wsl$\\Ubuntu\\a\nb").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn a_wsl_share_is_told_from_any_other_path() {
        for path in [
            r"\\wsl.localhost\Ubuntu",
            r"\\wsl.localhost\Ubuntu\home",
            r"\\wsl$\Ubuntu\home",
        ] {
            assert!(is_wsl(Path::new(path)), "{path}");
        }
        for path in [r"C:\work", r"\\server\share\home", r"D:\"] {
            assert!(!is_wsl(Path::new(path)), "{path}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_share_names_its_distribution_and_installed_names_are_found_in_any_case() {
        for (path, named) in [
            (r"\\wsl.localhost\Ubuntu 24.04\home", "Ubuntu 24.04"),
            (r"\\wsl$\Debian", "Debian"),
            (r"\\?\UNC\wsl.localhost\Void\root", "Void"),
        ] {
            assert_eq!(
                distribution(Path::new(path)),
                Some(OsStr::new(named)),
                "{path}"
            );
        }
        for path in [r"C:\work", r"\\server\share\home", r"\\?\C:\work"] {
            assert_eq!(distribution(Path::new(path)), None, "{path}");
        }
        let installed = ["Ubuntu 24.04".to_owned(), "Void".to_owned()];
        for path in [
            r"\\wsl.localhost\Ubuntu 24.04\home",
            r"\\wsl$\ubuntu 24.04\home",
            r"\\wsl.localhost\void",
        ] {
            assert!(is_installed(Path::new(path), &installed), "{path}");
        }
        for path in [
            r"\\wsl.localhost\not-a-real-distro-xyz\home",
            r"\\wsl.localhost\Ubunt",
            r"C:\work",
        ] {
            assert!(!is_installed(Path::new(path), &installed), "{path}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_share_path_names_its_guest_path() {
        for (path, expected) in [
            (
                r"\\wsl.localhost\Ubuntu 24.04\home\dev\repo",
                Some(("Ubuntu 24.04".to_owned(), "/home/dev/repo".to_owned())),
            ),
            (
                r"\\wsl$\voidlinux-glibc\root",
                Some(("voidlinux-glibc".to_owned(), "/root".to_owned())),
            ),
            (
                r"\\wsl.localhost\Ubuntu\home\A b\c ",
                Some(("Ubuntu".to_owned(), "/home/A b/c ".to_owned())),
            ),
            (
                r"\\wsl.localhost\Ubuntu",
                Some(("Ubuntu".to_owned(), "/".to_owned())),
            ),
            (
                r"\\wsl$\Ubuntu\",
                Some(("Ubuntu".to_owned(), "/".to_owned())),
            ),
            (
                r"\\?\UNC\wsl.localhost\Void\root",
                Some(("Void".to_owned(), "/root".to_owned())),
            ),
            (r"C:\work", None),
            (r"\\server\share\home", None),
            (r"D:\", None),
        ] {
            assert_eq!(guest_path(Path::new(path)), expected, "{path}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn a_missing_program_says_so_and_a_run_that_hangs_is_stopped() {
        let missing = run_bounded("meka-studio-no-such-program.exe", &[], RUN_TIMEOUT).unwrap_err();
        assert!(missing.contains("was not found"), "{missing}");
        // A run that only waits, however the machine is set up: `ping -n 30` ends at once where
        // the driver will not answer, which says nothing about being stopped for outstaying.
        let started = Instant::now();
        let hung = run_bounded(
            "powershell.exe",
            &[
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "Start-Sleep -Seconds 30",
            ],
            Duration::from_millis(200),
        )
        .unwrap_err();
        assert!(hung.contains("was stopped"), "{hung}");
        assert!(
            started.elapsed() < Duration::from_secs(20),
            "the run is killed, not waited out: {:?}",
            started.elapsed()
        );
    }
}
