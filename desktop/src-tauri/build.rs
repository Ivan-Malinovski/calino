fn main() {
    // Tauri embeds the generated PNG or ICO in the executable. Cargo
    // otherwise reuses the previous icon on an incremental build.
    println!("cargo:rerun-if-changed=icons");
    tauri_build::build()
}
