mod effects;
mod links;
mod popup;
#[cfg(target_os = "linux")]
mod portal;
mod shortcuts;
mod startup;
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

    let builder = tauri::Builder::default()
        // Must be registered first. Launching Calino again (e.g. while it sits in
        // the tray) brings the running window back instead of starting a copy.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            shortcuts::launch(app, &args, false)
        }))
        .manage(shortcuts::DesktopState::default());
    // The global-hotkey Linux backend requires X11, even for initialization.
    let builder = if shortcuts::direct() {
        builder.plugin(tauri_plugin_global_shortcut::Builder::new().build())
    } else {
        builder
    };
    builder
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(shim)
        .invoke_handler(tauri::generate_handler![
            effects::set_window_effects,
            startup::startup_mode,
            startup::set_startup_mode,
            titlebar::set_titlebar_colors,
            shortcuts::shortcut_backend,
            shortcuts::portal_shortcuts,
            popup::mini_active,
            popup::mini_message,
            popup::mini_corner,
            popup::set_mini_corner,
            shortcuts::set_shortcut,
            shortcuts::exit_mini
        ])
        .setup(|app| {
            let args = std::env::args_os()
                .map(|arg| arg.to_string_lossy().into_owned())
                .collect::<Vec<_>>();
            links::create_main_window(app, !startup::background(&args))?;
            popup::create(app.handle())?;
            #[cfg(target_os = "linux")]
            effects::wayland::init(app.handle());
            tray::create(app.handle())?;
            shortcuts::launch(app.handle(), &args, true);
            Ok(())
        })
        .on_window_event(tray::on_window_event)
        .run(tauri::generate_context!())
        .expect("error while running Calino");
}
