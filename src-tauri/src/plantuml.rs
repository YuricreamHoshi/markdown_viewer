use std::env;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use serde::Serialize;
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlantumlDeps {
    pub java: bool,
    pub graphviz: bool,
    pub jar: bool,
    pub java_path: Option<String>,
    pub dot_path: Option<String>,
    pub jar_path: Option<String>,
}

pub fn check_deps(app: &AppHandle) -> PlantumlDeps {
    let java_path = find_java();
    let dot_path = find_dot();
    let jar_path = find_jar(app);
    PlantumlDeps {
        java: java_path.is_some(),
        graphviz: dot_path.is_some(),
        jar: jar_path.is_some(),
        java_path: java_path.map(|p| p.to_string_lossy().into_owned()),
        dot_path: dot_path.map(|p| p.to_string_lossy().into_owned()),
        jar_path: jar_path.map(|p| p.to_string_lossy().into_owned()),
    }
}

pub fn render_svg(app: &AppHandle, source: &str) -> Result<String, String> {
    let deps = check_deps(app);
    if !deps.jar {
        return Err("找不到 plantuml.jar".into());
    }
    if !deps.java {
        return Err("缺少 Java，无法渲染 PlantUML".into());
    }
    if !deps.graphviz {
        return Err("缺少 Graphviz，无法渲染 PlantUML".into());
    }

    let java = deps.java_path.unwrap();
    let jar = deps.jar_path.unwrap();
    let dot = deps.dot_path.unwrap();

    let mut command = Command::new(&java);
    command
        .args(["-Dfile.encoding=UTF-8", "-jar", &jar, "-tsvg", "-pipe", "-charset", "UTF-8"])
        .env("GRAPHVIZ_DOT", &dot)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    command.creation_flags(0x08000000);

    let mut child = command
        .spawn()
        .map_err(|err| format!("无法启动 PlantUML: {err}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(normalize_source(source).as_bytes())
            .map_err(|err| format!("无法写入 PlantUML 源码: {err}"))?;
    }

    let output = child
        .wait_with_output()
        .map_err(|err| format!("PlantUML 执行失败: {err}"))?;

    if !output.status.success() {
        let stderr = decode_os_output(&output.stderr);
        let stdout = decode_os_output(&output.stdout);
        return Err(format!(
            "PlantUML 渲染失败 (code {:?}): {stderr} {stdout}",
            output.status.code()
        ));
    }

    let svg = String::from_utf8_lossy(&output.stdout).into_owned();
    if svg.trim().is_empty() {
        return Err("PlantUML 没有输出图像".into());
    }
    Ok(svg)
}

fn decode_os_output(bytes: &[u8]) -> String {
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.trim().to_string();
    }
    let (text, _, _) = encoding_rs::GBK.decode(bytes);
    text.trim().to_string()
}

fn normalize_source(source: &str) -> String {
    let trimmed = source.trim();
    if trimmed.starts_with("@start") {
        trimmed.to_string()
    } else {
        format!("@startuml\n{trimmed}\n@enduml\n")
    }
}

fn find_java() -> Option<PathBuf> {
    find_in_path(if cfg!(windows) { "java.exe" } else { "java" }).or_else(|| {
        env::var_os("JAVA_HOME").map(|home| {
            PathBuf::from(home).join("bin").join(if cfg!(windows) {
                "java.exe"
            } else {
                "java"
            })
        }).filter(|path| path.exists())
    })
}

fn find_dot() -> Option<PathBuf> {
    if let Ok(explicit) = env::var("GRAPHVIZ_DOT") {
        let path = PathBuf::from(explicit);
        if path.exists() {
            return Some(path);
        }
    }

    find_in_path(if cfg!(windows) { "dot.exe" } else { "dot" }).or_else(|| {
        let candidates = [
            r"C:\Program Files\Graphviz\bin\dot.exe",
            r"C:\Program Files (x86)\Graphviz\bin\dot.exe",
        ];
        candidates
            .into_iter()
            .map(PathBuf::from)
            .find(|path| path.exists())
    })
}

fn find_jar(app: &AppHandle) -> Option<PathBuf> {
    let mut candidates = Vec::new();

    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("plantuml.jar"),
    );

    if let Ok(resource_dir) = app.path().resource_dir() {
        candidates.push(resource_dir.join("plantuml.jar"));
        candidates.push(resource_dir.join("resources").join("plantuml.jar"));
    }

    if let Ok(exe) = env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("plantuml.jar"));
            candidates.push(dir.join("resources").join("plantuml.jar"));
        }
    }

    candidates.into_iter().find(|path| path.exists())
}

fn find_in_path(name: &str) -> Option<PathBuf> {
    let path_var = env::var_os("PATH")?;
    env::split_paths(&path_var)
        .map(|dir| dir.join(name))
        .find(|path| path.exists())
}
