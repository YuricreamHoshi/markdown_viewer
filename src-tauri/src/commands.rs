use std::fs;
use std::path::{Path, PathBuf};

use base64::Engine;
use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

use crate::encoding::decode_markdown;
use crate::paths::{
    canonicalize_existing, is_markdown_path, mime_from_path, resolve_href, split_hash,
};
use crate::plantuml::{self, PlantumlDeps};
use crate::settings::{self, Settings};
use crate::watcher::{self, WatchState};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SiblingFile {
    pub path: String,
    pub name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarkdownFile {
    pub path: String,
    pub content: String,
    pub encoding: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedLink {
    pub path: String,
    pub hash: Option<String>,
    pub exists: bool,
    pub is_markdown: bool,
}

fn read_markdown_sync(path: String) -> Result<MarkdownFile, String> {
    let file_path = PathBuf::from(&path);
    if !is_markdown_path(&file_path) {
        return Err("只支持打开 .md 或 .markdown 文件".into());
    }
    let canonical = canonicalize_existing(&file_path)?;
    let bytes = fs::read(&canonical).map_err(|err| format!("无法读取文件: {err}"))?;
    let (content, encoding) = decode_markdown(&bytes);
    Ok(MarkdownFile {
        path: canonical.to_string_lossy().into_owned(),
        content,
        encoding: encoding.into(),
    })
}

#[tauri::command]
pub async fn read_markdown(path: String) -> Result<MarkdownFile, String> {
    tauri::async_runtime::spawn_blocking(move || read_markdown_sync(path))
        .await
        .map_err(|err| format!("读取文件任务失败: {err}"))?
}

#[tauri::command]
pub fn resolve_link(base_file: String, href: String) -> Result<ResolvedLink, String> {
    let (path_part, hash) = split_hash(&href);
    if path_part.is_empty() {
        return Ok(ResolvedLink {
            path: base_file,
            hash,
            exists: true,
            is_markdown: true,
        });
    }

    if is_external_href(&path_part) {
        return Ok(ResolvedLink {
            path: path_part,
            hash,
            exists: true,
            is_markdown: false,
        });
    }

    let resolved = resolve_href(Path::new(&base_file), &path_part)?;
    Ok(ResolvedLink {
        exists: resolved.exists(),
        is_markdown: is_markdown_path(&resolved),
        path: resolved.to_string_lossy().into_owned(),
        hash,
    })
}

fn read_image_data_url_sync(base_file: String, href: String) -> Result<String, String> {
    if is_external_href(&href) {
        return Ok(href);
    }
    let resolved = resolve_href(Path::new(&base_file), &href)?;
    let bytes = fs::read(&resolved).map_err(|err| format!("无法读取图片: {err}"))?;
    let mime = mime_from_path(&resolved);
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:{mime};base64,{encoded}"))
}

#[tauri::command]
pub async fn read_image_data_url(base_file: String, href: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || read_image_data_url_sync(base_file, href))
        .await
        .map_err(|err| format!("读取图片任务失败: {err}"))?
}

#[tauri::command]
pub fn open_external(app: AppHandle, target: String) -> Result<(), String> {
    if target.starts_with("http://") || target.starts_with("https://") {
        app.opener()
            .open_url(&target, None::<&str>)
            .map_err(|err| format!("无法打开链接: {err}"))
    } else {
        app.opener()
            .open_path(&target, None::<&str>)
            .map_err(|err| format!("无法打开文件: {err}"))
    }
}

#[tauri::command]
pub async fn render_plantuml(app: AppHandle, source: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || plantuml::render_svg(&app, &source))
        .await
        .map_err(|err| format!("PlantUML 任务失败: {err}"))?
}

#[tauri::command]
pub async fn check_plantuml_deps(app: AppHandle) -> PlantumlDeps {
    tauri::async_runtime::spawn_blocking(move || plantuml::check_deps(&app))
        .await
        .unwrap_or(PlantumlDeps {
            java: false,
            graphviz: false,
            jar: false,
            java_path: None,
            dot_path: None,
            jar_path: None,
        })
}

#[tauri::command]
pub fn watch_markdown(
    app: AppHandle,
    state: State<WatchState>,
    path: String,
    related: Option<Vec<String>>,
) -> Result<(), String> {
    let markdown = PathBuf::from(&path);
    let mut paths = vec![markdown.clone()];
    if let Some(related) = related {
        for href in related {
            if href.trim().is_empty() {
                continue;
            }
            if let Ok(resolved) = resolve_href(&markdown, &href) {
                if !paths.iter().any(|existing| existing == &resolved) {
                    paths.push(resolved);
                }
            }
        }
    }
    watcher::watch_files(app, &state, paths)
}

#[tauri::command]
pub fn list_markdown_siblings(path: String) -> Result<Vec<SiblingFile>, String> {
    let file_path = PathBuf::from(&path);
    let canonical = canonicalize_existing(&file_path).unwrap_or(file_path);
    let dir = canonical
        .parent()
        .ok_or_else(|| "当前文件没有父目录".to_string())?;
    let mut files = Vec::new();
    let entries = fs::read_dir(dir).map_err(|err| format!("无法读取目录: {err}"))?;
    for entry in entries.flatten() {
        let entry_path = entry.path();
        if !entry_path.is_file() || !is_markdown_path(&entry_path) {
            continue;
        }
        let resolved = canonicalize_existing(&entry_path).unwrap_or(entry_path);
        files.push(SiblingFile {
            name: resolved
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_else(|| resolved.to_string_lossy().into_owned()),
            path: resolved.to_string_lossy().into_owned(),
        });
    }
    files.sort_by(|left, right| left.name.to_lowercase().cmp(&right.name.to_lowercase()));
    Ok(files)
}

#[tauri::command]
pub fn unwatch_markdown(state: State<WatchState>) -> Result<(), String> {
    watcher::unwatch(&state)
}

#[tauri::command]
pub fn load_settings(app: AppHandle) -> Result<Settings, String> {
    settings::load(&app)
}

#[tauri::command]
pub fn save_settings(app: AppHandle, settings: Settings) -> Result<(), String> {
    settings::save(&app, &settings).inspect_err(|err| {
        eprintln!("save_settings failed: {err}");
    })
}

#[tauri::command]
pub fn paths_exist(paths: Vec<String>) -> Vec<bool> {
    paths
        .into_iter()
        .map(|path| PathBuf::from(path).exists())
        .collect()
}

#[tauri::command]
pub fn get_startup_file() -> Option<String> {
    std::env::args().skip(1).find_map(|arg| {
        let path = PathBuf::from(&arg);
        if path.exists() && is_markdown_path(&path) {
            canonicalize_existing(&path)
                .ok()
                .map(|p| p.to_string_lossy().into_owned())
        } else {
            None
        }
    })
}

fn is_external_href(href: &str) -> bool {
    let lower = href.to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:")
}
