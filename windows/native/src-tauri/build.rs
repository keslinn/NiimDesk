fn main() {
    let manifest = tauri_build::AppManifest::new().commands(&[
        "serial_ports", "serial_open", "serial_read", "serial_write", "serial_close",
    ]);
    let windows = tauri_build::WindowsAttributes::new()
        .app_manifest(include_str!("../../shared/windows-app-manifest.xml"));
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(manifest)
            .windows_attributes(windows),
    )
    .expect("failed to build the NiimDesk Native Windows shell");
}
