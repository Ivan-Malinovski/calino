mod links;
mod titlebar;
mod tray;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Injected into the page before the app's own scripts run.
    let shim = tauri::plugin::Builder::<tauri::Wry>::new("calino-shim")
        .js_init_script(
            concat!(
                include_str!("../../shim/fetch-bridge.js"),
                "\n;\n",
                include_str!("../../shim/titlebar.js"),
            )
            .to_string(),
        )
        .build();

    tauri::Builder::default()
        // Must be registered first. Launching Calino again (e.g. while it sits in
        // the tray) brings the running window back instead of starting a copy.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_main(app)
        }))
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(shim)
        .invoke_handler(tauri::generate_handler![titlebar::set_titlebar_colors])
        .setup(|app| {
            links::create_main_window(app)?;
            Ok(tray::create(app.handle())?)
        })
        .on_window_event(tray::on_window_event)
        .run(tauri::generate_context!())
        .expect("error while running Calino");
}
