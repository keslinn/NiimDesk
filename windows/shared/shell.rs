// Shared startup helpers for the two NiimDesk Windows shells.
//
// The Standard and Native crates compile this same file through `#[path]`,
// so their WebView2 Runtime probe, bilingual startup dialogs and failure
// handling stay identical without adding a third Cargo package to the lock.

const WEBVIEW2_MESSAGE_ZH: &str =
    "未检测到可用的 Microsoft Edge WebView2 Runtime，无法启动 NiimDesk。\n\n请先安装或修复 WebView2 Runtime 后重试。";
const WEBVIEW2_MESSAGE_EN: &str =
    "Microsoft Edge WebView2 Runtime is unavailable, so NiimDesk cannot start.\n\nInstall or repair the WebView2 Runtime and try again.";
const STARTUP_FAILURE_ZH: &str = "NiimDesk 启动失败：";
const STARTUP_FAILURE_EN: &str = "NiimDesk failed to start: ";

/// User-facing message for a missing or broken WebView2 Runtime.
pub fn webview2_missing_message(error: &str) -> String {
    format!(
        "{WEBVIEW2_MESSAGE_ZH}\n\n{WEBVIEW2_MESSAGE_EN}\n\nDetails / 详情: {error}"
    )
}

/// User-facing message for any other fatal error returned by Tauri.
pub fn startup_failure_message(error: &str) -> String {
    format!("{STARTUP_FAILURE_ZH}{error}\n\n{STARTUP_FAILURE_EN}{error}")
}

/// Return Ok only when the system WebView2 Runtime can be queried.
#[cfg(windows)]
pub fn check_webview2_runtime() -> Result<(), String> {
    tauri::webview_version()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[cfg(not(windows))]
pub fn check_webview2_runtime() -> Result<(), String> {
    Ok(())
}

/// Show a native error dialog on Windows and exit with a failure code.
pub fn fail_startup(caption: &str, message: &str) -> ! {
    #[cfg(windows)]
    {
        show_startup_error(caption, message);
    }
    #[cfg(not(windows))]
    {
        eprintln!("{caption}: {message}");
    }
    std::process::exit(1);
}

#[cfg(windows)]
fn show_startup_error(caption_text: &str, message: &str) {
    use std::ffi::c_void;

    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(
            hwnd: *mut c_void,
            lp_text: *const u16,
            lp_caption: *const u16,
            u_type: u32,
        ) -> i32;
    }

    let caption: Vec<u16> = caption_text
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let body: Vec<u16> = message.encode_utf16().chain(std::iter::once(0)).collect();

    // MB_OK | MB_ICONERROR | MB_SETFOREGROUND | MB_TOPMOST
    const MB_OK: u32 = 0x0000_0000;
    const MB_ICONERROR: u32 = 0x0000_0010;
    const MB_SETFOREGROUND: u32 = 0x0001_0000;
    const MB_TOPMOST: u32 = 0x0004_0000;

    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            body.as_ptr(),
            caption.as_ptr(),
            MB_OK | MB_ICONERROR | MB_SETFOREGROUND | MB_TOPMOST,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webview2_message_is_bilingual_and_keeps_detail() {
        let text = webview2_missing_message("runtime missing");
        assert!(text.contains("WebView2 Runtime"));
        assert!(text.contains("无法启动 NiimDesk"));
        assert!(text.contains("cannot start"));
        assert!(text.contains("runtime missing"));
    }

    #[test]
    fn startup_failure_message_is_bilingual() {
        let text = startup_failure_message("boom");
        assert!(text.contains("启动失败"));
        assert!(text.contains("failed to start"));
        assert!(text.contains("boom"));
    }
}
