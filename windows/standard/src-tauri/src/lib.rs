#[path = "../../../shared/shell.rs"]
mod shell;

const WINDOW_TITLE: &str = "NiimDesk 0.1.0";

pub fn run() {
    if let Err(error) = shell::check_webview2_runtime() {
        shell::fail_startup(WINDOW_TITLE, &shell::webview2_missing_message(&error));
    }

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::default().build());

    if let Err(error) = builder.run(tauri::generate_context!()) {
        shell::fail_startup(WINDOW_TITLE, &shell::startup_failure_message(&error.to_string()));
    }
}
