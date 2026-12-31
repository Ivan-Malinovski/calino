use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[derive(Default)]
pub struct DesktopState {
    #[cfg(target_os = "linux")]
    pub portal: crate::portal::State,
    bindings: Mutex<[String; 2]>,
}

#[tauri::command]
pub fn set_shortcut(app: AppHandle, mini: bool, key: String) -> Result<(), String> {
    if !direct() {
        return Err("Use the desktop portal".into());
    }
    let state = app.state::<DesktopState>();
    let mut keys = state.bindings.lock().unwrap();
    let slot = usize::from(mini);
    if keys[slot] == key {
        return Ok(());
    }
    let shortcuts = app.global_shortcut();
    if !key.is_empty() {
        if !key.contains('+') || shortcuts.is_registered(key.as_str()) {
            return Err("Unavailable shortcut".into());
        }
        shortcuts
            .on_shortcut(key.as_str(), move |app, _, event| {
                if event.state == ShortcutState::Pressed {
                    activate(app, mini, true);
                }
            })
            .map_err(|e| e.to_string())?;
    }
    if !keys[slot].is_empty() {
        if let Err(e) = shortcuts.unregister(keys[slot].as_str()) {
            if !key.is_empty() {
                let _ = shortcuts.unregister(key.as_str());
            }
            return Err(e.to_string());
        }
    }
    keys[slot] = key;
    Ok(())
}

#[tauri::command]
pub fn exit_mini(app: AppHandle, hide: bool) {
    crate::popup::hide(&app);
    if !hide {
        crate::tray::show_main(&app);
    }
}

pub fn activate(app: &AppHandle, mini: bool, toggle: bool) {
    if mini {
        crate::popup::show(app, toggle);
        return;
    }
    let Some(w) = app.get_webview_window("main") else {
        return;
    };
    if toggle
        && w.is_visible().unwrap_or(false)
        && !w.is_minimized().unwrap_or(false)
        && w.is_focused().unwrap_or(false)
    {
        let _ = w.hide();
    } else {
        crate::tray::show_main(app);
    }
}

pub fn direct() -> bool {
    !cfg!(target_os = "linux")
        || (std::env::var_os("DISPLAY").is_some()
            && std::env::var_os("WAYLAND_DISPLAY").is_none()
            && std::env::var_os("WAYLAND_SOCKET").is_none()
            && std::env::var("XDG_SESSION_TYPE").as_deref() != Ok("wayland"))
}

#[tauri::command]
pub async fn shortcut_backend() -> &'static str {
    #[cfg(target_os = "linux")]
    {
        if direct() {
            return "x11";
        }
        return crate::portal::backend().await;
    }
    #[cfg(not(target_os = "linux"))]
    "native"
}

#[tauri::command]
pub async fn portal_shortcuts(
    app: AppHandle,
    labels: [String; 2],
    configure: bool,
    enabled: bool,
) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    if !direct() {
        return crate::portal::update(app, labels, configure, enabled).await;
    }
    #[cfg(not(target_os = "linux"))]
    let _ = (app, labels, configure, enabled);
    Err("Portal unavailable".into())
}

pub fn launch(app: &AppHandle, args: &[String], cold: bool) {
    if crate::startup::unattended(args) {
        return;
    }
    match args.get(1).map(String::as_str) {
        Some("--mini") => activate(app, true, !cold),
        Some("--toggle") if !cold => activate(app, false, true),
        _ if !cold => crate::tray::show_main(app),
        _ => (),
    }
}
