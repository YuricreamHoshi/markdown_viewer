use std::env;
use std::fs;
use std::path::{Path, PathBuf};

const APP_IDENTIFIER: &str = "com.markdownviewer.app";

/// Give each executable path its own WebView2 profile.
///
/// WebView2 rejects a profile after another copy of the app, started from a
/// different path, has opened the same user data folder. The failure is
/// `0x800700AA` / "Expecting object to be local".
pub fn prepare() {
    #[cfg(windows)]
    {
        let _ = resolved_user_data_dir();
    }
}

pub fn resolved_user_data_dir() -> Option<PathBuf> {
    if let Some(dir) = configured_user_data_dir() {
        let _ = fs::create_dir_all(&dir);
        return Some(dir);
    }
    for dir in candidate_dirs() {
        if fs::create_dir_all(&dir).is_ok() {
            #[cfg(windows)]
            unsafe {
                env::set_var("WEBVIEW2_USER_DATA_FOLDER", &dir);
            }
            return Some(dir);
        }
    }
    None
}

fn configured_user_data_dir() -> Option<PathBuf> {
    let value = env::var_os("WEBVIEW2_USER_DATA_FOLDER")?;
    if value.is_empty() {
        None
    } else {
        Some(PathBuf::from(value))
    }
}

fn candidate_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(dir) = local_app_data_dir() {
        dirs.push(dir);
    }
    if let Some(dir) = exe_local_dir() {
        dirs.push(dir);
    }
    if let Some(dir) = temp_dir() {
        dirs.push(dir);
    }
    dirs
}

fn local_app_data_dir() -> Option<PathBuf> {
    let local_app_data = env::var_os("LOCALAPPDATA")?;
    Some(
        PathBuf::from(local_app_data)
            .join(APP_IDENTIFIER)
            .join("webview")
            .join(exe_key(&current_exe_path()?)),
    )
}

fn exe_local_dir() -> Option<PathBuf> {
    Some(current_exe_path()?.parent()?.join("webview-data"))
}

fn temp_dir() -> Option<PathBuf> {
    Some(
        env::temp_dir()
            .join(APP_IDENTIFIER)
            .join(exe_key(&current_exe_path()?)),
    )
}

fn current_exe_path() -> Option<PathBuf> {
    let exe = env::current_exe().ok()?;
    Some(dunce::canonicalize(&exe).unwrap_or(exe))
}

fn exe_key(path: &Path) -> String {
    let key: String = path
        .to_string_lossy()
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() {
                ch.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    if key.is_empty() {
        "default".into()
    } else {
        key
    }
}

#[cfg(test)]
mod tests {
    use super::exe_key;
    use std::path::Path;

    #[test]
    fn distinguishes_debug_exe_locations() {
        let project = exe_key(Path::new(
            r"H:\exp\markdown_viewer\src-tauri\target\debug\markdown-viewer.exe",
        ));
        let sandbox = exe_key(Path::new(
            r"C:\Users\Yuricream\AppData\Local\Temp\cursor-sandbox-cache\cargo-target\debug\markdown-viewer.exe",
        ));
        assert_ne!(project, sandbox);
        assert!(project.contains("markdown-viewer-exe"));
        assert!(sandbox.contains("markdown-viewer-exe"));
    }
}
