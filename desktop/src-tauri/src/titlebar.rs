/// Tints the native title bar to the app's theme colours (`shim/titlebar.js`
/// sends them). Windows 11 only: Windows 10 ignores the colour attributes, and
/// on Linux the window manager draws the frame.
#[tauri::command]
pub fn set_titlebar_colors(
    window: tauri::WebviewWindow,
    background: [u8; 3],
    text: [u8; 3],
    material: bool,
) {
    #[cfg(windows)]
    dwm::apply(&window, background, text, material);
    #[cfg(not(windows))]
    let _ = (window, background, text, material);
}

#[cfg(windows)]
mod dwm {
    use std::ffi::c_void;
    use windows_sys::Win32::Graphics::Dwm::{
        DWMWA_CAPTION_COLOR, DWMWA_COLOR_DEFAULT, DWMWA_TEXT_COLOR, DWMWA_USE_IMMERSIVE_DARK_MODE,
        DWMWINDOWATTRIBUTE, DwmSetWindowAttribute,
    };

    pub fn apply(
        window: &tauri::WebviewWindow,
        background: [u8; 3],
        text: [u8; 3],
        material: bool,
    ) {
        let Ok(hwnd) = window.hwnd() else { return };
        // Set on the frame only. `set_theme` would also force the webview's
        // prefers-color-scheme and break the app's "follow system" theme.
        let dark = i32::from(luminance(background) < 0.5); // light caption-button glyphs
        unsafe {
            set(hwnd.0, DWMWA_USE_IMMERSIVE_DARK_MODE, &dark);
            let caption = if material {
                DWMWA_COLOR_DEFAULT
            } else {
                colorref(background)
            };
            set(hwnd.0, DWMWA_CAPTION_COLOR, &caption);
            set(hwnd.0, DWMWA_TEXT_COLOR, &colorref(text));
        }
    }

    /// Failures (an attribute this Windows version lacks) are deliberately ignored.
    unsafe fn set<T>(hwnd: *mut c_void, attribute: DWMWINDOWATTRIBUTE, value: &T) {
        unsafe {
            DwmSetWindowAttribute(
                hwnd,
                attribute as u32, // the constants are i32, the parameter u32
                (value as *const T).cast(),
                size_of::<T>() as u32,
            );
        }
    }

    fn colorref([r, g, b]: [u8; 3]) -> u32 {
        u32::from(r) | u32::from(g) << 8 | u32::from(b) << 16
    }

    fn luminance([r, g, b]: [u8; 3]) -> f32 {
        (0.2126 * f32::from(r) + 0.7152 * f32::from(g) + 0.0722 * f32::from(b)) / 255.0
    }
}
