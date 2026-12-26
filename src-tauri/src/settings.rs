use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowState {
    pub width: f64,
    pub height: f64,
    pub x: Option<f64>,
    pub y: Option<f64>,
    #[serde(default)]
    pub maximized: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ReadingPosition {
    pub mode: String,
    pub heading_id: Option<String>,
    pub source_line: f64,
    pub block_key: Option<String>,
    pub block_offset: f64,
    pub scroll_top: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct HistoryEntry {
    pub path: String,
    pub hash: Option<String>,
    pub position: ReadingPosition,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SessionTab {
    pub id: String,
    pub path: String,
    pub heading: Option<String>,
    pub view_mode: String,
    pub position: ReadingPosition,
    pub history: Vec<HistoryEntry>,
    pub history_index: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SessionState {
    pub version: i32,
    pub tabs: Vec<SessionTab>,
    pub active_tab_id: Option<String>,
    pub activation_order: Vec<String>,
    pub closed_tabs: Vec<SessionTab>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub last_file: Option<String>,
    pub theme: String,
    pub language: String,
    pub font_scale: f64,
    pub outline_collapsed: bool,
    pub files_collapsed: bool,
    pub outline_width: f64,
    pub files_width: f64,
    pub sidebar_mode: String,
    pub invert_figures: bool,
    pub view_mode: String,
    pub recent_files: Vec<String>,
    pub open_tabs: Vec<String>,
    pub window: Option<WindowState>,
    pub reading_width: String,
    pub line_spacing: String,
    pub find_case_sensitive: bool,
    pub find_whole_word: bool,
    pub figure_fit: bool,
    pub code_wrap: bool,
    pub session: Option<SessionState>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            last_file: None,
            theme: "system".into(),
            language: "system".into(),
            font_scale: 1.0,
            outline_collapsed: false,
            files_collapsed: false,
            outline_width: 220.0,
            files_width: 240.0,
            sidebar_mode: "outline".into(),
            invert_figures: false,
            view_mode: "preview".into(),
            recent_files: Vec::new(),
            open_tabs: Vec::new(),
            window: None,
            reading_width: "standard".into(),
            line_spacing: "standard".into(),
            find_case_sensitive: false,
            find_whole_word: false,
            figure_fit: true,
            code_wrap: false,
            session: None,
        }
    }
}

pub fn load(app: &AppHandle) -> Result<Settings, String> {
    load_file(&readable_settings_path(app)?)
}

fn load_file(path: &Path) -> Result<Settings, String> {
    // Only a missing file means first launch. Keep the last snapshot intact
    // when the disk is unavailable or the file cannot be parsed.
    match fs::read_to_string(path) {
        Ok(raw) => migrate_and_parse(&raw),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(Settings::default()),
        Err(err) => Err(format!("无法读取设置: {err}")),
    }
}

pub fn save(app: &AppHandle, settings: &Settings) -> Result<(), String> {
    let path = writable_settings_path(app)?;
    let raw = serde_json::to_vec_pretty(settings).map_err(|err| err.to_string())?;
    write_settings(&path, &raw).map_err(|err| format!("无法保存设置: {err} ({})", path.display()))
}

// Publish a complete snapshot in one rename. A failed write keeps the last good
// session intact, including when a second viewer is using the same directory.
fn write_settings(path: &Path, raw: &[u8]) -> io::Result<()> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|err| {
            io::Error::new(err.kind(), format!("create dir {}: {err}", parent.display()))
        })?;
    }
    let (temp, mut file) = loop {
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let temp = path.with_extension(format!("{}.{}.tmp", std::process::id(), id));
        match fs::File::create_new(&temp) {
            Ok(file) => break (temp, file),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => {
                return Err(io::Error::new(
                    e.kind(),
                    format!("create temp {}: {e}", temp.display()),
                ));
            }
        }
    };
    let result = file.write_all(raw).and_then(|()| file.sync_all());
    drop(file);
    let result = result.and_then(|()| replace_file(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn replace_file(temp: &Path, path: &Path) -> io::Result<()> {
    match fs::rename(temp, path) {
        Ok(()) => Ok(()),
        Err(err) if path.exists() => {
            // Windows can deny a rename over an existing file. ReplaceFile keeps
            // the previous snapshot until the new one is in place.
            replace_existing(temp, path).map_err(|replace_err| {
                io::Error::new(
                    replace_err.kind(),
                    format!(
                        "rename {} -> {}: {err}; replace failed: {replace_err}",
                        temp.display(),
                        path.display()
                    ),
                )
            })
        }
        Err(err) => Err(io::Error::new(
            err.kind(),
            format!("rename {} -> {}: {err}", temp.display(), path.display()),
        )),
    }
}

#[cfg(windows)]
fn replace_existing(temp: &Path, path: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;

    fn wide(path: &Path) -> Vec<u16> {
        path.as_os_str().encode_wide().chain(std::iter::once(0)).collect()
    }

    let replaced = wide(path);
    let replacement = wide(temp);
    let ok = unsafe {
        ReplaceFileW(
            replaced.as_ptr(),
            replacement.as_ptr(),
            std::ptr::null(),
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    if ok == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(windows)]
#[link(name = "kernel32")]
unsafe extern "system" {
    fn ReplaceFileW(
        lp_replaced_file_name: *const u16,
        lp_replacement_file_name: *const u16,
        lp_backup_file_name: *const u16,
        dw_replace_flags: u32,
        lp_exclude: *mut core::ffi::c_void,
        lp_reserved: *mut core::ffi::c_void,
    ) -> i32;
}

#[cfg(not(windows))]
fn replace_existing(temp: &Path, path: &Path) -> io::Result<()> {
    fs::rename(temp, path)
}

fn migrate_and_parse(raw: &str) -> Result<Settings, String> {
    let mut object: serde_json::Map<String, Value> =
        serde_json::from_str(raw.trim_start_matches('\u{feff}'))
            .map_err(|err| format!("设置文件格式错误: {err}"))?;
    if let Some(zoom) = object.remove("zoom") {
        object.entry("fontScale").or_insert(zoom);
    }
    let session = object.remove("session").and_then(parse_session);
    for key in ["openTabs", "recentFiles"] {
        if let Some(Value::Array(paths)) = object.get_mut(key) {
            paths.retain(|p| p.as_str().is_some_and(|path| !path.trim().is_empty()));
        }
    }
    // A malformed preference must not discard unrelated settings or the session.
    let mut settings: Settings = serde_json::from_value(Value::Object(object.clone()))
        .unwrap_or_else(|_| {
            object.retain(|k, v| {
                serde_json::from_value::<Settings>(serde_json::json!({(k): v})).is_ok()
            });
            serde_json::from_value(Value::Object(object)).unwrap_or_default()
        });
    settings.session = session.or_else(|| Some(legacy_session(&settings)));
    Ok(settings)
}

fn parse_session(mut raw: Value) -> Option<SessionState> {
    let object = raw.as_object_mut()?;
    let mut session = SessionState {
        version: 2,
        ..Default::default()
    };
    let tabs = object.remove("tabs")?;
    let Value::Array(tabs) = tabs else {
        return None;
    };
    let had_open_tabs = !tabs.is_empty();
    session.tabs = parse_tabs(tabs);
    if had_open_tabs && session.tabs.is_empty() {
        return None;
    }
    if let Some(Value::Array(closed)) = object.remove("closedTabs") {
        session.closed_tabs = parse_tabs(closed);
    }
    let valid = |id: &str| session.tabs.iter().any(|tab| tab.id == id);
    session.active_tab_id = object
        .get("activeTabId")
        .and_then(Value::as_str)
        .filter(|id| valid(id))
        .map(str::to_owned);
    if let Some(Value::Array(order)) = object.remove("activationOrder") {
        session.activation_order = order
            .iter()
            .filter_map(Value::as_str)
            .filter(|id| valid(id))
            .map(str::to_owned)
            .collect();
    }
    Some(session)
}

fn parse_tabs(tabs: Vec<Value>) -> Vec<SessionTab> {
    tabs.into_iter()
        .filter_map(|v| serde_json::from_value::<SessionTab>(v).ok())
        .filter(|tab| !tab.path.trim().is_empty())
        .collect()
}

fn legacy_session(settings: &Settings) -> SessionState {
    let mut session = SessionState {
        version: 2,
        ..Default::default()
    };
    let mut paths = settings.open_tabs.clone();
    if paths.is_empty() {
        if let Some(path) = settings.last_file.as_ref().filter(|p| !p.trim().is_empty()) {
            paths.push(path.clone());
        }
    }
    for (index, path) in paths.into_iter().enumerate() {
        let id = format!("migrated-{index}");
        if settings
            .last_file
            .as_ref()
            .is_some_and(|last| same_path(last, &path))
            && session.active_tab_id.is_none()
        {
            session.active_tab_id = Some(id.clone());
        }
        session.tabs.push(SessionTab {
            id,
            path,
            view_mode: settings.view_mode.clone(),
            position: ReadingPosition {
                mode: settings.view_mode.clone(),
                source_line: 1.0,
                ..Default::default()
            },
            history_index: -1,
            ..Default::default()
        });
    }
    if session.active_tab_id.is_none() {
        session.active_tab_id = session.tabs.first().map(|tab| tab.id.clone());
    }
    // Legacy settings record only the active file, not the order of past visits.
    session
        .activation_order
        .extend(session.active_tab_id.clone());
    session
}

fn same_path(a: &str, b: &str) -> bool {
    if cfg!(windows) {
        a.replace('\\', "/")
            .eq_ignore_ascii_case(&b.replace('\\', "/"))
    } else {
        a == b
    }
}

fn readable_settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let primary = primary_settings_path(app)?;
    let newest_fallback = newest_existing_fallback();
    if let Some(fallback) = newest_fallback {
        if !primary.exists() || newer_file(&fallback, &primary) || !directory_writable(primary.parent()) {
            return Ok(fallback);
        }
    }
    Ok(primary)
}

fn writable_settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let primary = primary_settings_path(app)?;
    if directory_writable(primary.parent()) {
        return Ok(primary);
    }
    let fallback = fallback_settings_path()
        .ok_or_else(|| "无法定位可写的设置目录".to_string())?;
    if let Some(parent) = fallback.parent() {
        fs::create_dir_all(parent).map_err(|err| format!("无法创建设置目录: {err}"))?;
    }
    if !fallback.exists() {
        if let Some(seed) = newest_existing_snapshot(&primary) {
            fs::copy(&seed, &fallback).map_err(|err| format!("无法迁移设置: {err}"))?;
        }
    }
    Ok(fallback)
}

fn primary_settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    // Development smoke tests can use a disposable session without overwriting
    // the user's real reading history. Release builds always use app data.
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os("MARKDOWN_VIEWER_DEV_DATA_DIR") {
        let dir = PathBuf::from(dir);
        if !dir.is_absolute() {
            return Err("开发会话目录需要使用绝对路径".into());
        }
        return Ok(dir.join("settings.json"));
    }
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("settings.json"))
        .map_err(|err| format!("无法定位设置目录: {err}"))
}

