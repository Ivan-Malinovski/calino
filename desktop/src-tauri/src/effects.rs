//! Enable the translucent web surfaces only after the native backdrop is ready.
use tauri::WebviewWindow;

#[cfg(target_os = "linux")]
pub mod wayland;

#[tauri::command]
pub async fn set_window_effects(
    window: WebviewWindow,
    main: String,
    mini: String,
    dark: bool,
) -> Result<&'static str, String> {
    if window.label() != "main"
        || ![&main, &mini]
            .iter()
            .all(|effect| matches!(effect.as_str(), "solid" | "mica" | "blur"))
    {
        return Err("Invalid window effect request".into());
    }
    #[cfg(windows)]
    {
        use tauri::Manager;
        let popup = window
            .get_webview_window("mini")
            .ok_or("Missing mini calendar")?;
        Ok(windows::apply(&window, &popup, &main, &mini, dark))
    }
    #[cfg(target_os = "linux")]
    {
        let _ = dark;
        let (send, receive) = tokio::sync::oneshot::channel();
        window
            .run_on_main_thread(move || {
                let _ = send.send(wayland::apply([main == "blur", mini == "blur"]));
            })
            .map_err(|e| e.to_string())?;
        receive.await.map_err(|e| e.to_string())
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        Ok("unsupported")
    }
}

#[cfg(windows)]
mod windows {
    use tauri::WebviewWindow;
    use windows_sys::Win32::Graphics::Dwm::{
        DWMSBT_MAINWINDOW, DWMSBT_NONE, DWMSBT_TRANSIENTWINDOW, DWMWA_SYSTEMBACKDROP_TYPE,
        DWMWA_USE_IMMERSIVE_DARK_MODE, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
        DwmSetWindowAttribute,
    };

    // The documented backdrop types (Windows 11 build 22621+) honor the
    // system's accessibility and power policy. Never use legacy accent hacks.
    fn set(window: &WebviewWindow, effect: &str, dark: bool) -> bool {
        let Ok(hwnd) = window.hwnd() else {
            return false;
        };
        let attribute = |key: i32, value: i32| {
            // SAFETY: hwnd belongs to this live window. Each attribute below
            // takes a four-byte BOOL or enum, copied during the call.
            unsafe {
                DwmSetWindowAttribute(hwnd.0, key as u32, (&value as *const i32).cast(), 4) >= 0
            }
        };
        let backdrop = match effect {
            "mica" => DWMSBT_MAINWINDOW,
            "blur" => DWMSBT_TRANSIENTWINDOW,
            _ => DWMSBT_NONE,
        };
        if backdrop != DWMSBT_NONE {
            attribute(DWMWA_USE_IMMERSIVE_DARK_MODE, i32::from(dark));
            if window.label() == "mini" {
                attribute(DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND);
            }
        }
        attribute(DWMWA_SYSTEMBACKDROP_TYPE, backdrop)
    }

    pub fn apply(
        main: &WebviewWindow,
        mini: &WebviewWindow,
        a: &str,
        b: &str,
        dark: bool,
    ) -> &'static str {
        let disabled = windows_registry::CURRENT_USER
            .open(r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")
            .and_then(|k| k.get_u32("EnableTransparency"))
            .ok()
            == Some(0);
        if disabled || !set(main, a, dark) || !set(mini, b, dark) {
            set(main, "solid", dark);
            set(mini, "solid", dark);
            return if disabled { "disabled" } else { "unsupported" };
        }
        "windows"
    }
}
