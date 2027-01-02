#[cfg(windows)]
mod serial;

#[path = "../../../shared/shell.rs"]
mod shell;

const WINDOW_TITLE: &str = "NiimDesk Native 0.1.0";

pub fn run() {
    if let Err(error) = shell::check_webview2_runtime() {
        shell::fail_startup(WINDOW_TITLE, &shell::webview2_missing_message(&error));
    }

    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder
        .manage(serial::SerialState::default())
        .invoke_handler(tauri::generate_handler![
            serial::serial_ports,
            serial::serial_open,
            serial::serial_read,
            serial::serial_write,
            serial::serial_close,
        ]);

    let result = builder
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .run(tauri::generate_context!());

    if let Err(error) = result {
        shell::fail_startup(WINDOW_TITLE, &shell::startup_failure_message(&error.to_string()));
    }
}
