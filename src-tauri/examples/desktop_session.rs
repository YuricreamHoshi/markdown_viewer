//! Opt-in regression test. Run against the local Vite server with
//! cargo run --manifest-path src-tauri/Cargo.toml --example desktop_session
use serde_json::{Value, json};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::{self, Command},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, SystemTime},
};
use tauri::{
    Listener, LogicalPosition, LogicalSize, Manager, RunEvent, WindowEvent, webview::PageLoadEvent,
};

fn read(path: &Path) -> Value {
    serde_json::from_slice(&fs::read(path).unwrap()).unwrap()
}

fn make_documents(dir: &Path) {
    for name in ["book.md", "ref.md", "notes.md"] {
        let mut doc = if name == "ref.md" {
            "# Reference\n\n"
        } else {
            "# Manual\n\n"
        }
        .to_owned();
        for n in 1..=50 {
            if n == 4 && name == "ref.md" {
                doc.push_str("## Details\n\n");
            } else {
                doc.push_str(&format!("## Chapter {n}\n\n"));
            }
            for row in 1..=4 {
                doc.push_str(&format!("Paragraph {n}.{row} of this manual. "));
                if row == 3 {
                    doc.push_str("[Reference](ref.md#details)");
                }
                doc.push_str("\n\n");
            }
        }
        fs::write(dir.join(name), doc).unwrap();
    }
}