fn fallback_dirs() -> Vec<PathBuf> {
    // Keep the fallback independent of the debug executable path. `tauri dev`
    // may launch either the project target or a sandbox cargo target.
    let mut dirs = vec![std::env::temp_dir().join("com.markdownviewer.app")];
    if let Ok(exe) = std::env::current_exe() {
        let exe = dunce::canonicalize(&exe).unwrap_or(exe);
        if let Some(parent) = exe.parent() {
            dirs.push(parent.join("session-data"));
        }
    }
    #[cfg(debug_assertions)]
    dirs.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join("debug")
            .join("session-data"),
    );
    dirs
}

fn fallback_settings_path() -> Option<PathBuf> {
    fallback_dirs()
        .into_iter()
        .find(|dir| directory_writable(Some(dir)))
        .map(|dir| dir.join("settings.json"))
}

fn fallback_settings_candidates() -> Vec<PathBuf> {
    fallback_dirs()
        .into_iter()
        .map(|dir| dir.join("settings.json"))
        .collect()
}

fn newest_existing_fallback() -> Option<PathBuf> {
    fallback_settings_candidates()
        .into_iter()
        .filter(|path| path.exists())
        .max_by(|left, right| {
            let left_time = fs::metadata(left).and_then(|meta| meta.modified()).ok();
            let right_time = fs::metadata(right).and_then(|meta| meta.modified()).ok();
            left_time.cmp(&right_time)
        })
}

