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
    load_file(&settings_path(app)?)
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
    let path = settings_path(app)?;
    let raw = serde_json::to_vec_pretty(settings).map_err(|err| err.to_string())?;
    write_settings(&path, &raw).map_err(|err| format!("无法保存设置: {err}"))
}

// Publish a complete snapshot in one rename. A failed write keeps the last good
// session intact, including when a second viewer is using the same directory.
fn write_settings(path: &Path, raw: &[u8]) -> io::Result<()> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let (temp, mut file) = loop {
        let id = COUNTER.fetch_add(1, Ordering::Relaxed);
        let temp = path.with_extension(format!("{}.{}.tmp", std::process::id(), id));
        match fs::File::create_new(&temp) {
            Ok(file) => break (temp, file),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    };
    let result = file.write_all(raw).and_then(|()| file.sync_all());
    drop(file);
    let result = result.and_then(|()| fs::rename(&temp, path));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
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

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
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

#[cfg(test)]
mod tests {
    use super::{load_file, migrate_and_parse, write_settings};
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
