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
    let candidate = file_url_to_path(without_hash)
        .unwrap_or_else(|| PathBuf::from(percent_decode(without_hash)));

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
        if let Some(path) = strip_localhost_host(&rest) {
            rest = path;
        }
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

fn strip_localhost_host(rest: &str) -> Option<String> {
    let lower = rest.to_ascii_lowercase();
    let host = "localhost";
    if lower == host {
        return Some(String::new());
    }
    lower
        .strip_prefix(host)
        .filter(|path| path.starts_with('/'))
        .map(|_| rest[host.len()..].to_string())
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

#[cfg(test)]
mod tests {
    use super::{file_url_to_path, resolve_href};
    use std::path::{Path, PathBuf};

    #[cfg(unix)]
    const BASE: &str = "/docs/guide.md";
    #[cfg(windows)]
    const BASE: &str = r"C:\docs\guide.md";

    #[test]
    fn decodes_file_urls_only_once() {
        #[cfg(unix)]
        let href = "file:///tmp/a%2525b.md";
        #[cfg(windows)]
        let href = "file:///C:/tmp/a%2525b.md";
        let resolved = resolve_href(Path::new(BASE), href).unwrap();
        #[cfg(unix)]
        assert_eq!(resolved, PathBuf::from("/tmp/a%25b.md"));
        #[cfg(windows)]
        assert_eq!(resolved, PathBuf::from(r"C:\tmp\a%25b.md"));
    }

    #[test]
    fn resolves_localhost_file_urls_as_absolute_paths() {
        #[cfg(unix)]
        let href = "file://localhost/home/user/guide.md";
        #[cfg(windows)]
        let href = "file://localhost/C:/home/user/guide.md";
        let path = file_url_to_path(href).unwrap();
        #[cfg(unix)]
        assert_eq!(path, PathBuf::from("/home/user/guide.md"));
        #[cfg(windows)]
        assert_eq!(path, PathBuf::from(r"C:\home\user\guide.md"));
        let resolved = resolve_href(Path::new(BASE), href).unwrap();
        assert_eq!(resolved, path);
    }

    #[test]
    fn still_resolves_relative_links_beside_the_current_file() {
        let resolved = resolve_href(Path::new(BASE), "notes%20one.md").unwrap();
        #[cfg(unix)]
        assert_eq!(resolved, PathBuf::from("/docs/notes one.md"));
        #[cfg(windows)]
        assert_eq!(resolved, PathBuf::from(r"C:\docs\notes one.md"));
    }
}