fn newest_existing_snapshot(primary: &Path) -> Option<PathBuf> {
    let mut paths = fallback_settings_candidates();
    paths.push(primary.to_path_buf());
    paths
        .into_iter()
        .filter(|path| path.exists())
        .max_by(|left, right| {
            let left_time = fs::metadata(left).and_then(|meta| meta.modified()).ok();
            let right_time = fs::metadata(right).and_then(|meta| meta.modified()).ok();
            left_time.cmp(&right_time)
        })
}

fn directory_writable(dir: Option<&Path>) -> bool {
    let Some(dir) = dir else {
        return false;
    };
    if fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(format!(".write-probe-{}", std::process::id()));
    match fs::File::create_new(&probe) {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
            true
        }
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => true,
        Err(_) => false,
    }
}

fn newer_file(left: &Path, right: &Path) -> bool {
    let left_time = fs::metadata(left).and_then(|meta| meta.modified()).ok();
    let right_time = fs::metadata(right).and_then(|meta| meta.modified()).ok();
    matches!((left_time, right_time), (Some(left_time), Some(right_time)) if left_time > right_time)
}

#[cfg(test)]
mod tests {
    use super::{load_file, migrate_and_parse, write_settings, Settings};
    use std::fs;

    #[test]
    fn distinguishes_unreadable_or_invalid_settings_from_a_new_profile() {
        let exe = std::env::current_exe().unwrap();
        assert!(load_file(exe.parent().unwrap()).is_err());
        assert!(load_file(&exe.with_extension("missing.json")).is_ok());
        assert!(migrate_and_parse("{").is_err());
        assert!(migrate_and_parse("null").is_err());
        assert_eq!(
            migrate_and_parse("\u{feff}{\"theme\":\"dark\"}")
                .unwrap()
                .theme,
            "dark"
        );
    }

