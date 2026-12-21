//! The popup owns only a view and a draft. The main webview owns all stores.
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    AppHandle, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

struct Popup {
    visible: AtomicBool,
    anchored: bool,
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let w = WebviewWindowBuilder::new(app, "mini", WebviewUrl::App("mini.html".into()))
        .title("Calino · Mini")
        .inner_size(400., 620.)
        .visible(false)
        .transparent(true)
        .decorations(false)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .shadow(false)
        .on_navigation(|url| {
            matches!(url.path(), "/mini.html" | "mini.html")
                && (url.scheme() == "tauri"
                    || url.host_str() == Some("tauri.localhost")
                    || (tauri::is_dev() && url.host_str() == Some("localhost")))
        })
        .build()?;
    #[cfg(target_os = "linux")]
    let anchored = anchor(&w);
    #[cfg(not(target_os = "linux"))]
    let anchored = false;
    app.manage(Popup {
        visible: AtomicBool::new(false),
        anchored,
    });
    Ok(())
}

#[cfg(target_os = "linux")]
fn anchor(w: &WebviewWindow) -> bool {
    use gtk::prelude::*;
    use libloading::Library;
    use std::ffi::c_void;
    let Ok(content) = w.default_vbox() else {
        return false;
    };
    if crate::shortcuts::direct() {
        return false;
    }
    // GTK3 layer shell is optional. Resolve its stable C ABI before making any
    // changes, on the GTK thread, before the hidden window is first mapped.
    // Keep the module loaded: GTK holds its callbacks for the process lifetime.
    unsafe {
        let Ok(lib) = Library::new("libgtk-layer-shell.so.0") else {
            return false;
        };
        type Window = *mut c_void;
        let (Ok(supported), Ok(init), Ok(layer), Ok(edge), Ok(margin), Ok(keyboard)) = (
            lib.get::<unsafe extern "C" fn() -> i32>(b"gtk_layer_is_supported"),
            lib.get::<unsafe extern "C" fn(Window)>(b"gtk_layer_init_for_window"),
            lib.get::<unsafe extern "C" fn(Window, i32)>(b"gtk_layer_set_layer"),
            lib.get::<unsafe extern "C" fn(Window, i32, i32)>(b"gtk_layer_set_anchor"),
            lib.get::<unsafe extern "C" fn(Window, i32, i32)>(b"gtk_layer_set_margin"),
            lib.get::<unsafe extern "C" fn(Window, i32)>(b"gtk_layer_set_keyboard_mode"),
        ) else {
            return false;
        };
        if supported() == 0 {
            return false;
        }
        let window = gtk::Window::new(gtk::WindowType::Toplevel);
        window.set_decorated(false);
        window.set_default_size(400, 620);
        window.set_resizable(false);
        window.set_skip_taskbar_hint(true);
        if let Some(screen) = gtk::prelude::WidgetExt::screen(&window) {
            window.set_visual(screen.rgba_visual().as_ref());
        }
        // The WebKit view paints the rounded card. Clear the host instead of
        // letting the GTK theme paint a rectangular background behind it.
        window.set_app_paintable(true);
        window.connect_draw(|_, cr| {
            let _ = cr.save();
            cr.set_operator(gtk::cairo::Operator::Clear);
            let _ = cr.paint();
            let _ = cr.restore();
            gtk::glib::Propagation::Proceed
        });
        let ptr = window.as_ptr().cast();
        init(ptr);
        let display = gtk::prelude::WidgetExt::display(&window);
        let monitor = display.primary_monitor().or_else(|| {
            (0..display.n_monitors())
                .filter_map(|i| display.monitor(i))
                .find(|m| m.geometry().x() == 0)
        });
        if let (Ok(set), Some(m)) = (
            lib.get::<unsafe extern "C" fn(Window, *mut c_void)>(b"gtk_layer_set_monitor"),
            monitor,
        ) {
            set(ptr, m.as_ptr().cast());
        }
        layer(ptr, 3); // overlay
        for side in [1, 3] {
            edge(ptr, side, 1);
            margin(ptr, side, 6);
        } // right, bottom
        keyboard(ptr, 2); // on demand; never grab the whole desktop
        std::mem::forget(lib);
        if let Some(parent) = content
            .parent()
            .and_then(|p| p.downcast::<gtk::Container>().ok())
        {
            parent.remove(&content);
        }
        window.add(&content);
        let app = w.app_handle().clone();
        window.connect_focus_out_event(move |_, _| {
            hide(&app);
            gtk::glib::Propagation::Proceed
        });
        let app = w.app_handle().clone();
        window.connect_delete_event(move |_, _| {
            hide(&app);
            gtk::glib::Propagation::Stop
        });
        LAYER.with(|slot| slot.replace(Some(window)));
    }
    true
}

