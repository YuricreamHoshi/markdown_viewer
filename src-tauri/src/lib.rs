mod commands;
mod encoding;
mod paths;
mod plantuml;
mod settings;
mod watcher;
mod webview_data;

use watcher::WatchState;

pub fn builder() -> tauri::Builder<tauri::Wry> {
    webview_data::prepare();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(WatchState::new())
        .invoke_handler(tauri::generate_handler![
            commands::read_markdown,
            commands::resolve_link,
            commands::read_image_data_url,
            commands::open_external,
            commands::render_plantuml,
            commands::check_plantuml_deps,
            commands::watch_markdown,
            commands::unwatch_markdown,
            commands::list_markdown_siblings,
            commands::load_settings,
            commands::save_settings,
            commands::paths_exist,
            commands::get_startup_file
        ])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    webview_data::prepare();
    builder()
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