    #[test]
    fn isolates_broken_tabs_and_preferences() {
        let settings = migrate_and_parse(
            r#"{
            "theme":"dark", "fontScale":1.2, "window":{"height":true},
            "recentFiles":["recent.md",null],
            "session":{"tabs":[
                {"id":"a","path":"a.md","position":{"blockKey":"p1","sourceLine":30}},
                {"id":"b","path":"b.md","history":"broken"}
            ],"activeTabId":"a","activationOrder":["b",null,"a"],
            "closedTabs":[null,{"id":"c","path":"c.md"}]}
        }"#,
        );
        let settings = settings.unwrap();
        assert_eq!(settings.theme, "dark");
        assert_eq!(settings.font_scale, 1.2);
        assert!(settings.window.is_none());
        assert_eq!(settings.recent_files, ["recent.md"]);
        let session = settings.session.unwrap();
        assert_eq!(session.tabs.len(), 1);
        assert_eq!(session.tabs[0].position.block_key.as_deref(), Some("p1"));
        assert_eq!(session.activation_order, ["a"]);
        assert_eq!(session.closed_tabs[0].id, "c");
    }

    #[test]
    fn last_file_only_is_legacy_but_a_closed_session_stays_empty() {
        let legacy = migrate_and_parse(r#"{"lastFile":"a.md"}"#)
            .unwrap()
            .session
            .unwrap();
        assert_eq!(legacy.tabs[0].path, "a.md");
        let closed = migrate_and_parse(
            r#"{
            "lastFile":"a.md","session":{"tabs":[],"closedTabs":[{"id":"a","path":"a.md"}]}
        }"#,
        )
        .unwrap()
        .session
        .unwrap();
        assert!(closed.tabs.is_empty());
        assert_eq!(closed.closed_tabs.len(), 1);
    }

    #[test]
    fn replaces_the_saved_session_without_leaving_temporary_files() {
        let dir = std::env::current_exe()
            .unwrap()
            .parent()
            .unwrap()
            .join(format!(
                "md-viewer-save-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("settings.json");
        write_settings(&path, br#"{"zoom":1.1}"#).unwrap();
        let mut next =
            migrate_and_parse(r#"{"openTabs":["a.md","a.md"],"viewMode":"source"}"#).unwrap();
        next.session.as_mut().unwrap().tabs[1].heading = Some("安装步骤".into());
        write_settings(&path, &serde_json::to_vec(&next).unwrap()).unwrap();
        let session = migrate_and_parse(&fs::read_to_string(&path).unwrap())
            .unwrap()
            .session
            .unwrap();
        assert_eq!(session.tabs.len(), 2);
        assert_ne!(session.tabs[0].id, session.tabs[1].id);
        assert_eq!(session.tabs[1].view_mode, "source");
        assert_eq!(session.tabs[1].heading.as_deref(), Some("安装步骤"));
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn detects_a_writable_settings_directory() {
        let dir = std::env::current_exe()
            .unwrap()
            .parent()
            .unwrap()
            .join(format!("md-viewer-writable-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        assert!(super::directory_writable(Some(&dir)));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn accepts_frontend_session_payload_with_integer_positions() {
        let raw = r#"{
            "lastFile":"H:/docs/a.md",
            "theme":"light",
            "language":"system",
            "fontScale":0.8,
            "outlineCollapsed":false,
            "filesCollapsed":false,
            "outlineWidth":248,
            "filesWidth":240,
            "sidebarMode":"outline",
            "invertFigures":false,
            "viewMode":"preview",
            "recentFiles":["H:/docs/a.md"],
            "openTabs":["H:/docs/a.md"],
            "window":{"width":1200.67,"height":764.67,"x":314.67,"y":76.67,"maximized":false},
            "readingWidth":"standard",
            "lineSpacing":"standard",
            "findCaseSensitive":false,
            "findWholeWord":false,
            "figureFit":true,
            "codeWrap":false,
            "session":{
                "version":2,
                "tabs":[{
                    "id":"tab-1",
                    "path":"H:/docs/a.md",
                    "heading":"目录跳转",
                    "viewMode":"preview",
                    "position":{"mode":"preview","headingId":"目录跳转","sourceLine":14,"blockKey":"LI-fe3aoa","blockOffset":16.35,"scrollTop":204.67},
                    "history":[],
                    "historyIndex":-1
                }],
                "activeTabId":"tab-1",
                "activationOrder":["tab-1"],
                "closedTabs":[]
            }
        }"#;
        let settings: Settings = serde_json::from_str(raw).expect("frontend payload");
        assert_eq!(settings.session.unwrap().tabs[0].history_index, -1);
    }

    #[test]
    fn migrates_legacy_open_tabs_and_zoom() {
        let settings = migrate_and_parse(
            r#"{
                "zoom": 0.8,
                "lastFile": "H:/docs/b.md",
                "viewMode": "source",
                "openTabs": ["H:/docs/a.md", "H:/docs/b.md"]
            }"#,
        );
        let settings = settings.unwrap();
        assert!((settings.font_scale - 0.8).abs() < f64::EPSILON);
        let session = settings.session.expect("session");
        assert_eq!(session.tabs.len(), 2);
        assert_eq!(session.tabs[1].path, "H:/docs/b.md");
        assert_eq!(session.active_tab_id.as_deref(), Some("migrated-1"));
        assert_eq!(session.tabs[0].view_mode, "source");
    }

    #[test]
    fn drops_invalid_session_tabs_and_keeps_valid_ones() {
        let settings = migrate_and_parse(
            r#"{
                "session": {
                    "version": 2,
                    "tabs": [
                        {"id": "a", "path": "H:/docs/a.md"},
                        {"id": "bad"},
                        {"id": "b", "path": "H:/docs/b.md"}
                    ],
                    "activeTabId": "b",
                    "activationOrder": ["a", "b"],
                    "closedTabs": []
                }
            }"#,
        );
        let session = settings.unwrap().session.expect("session");
        assert_eq!(session.tabs.len(), 2);
        assert_eq!(session.active_tab_id.as_deref(), Some("b"));
    }

    #[test]
    fn keeps_duplicate_paths_as_independent_tabs() {
        let settings = migrate_and_parse(
            r#"{
                "session": {
                    "version": 2,
                    "tabs": [
                        {"id": "a1", "path": "H:/docs/a.md", "viewMode": "preview"},
                        {"id": "a2", "path": "H:/docs/a.md", "viewMode": "source"}
                    ],
                    "activeTabId": "a2",
                    "activationOrder": ["a1", "a2"],
                    "closedTabs": []
                }
            }"#,
        );
        let session = settings.unwrap().session.expect("session");
        assert_eq!(session.tabs.len(), 2);
        assert_eq!(session.tabs[0].id, "a1");
        assert_eq!(session.tabs[1].view_mode, "source");
    }
}
