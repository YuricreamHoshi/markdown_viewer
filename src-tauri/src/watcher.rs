use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter};

pub struct WatchState {
    watcher: Mutex<Option<RecommendedWatcher>>,
}

impl WatchState {
    pub fn new() -> Self {
        Self {
            watcher: Mutex::new(None),
        }
    }
}

pub fn watch_files(app: AppHandle, state: &WatchState, paths: Vec<PathBuf>) -> Result<(), String> {
    if paths.is_empty() {
        return unwatch(state);
    }

    let dirs = watch_dirs(&paths)?;
    // Identify the owning document even when an image changed. This also lets
    // a newly selected tab discard an event queued by its predecessor.
    let document = paths[0].to_string_lossy().into_owned();

    let mut watcher =
        notify::recommended_watcher(move |result: Result<notify::Event, notify::Error>| {
            let Ok(event) = result else {
                return;
            };
            if !matches!(
                event.kind,
                EventKind::Modify(_) | EventKind::Create(_) | EventKind::Remove(_) | EventKind::Any
            ) {
                return;
            }
            if event
                .paths
                .iter()
                .any(|changed| paths.iter().any(|target| same_file(changed, target)))
            {
                // The frontend coalesces the entire rename/write burst after the last event.
                let _ = app.emit("markdown-changed", &document);
            }
        })
        .map_err(|err| format!("无法创建文件监视器: {err}"))?;

    for dir in dirs {
        watcher
            .watch(&dir, RecursiveMode::NonRecursive)
            .map_err(|err| format!("无法监视文件: {err}"))?;
    }

    *state
        .watcher
        .lock()
        .map_err(|_| "监视器锁定失败".to_string())? = Some(watcher);
    Ok(())
}

fn watch_dirs(paths: &[PathBuf]) -> Result<HashSet<PathBuf>, String> {
    let document_dir = paths
        .first()
        .and_then(|p| p.parent())
        .ok_or_else(|| "无法监视该文件".to_string())?;
    let mut dirs = HashSet::from([document_dir.to_owned()]);
    // Broken image links must not disable updates for the document itself.
    dirs.extend(
        paths
            .iter()
            .skip(1)
            .filter_map(|p| p.parent())
            .filter(|dir| dir.is_dir())
            .map(Path::to_owned),
    );
    Ok(dirs)
}

fn same_file(left: &Path, right: &Path) -> bool {
    if left == right {
        return true;
    }
    if cfg!(windows) && left.as_os_str().eq_ignore_ascii_case(right.as_os_str()) {
        return true;
    }
    match (dunce::canonicalize(left), dunce::canonicalize(right)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

pub fn unwatch(state: &WatchState) -> Result<(), String> {
    *state
        .watcher
        .lock()
        .map_err(|_| "监视器锁定失败".to_string())? = None;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_resource_directory_does_not_break_document_watch() {
        let dir = std::env::current_dir().unwrap();
        let dirs = watch_dirs(&[
            dir.join("readme.md"),
            dir.join("no-such-image-folder/test.svg"),
        ])
        .unwrap();
        assert_eq!(dirs, HashSet::from([dir]));
    }

    #[test]
    fn a_removed_file_matches_only_the_original_location() {
        let target = Path::new("a/removed.svg");
        assert!(same_file(target, target));
        assert!(!same_file(Path::new("b/removed.svg"), target));
    }
}
