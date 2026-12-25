use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, Emitter};

pub struct WatchState {
    watcher: Mutex<Option<RecommendedWatcher>>,
    current: Mutex<Option<PathBuf>>,
}

impl WatchState {
    pub fn new() -> Self {
        Self {
            watcher: Mutex::new(None),
            current: Mutex::new(None),
        }
    }
}

pub fn watch_file(app: AppHandle, state: &WatchState, path: PathBuf) -> Result<(), String> {
    let watch_dir = path
        .parent()
        .map(PathBuf::from)
        .ok_or_else(|| "无法监视该文件".to_string())?;
    let target = path.clone();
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
        let hit = event.paths.iter().any(|changed| same_file(changed, &target));
        if !hit {
            return;
        }
        if let Ok(mut last) = last_emit.lock() {
            if last.elapsed() < Duration::from_millis(200) {
                return;
            }
            *last = Instant::now();
        }
        let _ = emit_handle.emit("markdown-changed", target.to_string_lossy().to_string());
    })
    .map_err(|err| format!("无法创建文件监视器: {err}"))?;

    watcher
        .watch(&watch_dir, RecursiveMode::NonRecursive)
        .map_err(|err| format!("无法监视文件: {err}"))?;

    *state.watcher.lock().map_err(|_| "监视器锁定失败".to_string())? = Some(watcher);
    *state.current.lock().map_err(|_| "监视器锁定失败".to_string())? = Some(path);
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
    *state.current.lock().map_err(|_| "监视器锁定失败".to_string())? = None;
    Ok(())
}
