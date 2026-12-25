use std::path::{Path, PathBuf};

pub fn is_markdown_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| {
            let lower = ext.to_ascii_lowercase();
            lower == "md" || lower == "markdown"
        })
        .unwrap_or(false)
}

pub fn canonicalize_existing(path: &Path) -> Result<PathBuf, String> {
    dunce::canonicalize(path).map_err(|err| format!("无法解析路径 {}: {err}", path.display()))
}

pub fn resolve_href(base_file: &Path, href: &str) -> Result<PathBuf, String> {
    let trimmed = href.trim();
    if trimmed.is_empty() {
        return Err("链接为空".into());
    }

    let without_hash = trimmed.split('#').next().unwrap_or(trimmed);
    let decoded = percent_decode(without_hash);
    let candidate = file_url_to_path(&decoded).unwrap_or_else(|| PathBuf::from(&decoded));

    let joined = if candidate.is_absolute() {
        candidate
    } else {
        let parent = base_file
            .parent()
            .ok_or_else(|| "当前文件没有父目录".to_string())?;
        parent.join(candidate)
    };

    if joined.exists() {
        canonicalize_existing(&joined)
    } else {
        Ok(joined)
    }
}

pub fn file_url_to_path(input: &str) -> Option<PathBuf> {
    let lower = input.to_ascii_lowercase();
    if !lower.starts_with("file:") {
        return None;
    }

    let mut rest = input[5..].to_string();
    if let Some(stripped) = rest.strip_prefix("//") {
        rest = stripped.to_string();
    }
    let decoded = percent_decode(&rest);
    let mut path = decoded.replace('/', std::path::MAIN_SEPARATOR_STR);

    if cfg!(windows) {
        let bytes = path.as_bytes();
        if bytes.len() >= 3
            && (bytes[0] == b'\\' || bytes[0] == b'/')
            && bytes[2] == b':'
        {
            path = path[1..].to_string();
        }
    }

    Some(PathBuf::from(path))
}

pub fn split_hash(href: &str) -> (String, Option<String>) {
    match href.split_once('#') {
        Some((path, hash)) => (
            path.to_string(),
            if hash.is_empty() {
                None
            } else {
                Some(percent_decode(hash))
            },
        ),
        None => (href.to_string(), None),
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (from_hex(bytes[i + 1]), from_hex(bytes[i + 2])) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn from_hex(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

pub fn mime_from_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("bmp") => "image/bmp",
        Some("ico") => "image/x-icon",
        _ => "application/octet-stream",
    }
}