#[tauri::command]
pub fn mini_active(app: AppHandle) -> bool {
    app.state::<Popup>().visible.load(Ordering::Acquire)
}

// Only the two bundled views exchange messages; no second store hydration.
#[tauri::command]
pub fn mini_message(window: WebviewWindow, message: serde_json::Value) -> tauri::Result<()> {
    let target = match window.label() {
        "main" => "mini",
        "mini" => "main",
        _ => return Ok(()),
    };
    if let Some(other) = window.app_handle().get_webview_window(target) {
        other.eval(format!(
            "window.dispatchEvent(new CustomEvent('calino-message',{{detail:{message}}}))"
        ))?;
    }
    Ok(())
}

fn notify(app: &AppHandle, open: bool) {
    for id in ["main", "mini"] {
        if let Some(w) = app.get_webview_window(id) {
            let _ = w.eval(format!(
                "window.dispatchEvent(new CustomEvent('calino-mini',{{detail:{open}}}))"
            ));
        }
    }
}

pub fn hide(app: &AppHandle) {
    let Some(state) = app.try_state::<Popup>() else {
        return;
    };
    if !state.visible.swap(false, Ordering::AcqRel) {
        return;
    }
    #[cfg(target_os = "linux")]
    if state.anchored {
        layer_visible(app, false);
    }
    if !state.anchored {
        if let Some(w) = app.get_webview_window("mini") {
            let _ = w.hide();
        }
    }
    notify(app, false);
}

pub fn show(app: &AppHandle, toggle: bool) {
    let Some(state) = app.try_state::<Popup>() else {
        return;
    };
    if toggle && state.visible.load(Ordering::Acquire) {
        hide(app);
        return;
    }
    let Some(w) = app.get_webview_window("mini") else {
        return;
    };
    if !state.anchored {
        let monitor = app
            .cursor_position()
            .ok()
            .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
            .or_else(|| w.primary_monitor().ok().flatten());
        if let Some(m) = monitor {
            let area = m.work_area();
            let offset = |total: u32, logical: f64| {
                total.saturating_sub((logical * m.scale_factor()).round() as u32) as i32
            };
            let _ = w.set_position(PhysicalPosition::new(
                area.position.x + offset(area.size.width, 406.),
                area.position.y + offset(area.size.height, 626.),
            ));
        }
    }
    state.visible.store(true, Ordering::Release);
    #[cfg(target_os = "linux")]
    if state.anchored {
        layer_visible(app, true);
    }
    if !state.anchored {
        let _ = w.show();
        let _ = w.set_focus();
    }
    notify(app, true);
}

#[cfg(target_os = "linux")]
thread_local! { static LAYER: std::cell::RefCell<Option<gtk::Window>> = const {std::cell::RefCell::new(None)}; }
#[cfg(target_os = "linux")]
fn layer_visible(app: &AppHandle, show: bool) {
    use gtk::prelude::*;
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = LAYER.with(|slot| slot.borrow().clone()) {
            if show {
                window.show_all();
                window.queue_draw();
            } else {
                window.hide();
            }
        }
    });
}
