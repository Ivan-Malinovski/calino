//! Closing the window hides Calino to the tray, so reminders keep firing;
//! only the tray's Quit exits.

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Window, WindowEvent};
use tauri_plugin_notification::NotificationExt;

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Show Calino", true, None::<&str>)?;
    let mini = MenuItem::with_id(app, "mini", "Mini calendar", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &mini, &quit])?;

    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Calino")
        .menu(&menu)
        .show_menu_on_left_click(false) // left click opens the window, right click the menu
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
            "mini" => crate::shortcuts::activate(app, true, false),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// Hide instead of close. Also catches Alt+F4 and "Close window" in the taskbar.
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if window.label() == "mini" {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
        }
        if matches!(
            event,
            WindowEvent::Focused(false) | WindowEvent::CloseRequested { .. }
        ) {
            crate::popup::hide(window.app_handle());
        }
        return;
    }
    if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        let _ = window.hide();

        hint_once(window.app_handle());
    }
}

/// The first time the window is closed, say where it went. A marker file in
/// the app's data folder keeps it to once per install.
fn hint_once(app: &AppHandle) {
    let Ok(dir) = app.path().app_local_data_dir() else {
        return;
    };
    let marker = dir.join("tray-hint-shown");
    if marker.exists() {
        return;
    }
    let shown = app
        .notification()
        .builder()
        .title("Calino is still running")
        .body("It's in the system tray, so reminders keep working. Use Quit in the tray menu to exit.")
        .show();
    if shown.is_ok() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(marker, "");
    }
}

pub fn show_main(app: &AppHandle) {
    crate::popup::hide(app);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}
