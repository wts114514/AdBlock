fn main() {
    #[cfg(target_os = "windows")]
    {
        // TUN mode needs administrator rights; embed that in the executable
        // manifest so Windows prompts for elevation on launch.
        let attributes = tauri_build::Attributes::new().windows_attributes(
            tauri_build::WindowsAttributes::new()
                .app_manifest(include_str!("windows-app-manifest.xml")),
        );
        tauri_build::try_build(attributes).expect("failed to run tauri-build");
    }

    #[cfg(not(target_os = "windows"))]
    {
        tauri_build::build()
    }
}
