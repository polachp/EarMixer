//! EarMixer was EarShotMixer until issue #195 and FreeSeries until issue #21, each under another identifier,
//! so Windows keeps its settings in other folders. The first start under the new name takes over what the last
//! old one saved, before the window (and with it the webview) exists. The old folders stay as they were.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// The identifiers the app had before, the last one first: "dev.earmixer.app" was "dev.earshotmixer.app", the dev build likewise.
pub fn old_identifiers(id: &str) -> [String; 2] {
    ["earshotmixer", "freeseries"].map(|name| id.replace("earmixer", name))
}

/// Copies the saved settings (the webview's Local Storage, under `local`) and the shell's own `files` (under
/// `roaming`) to the new identifier's folders, from the first of the `old` ones that has settings. Only what the
/// new place doesn't have yet, so it happens once. Says what it copied, for the log.
pub fn take_over(local: &Path, roaming: &Path, old: &[String], new: &str, files: &[&str]) -> Vec<String> {
    let mut done = Vec::new();
    let storage: PathBuf = ["EBWebView", "Default", "Local Storage"].iter().collect();
    let Some(old) = old.iter().find(|id| local.join(id).join(&storage).is_dir()) else { return done };
    let (from, to) = (local.join(old).join(&storage), local.join(new).join(&storage));
    if !to.exists() {
        match patiently(|| copy_whole(&from, &to)) {
            Ok(()) => done.push(format!("settings from {}", from.display())),
            Err(e) => done.push(format!("settings not taken over from {}: {e}", from.display())),
        }
    }
    for file in files {
        let (from, to) = (roaming.join(old).join(file), roaming.join(new).join(file));
        if from.is_file() && !to.exists() {
            match to.parent().map(fs::create_dir_all).unwrap_or(Ok(())).and_then(|_| fs::copy(&from, &to)) {
                Ok(_) => done.push(format!("{file} from {}", from.display())),
                Err(e) => done.push(format!("{file} not taken over: {e}")),
            }
        }
    }
    done
}

/// The webview of the old app, just closed by the installer, can hold its files for a moment longer, and there is
/// no second chance: the new webview makes an empty storage of its own. So up to 10 s of trying.
fn patiently(mut copy: impl FnMut() -> io::Result<()>) -> io::Result<()> {
    for _ in 0..40 {
        if copy().is_ok() {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    copy()
}

/// A copy of the folder `from` at `to`, all of it or nothing: it is put together beside `to` first, so a
/// copy cut short is tried again next time instead of passing for the settings.
fn copy_whole(from: &Path, to: &Path) -> io::Result<()> {
    let part = to.with_file_name(format!("{}.partial", to.file_name().map(|n| n.to_string_lossy()).unwrap_or_default()));
    let _ = fs::remove_dir_all(&part);
    copy_dir(from, &part)?;
    fs::rename(&part, to)
}

fn copy_dir(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;

    const FILES: [&str; 2] = ["handback.json", "last.json"];
    const LOG: &str = "EBWebView/Default/Local Storage/leveldb/000003.log";

    /// Settings and a handback file as the app under `id` leaves them.
    fn saved(local: &Path, roaming: &Path, id: &str, settings: &str) {
        fs::create_dir_all(local.join(id).join(LOG).parent().unwrap()).unwrap();
        fs::write(local.join(id).join(LOG), settings).unwrap();
        fs::create_dir_all(roaming.join(id)).unwrap();
        fs::write(roaming.join(id).join("handback.json"), settings).unwrap();
    }

    #[test]
    fn the_old_settings_come_over_once() {
        let (new, old) = ("dev.earmixer.app", old_identifiers("dev.earmixer.app"));
        assert_eq!(old, ["dev.earshotmixer.app", "dev.freeseries.app"]);
        assert_eq!(old_identifiers("dev.earmixer.app.dev"), ["dev.earshotmixer.app.dev", "dev.freeseries.app.dev"]);

        let root = std::env::temp_dir().join(format!("earmixer-legacy-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let (local, roaming) = (root.join("Local"), root.join("Roaming"));
        let read = |path: PathBuf| fs::read_to_string(path).unwrap();

        // Nothing old: nothing to do.
        assert!(take_over(&local, &roaming, &old, new, &FILES).is_empty());

        // Straight from FreeSeries.
        saved(&local, &roaming, &old[1], "FreeSeries");
        assert_eq!(take_over(&local, &roaming, &old, "other", &FILES).len(), 2);
        assert_eq!(read(local.join("other").join(LOG)), "FreeSeries");

        // From EarShotMixer, which is newer than what FreeSeries left behind.
        saved(&local, &roaming, &old[0], "EarShotMixer");
        fs::write(roaming.join(&old[0]).join("last.json"), "the plan").unwrap();
        // The webview's own files from an earlier start under the new name are not settings.
        fs::create_dir_all(local.join(new).join("EBWebView")).unwrap();
        // A file the closing webview still holds is waited for.
        let held = fs::OpenOptions::new().read(true).share_mode(0).open(local.join(&old[0]).join(LOG)).unwrap();
        let closing = std::thread::spawn(move || (std::thread::sleep(Duration::from_millis(400)), drop(held)));
        let done = take_over(&local, &roaming, &old, new, &FILES);
        closing.join().unwrap();
        assert_eq!(done.len(), 3, "{done:?}");
        assert_eq!(read(local.join(new).join(LOG)), "EarShotMixer");
        assert_eq!(read(roaming.join(new).join("handback.json")), "EarShotMixer");
        assert_eq!(read(roaming.join(new).join("last.json")), "the plan");
        assert!(!local.join(new).join("EBWebView/Default/Local Storage.partial").exists());
        assert_eq!(read(local.join(&old[0]).join(LOG)), "EarShotMixer", "the old folder stays");

        // Once there, the new settings are never overwritten by the old ones.
        fs::write(local.join(new).join(LOG), "changed since").unwrap();
        fs::write(roaming.join(new).join("handback.json"), "changed since").unwrap();
        assert!(take_over(&local, &roaming, &old, new, &FILES).is_empty());
        assert_eq!(read(local.join(new).join(LOG)), "changed since");
        assert_eq!(read(roaming.join(new).join("handback.json")), "changed since");
        let _ = fs::remove_dir_all(&root);
    }
}
