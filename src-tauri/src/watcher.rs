use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter};

pub struct WatchState {
    watcher: Mutex<Option<RecommendedWatcher>>,
    current: Mutex<Vec<PathBuf>>,
}

impl WatchState {
    pub fn new() -> Self {
        Self {
            watcher: Mutex::new(None),
            current: Mutex::new(Vec::new()),
        }
    }
}

pub fn watch_files(app: AppHandle, state: &WatchState, paths: Vec<PathBuf>) -> Result<(), String> {
    if paths.is_empty() {
        return unwatch(state);
    }

    let targets = paths.clone();
    let emit_handle = app.clone();
    let last_emit = Mutex::new(Instant::now() - Duration::from_secs(1));

    let mut watcher = notify::recommended_watcher(move |result: Result<notify::Event, notify::Error>| {
        let Ok(event) = result else {
            return;
        };
        if !matches!(
            event.kind,
            EventKind::Modify(_) | EventKind::Create(_) | EventKind::Remove(_) | EventKind::Any
        ) {
            return;
        }
        let Some(changed) = event
            .paths
            .iter()
            .find(|changed| targets.iter().any(|target| same_file(changed, target)))
        else {
            return;
        };
        if let Ok(mut last) = last_emit.lock() {
            if last.elapsed() < Duration::from_millis(200) {
                return;
            }
            *last = Instant::now();
        }
        let _ = emit_handle.emit("markdown-changed", changed.to_string_lossy().to_string());
    })
    .map_err(|err| format!("无法创建文件监视器: {err}"))?;

    let mut dirs = HashSet::new();
    for path in &paths {
        let watch_dir = path
            .parent()
            .map(PathBuf::from)
            .ok_or_else(|| "无法监视该文件".to_string())?;
        dirs.insert(watch_dir);
    }
    for dir in dirs {
        watcher
            .watch(&dir, RecursiveMode::NonRecursive)
            .map_err(|err| format!("无法监视文件: {err}"))?;
    }

    *state.watcher.lock().map_err(|_| "监视器锁定失败".to_string())? = Some(watcher);
    *state.current.lock().map_err(|_| "监视器锁定失败".to_string())? = paths;
    Ok(())
}

fn same_file(left: &PathBuf, right: &PathBuf) -> bool {
    if left == right {
        return true;
    }
    match (dunce::canonicalize(left), dunce::canonicalize(right)) {
        (Ok(a), Ok(b)) => a == b,
        _ => left.file_name() == right.file_name(),
    }
}

pub fn unwatch(state: &WatchState) -> Result<(), String> {
    *state.watcher.lock().map_err(|_| "监视器锁定失败".to_string())? = None;
    state
        .current
        .lock()
        .map_err(|_| "监视器锁定失败".to_string())?
        .clear();
    Ok(())
}