fn main() {
    assert!(
        cfg!(debug_assertions),
        "This test requires an isolated debug profile"
    );
    if let Ok(phase) = env::var("MV_DESKTOP_TEST_PHASE") {
        let dir = PathBuf::from(env::var_os("MARKDOWN_VIEWER_DEV_DATA_DIR").unwrap());
        return run_viewer(dir, phase);
    }
    let exe = env::current_exe().unwrap();
    let nonce = SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let dir = exe.parent().unwrap().join(format!("session-{nonce}"));
    fs::create_dir(&dir).unwrap();
    make_documents(&dir);
    println!("Session test directory: {}", dir.display());
    let mut phases = vec!["prepare", "immediate", "restore"];
    if cfg!(windows) {
        phases.extend(["locked", "verify", "read-error"]);
    }
    for phase in phases {
        let mut child = Command::new(&exe);
        child
            .env("MV_DESKTOP_TEST_PHASE", phase)
            .env("MARKDOWN_VIEWER_DEV_DATA_DIR", &dir)
            .env("WEBVIEW2_USER_DATA_FOLDER", dir.join("webview"));
        if phase == "prepare" {
            child.arg(dir.join("book.md"));
        }
        let status = child.status().unwrap();
        assert!(status.success(), "{phase} failed: {status}");
        let report = read(&dir.join(format!("{phase}.json")));
        println!("{phase}: {report}");
        assert!(report.get("error").is_none(), "{report}");
        let settings = read(&dir.join("settings.json"));
        let session = &settings["session"];
        let original = read(&dir.join("prepare.json"));
        if matches!(phase, "prepare" | "immediate" | "restore") {
            for (idx, field) in ["width", "height", "x", "y"].iter().enumerate() {
                let target = original["bounds"][idx].as_f64().unwrap();
                let actual = report["bounds"][idx].as_f64().unwrap();
                let stored = settings["window"][*field].as_f64().unwrap();
                assert!(
                    (target - actual).abs() < 1. && (target - stored).abs() < 1.,
                    "{field} changed"
                );
            }
        } else {
            assert_eq!(report["maximized"], true);
            assert_eq!(settings["window"]["maximized"], true);
            let saved = session["tabs"][2]["position"]["scrollTop"]
                .as_f64()
                .unwrap();
            assert!((saved - report["notesTop"].as_f64().unwrap()).abs() < 2.);
        }
        if matches!(phase, "prepare" | "immediate") {
            let tabs = session["tabs"].as_array().unwrap();
            assert_eq!(tabs.len(), 2);
            assert_ne!(tabs[0]["id"], tabs[1]["id"]);
            assert_eq!(tabs[0]["path"], tabs[1]["path"]);
            assert_eq!(tabs[0]["viewMode"], "preview");
            assert_eq!(tabs[1]["viewMode"], "source");
            assert_eq!(session["activeTabId"], tabs[1]["id"]);
            assert_eq!(
                session["activationOrder"],
                json!([tabs[0]["id"], tabs[1]["id"]])
            );
            assert_eq!(session["closedTabs"].as_array().unwrap().len(), 1);
            assert_eq!(tabs[0]["history"].as_array().unwrap().len(), 2);
            assert_eq!(tabs[0]["historyIndex"], 0);
            for (pos, key) in [
                (&tabs[0]["position"], "previewTop"),
                (&tabs[1]["position"], "sourceTop"),
                (&tabs[0]["history"][1]["position"], "refTop"),
                (&session["closedTabs"][0]["position"], "notesTop"),
            ] {
                let diff = pos["scrollTop"].as_f64().unwrap() - original[key].as_f64().unwrap();
                assert!(diff.abs() < 2.0, "{key}: {pos}");
            }
            assert_eq!(settings["fontScale"], original["fontScale"]);
            assert_eq!(settings["filesCollapsed"], original["filesCollapsed"]);
            assert_eq!(
                tabs[1]["position"]["sourceLine"].as_f64(),
                original["sourceLine"].as_f64()
            );
            println!("Saved window: {}", settings["window"]);
        }
    }
    // WebView2 may briefly keep its cache open after the process exits.
    let root = fs::canonicalize(exe.parent().unwrap()).unwrap();
    let created = fs::canonicalize(&dir).unwrap();
    assert_eq!(created.parent(), Some(root.as_path()));
    assert_eq!(created.file_name(), dir.file_name());
    for attempt in 0..10 {
        match fs::remove_dir_all(&created) {
            Ok(()) => break,
            Err(err) if attempt == 9 => {
                eprintln!("Test output retained at {}: {err}", dir.display())
            }
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    }
    println!("Desktop session test passed");
}

fn run_viewer(dir: PathBuf, phase: String) {
    let previous = if phase == "prepare" {
        Value::Null
    } else if phase == "verify" || phase == "read-error" {
        read(&dir.join("locked.json"))
    } else {
        read(&dir.join("prepare.json"))
    };
    let args = json!({"phase": phase, "previous": previous});
    let case = fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../scripts/desktop-session.js"),
    )
    .unwrap();
    let script = format!(
        r#"
        (async () => {{
          const report = payload => window.__TAURI_INTERNALS__.invoke("plugin:event|emit",
            {{event: "desktop-session-finished", payload}});
          const retry = () => window.__TAURI_INTERNALS__.invoke("plugin:event|emit",
            {{event: "desktop-session-retry", payload: null}});
          try {{ await report(await ({case})({{...{args}, retry}})); }}
          catch (error) {{ await report({{error:String(error), stack:error.stack}}); }}
        }})()
    "#
    );
    // A broken exit handler must fail the test, never hang CI or close a real viewer.
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(35));
        eprintln!("Desktop session timed out");
        process::exit(1);
    });
    let injected = AtomicBool::new(false);
    let requested = Arc::new(AtomicBool::new(false));
    let flag = requested.clone();
    #[cfg(windows)]
    let lock = {
        use std::os::windows::fs::OpenOptionsExt;
        let guard = if phase == "read-error" {
            let file = dir.join("settings.json");
            let saved = fs::read(&file).unwrap();
            let guard = fs::OpenOptions::new()
                .read(true)
                .share_mode(0)
                .open(file)
                .unwrap();
            Some((guard, saved))
        } else {
            None
        };
        Arc::new(std::sync::Mutex::new(guard))
    };
    let viewer = markdown_viewer_lib::builder()
        .setup(move |app| {
            let window = app.get_webview_window("main").unwrap();
            if phase == "prepare" {
                window.set_size(LogicalSize::new(1120., 740.))?;
                window.set_position(LogicalPosition::new(65., 75.))?;
            }
            #[cfg(windows)]
            {
                let handle = lock.clone();
                let file = dir.join("settings.json");
                app.once("desktop-session-retry", move |_| {
                    let (guard, saved) = handle.lock().unwrap().take().expect("settings locked");
                    drop(guard);
                    assert_eq!(
                        fs::read(file).unwrap(),
                        saved,
                        "previous session was overwritten"
                    );
                    println!("File lock released; original session intact. Retrying via the UI.");
                });
            }
            app.once("desktop-session-finished", move |event| {
                let mut report: Value = serde_json::from_str(event.payload()).unwrap();
                #[cfg(windows)]
                if phase == "locked" && report.get("error").is_none() {
                    use std::os::windows::fs::OpenOptionsExt;
                    let file = dir.join("settings.json");
                    // Allow reads but deny replacement of this disposable test file.
                    let guard = fs::OpenOptions::new()
                        .read(true)
                        .share_mode(1)
                        .open(&file)
                        .unwrap();
                    *lock.lock().unwrap() = Some((guard, fs::read(file).unwrap()));
                }
                let scale = window.scale_factor().unwrap();
                let size = window.inner_size().unwrap().to_logical::<f64>(scale);
                let point = window.outer_position().unwrap().to_logical::<f64>(scale);
                report["bounds"] = json!([size.width, size.height, point.x, point.y]);
                report["maximized"] = json!(window.is_maximized().unwrap());
                fs::write(dir.join(format!("{phase}.json")), report.to_string()).unwrap();
                flag.store(true, Ordering::SeqCst);
                // Same CloseRequested path as clicking the native title bar close button.
                window.close().unwrap();
            });
            Ok(())
        })
        .on_page_load(move |view, page| {
            if matches!(page.event(), PageLoadEvent::Finished)
                && !injected.swap(true, Ordering::SeqCst)
            {
                view.eval(&script).unwrap();
            }
        })
        .build(tauri::generate_context!())
        .unwrap();
    let exit = viewer.run_return(move |_, event| {
        if let RunEvent::WindowEvent {
            event: WindowEvent::CloseRequested { .. },
            ..
        } = event
        {
            println!("CloseRequested in process {}", process::id());
            assert!(requested.load(Ordering::SeqCst));
        }
    });
    assert_eq!(exit, 0);
}
