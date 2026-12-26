use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub last_file: Option<String>,
    pub theme: String,
    pub language: String,
    pub font_scale: f64,
    pub outline_collapsed: bool,
    pub outline_width: f64,
    pub sidebar_mode: String,
    pub invert_figures: bool,
    pub view_mode: String,
    pub recent_files: Vec<String>,
    pub open_tabs: Vec<String>,
    pub window: Option<WindowState>,
    pub reading_width: String,
    pub find_case_sensitive: bool,
    pub find_whole_word: bool,
    pub figure_fit: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            last_file: None,
            theme: "system".into(),
            language: "system".into(),
            font_scale: 1.0,
            outline_collapsed: false,
            outline_width: 248.0,
            sidebar_mode: "outline".into(),
            invert_figures: false,
            view_mode: "preview".into(),
            recent_files: Vec::new(),
            open_tabs: Vec::new(),
            window: None,
            reading_width: "standard".into(),
            find_case_sensitive: false,
            find_whole_word: false,
            figure_fit: true,
        }
    }
}

pub fn load(app: &AppHandle) -> Settings {
    let path = settings_path(app);
    match fs::read_to_string(&path) {
        Ok(raw) => migrate_and_parse(&raw),
        Err(_) => Settings::default(),
    }
}

pub fn save(app: &AppHandle, settings: &Settings) -> Result<(), String> {
    let path = settings_path(app);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|err| format!("无法创建设置目录: {err}"))?;
    }
    let raw = serde_json::to_string_pretty(settings).map_err(|err| err.to_string())?;
    fs::write(&path, raw).map_err(|err| format!("无法保存设置: {err}"))
}

fn migrate_and_parse(raw: &str) -> Settings {
    let mut value: serde_json::Value = serde_json::from_str(raw).unwrap_or(serde_json::Value::Null);
    if let Some(object) = value.as_object_mut() {
        if !object.contains_key("fontScale") {
            if let Some(zoom) = object.get("zoom").cloned() {
                object.insert("fontScale".into(), zoom);
            }
        }
        object.remove("zoom");
    }
    serde_json::from_value(value).unwrap_or_default()
}

fn settings_path(app: &AppHandle) -> PathBuf {
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("settings.json")
}
