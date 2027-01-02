fn main() {
    // The Standard shell exposes no custom invoke commands. Both shells use
    // the shared manifest to declare asInvoker (ordinary-user) execution.
    let windows = tauri_build::WindowsAttributes::new()
        .app_manifest(include_str!("../../shared/windows-app-manifest.xml"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("failed to build the NiimDesk Standard Windows shell");
}
