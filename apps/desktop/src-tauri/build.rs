fn main() {
    let manifest =
        tauri_build::AppManifest::new().commands(&["profiles", "call", "cancel", "local", "agent"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("build Tauri");
}
