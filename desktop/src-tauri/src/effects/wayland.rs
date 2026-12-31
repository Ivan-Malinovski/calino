//! GTK owns the connection, surfaces and event loop. Use a private queue on
//! that connection for ext-background-effect-v1. Never create a second surface.
use gtk::{glib, prelude::*};
use std::cell::RefCell;
use tauri::{AppHandle, Manager};
use wayland_client::{
    Connection, Dispatch, EventQueue, Proxy, QueueHandle,
    backend::{Backend, ObjectId},
    delegate_noop,
    globals::{GlobalListContents, registry_queue_init},
    protocol::{
        wl_compositor::WlCompositor, wl_region::WlRegion, wl_registry::WlRegistry,
        wl_surface::WlSurface,
    },
};
use wayland_protocols::ext::background_effect::v1::client::{
    ext_background_effect_manager_v1::{
        Capability, Event, ExtBackgroundEffectManagerV1 as Effects,
    },
    ext_background_effect_surface_v1::ExtBackgroundEffectSurfaceV1 as Effect,
};

#[derive(Default)]
struct Caps {
    blur: bool,
}
delegate_noop!(Caps: ignore WlCompositor);
delegate_noop!(Caps: ignore WlRegion);
delegate_noop!(Caps: ignore Effect);
impl Dispatch<WlRegistry, GlobalListContents> for Caps {
    fn event(
        _: &mut Self,
        _: &WlRegistry,
        _: wayland_client::protocol::wl_registry::Event,
        _: &GlobalListContents,
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
    }
}

impl Dispatch<Effects, ()> for Caps {
    fn event(
        state: &mut Self,
        _: &Effects,
        event: Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if let Event::Capabilities { flags } = event {
            state.blur = u32::from(flags) & Capability::Blur.bits() != 0;
        }
    }
}

struct Host {
    content: gtk::Box,
    window: gtk::Window,
    effect: Option<Effect>,
    region: Option<(i32, i32, i32, i32, i32)>,
    enabled: bool,
}

impl Host {
    fn new(app: &AppHandle, name: &str) -> Option<Self> {
        let content = app.get_webview_window(name)?.default_vbox().ok()?;
        // The mini view may have been reparented to a layer-shell window.
        let window = content.toplevel()?.downcast::<gtk::Window>().ok()?;
        Some(Self {
            content,
            window,
            effect: None,
            region: None,
            enabled: false,
        })
    }

    fn clear(&mut self) {
        if let Some(effect) = self.effect.take() {
            self.region = None;
            effect.destroy();
            self.window.queue_draw();
        }
    }
}

struct Blur {
    connection: Connection,
    queue: EventQueue<Caps>,
    caps: Caps,
    compositor: WlCompositor,
    manager: Effects,
    hosts: [Host; 2],
}

thread_local! {
    static BLUR: RefCell<Option<Blur>> = const { RefCell::new(None) };
}

impl Blur {
    fn connect(app: &AppHandle) -> Option<Self> {
        let hosts = [Host::new(app, "main")?, Host::new(app, "mini")?];
        let display = hosts[0].content.display();
        if display.type_().name() != "GdkWaylandDisplay" {
            return None;
        }
        // SAFETY: the display is a GdkWaylandDisplay. Both strong GTK window
        // refs retain the display for the lifetime of this guest backend.
        let connection = unsafe {
            let ptr = gdk_wayland_sys::gdk_wayland_display_get_wl_display(display.as_ptr().cast());
            if ptr.is_null() {
                return None;
            }
            Connection::from_backend(Backend::from_foreign_display(ptr.cast()))
        };
        let (globals, mut queue) = registry_queue_init::<Caps>(&connection).ok()?;
        let manager = globals.bind(&queue.handle(), 1..=1, ()).ok()?;
        let compositor = globals.bind(&queue.handle(), 1..=1, ()).ok()?;
        let mut caps = Caps::default();
        queue.roundtrip(&mut caps).ok()?;
        Some(Self {
            connection,
            queue,
            caps,
            compositor,
            manager,
            hosts,
        })
    }

    fn refresh(&mut self, index: usize) -> Option<()> {
        let host = &mut self.hosts[index];
        if !self.caps.blur || !host.enabled || !host.window.is_mapped() {
            host.clear();
            return Some(());
        }
        let q = self.queue.handle();
        if host.effect.is_none() {
            let gdk = host.window.window()?;
            // SAFETY: GTK owns this mapped Wayland window. Use the borrowed
            // wl_surface only for this request, on GTK's thread. Unmap drops
            // our effect before GTK can map a replacement surface.
            let surface = unsafe {
                let ptr = gdk_wayland_sys::gdk_wayland_window_get_wl_surface(gdk.as_ptr().cast());
                if ptr.is_null() {
                    return None;
                }
                let id = ObjectId::from_ptr(WlSurface::interface(), ptr.cast()).ok()?;
                WlSurface::from_id(&self.connection, id).ok()?
            };
            host.effect = Some(self.manager.get_background_effect(&surface, &q, ()));
        }
        let (x, y) = host
            .content
            .translate_coordinates(&host.window, 0, 0)
            .unwrap_or_default();
        let (w, h) = (
            host.content.allocated_width(),
            host.content.allocated_height(),
        );
        // Match the webview corners. The mini calendar also has a 10px
        // transparent margin. The maximized main window fills all four corners.
        let (margin, radius) = if index == 1 {
            (10, 18)
        } else if host.window.is_maximized() {
            (0, 0)
        } else {
            (0, 12)
        };
        let bounds = (x, y, w, h, radius);
        if host.region == Some(bounds) {
            return Some(());
        }
        let region = self.compositor.create_region(&q, ());
        rounded_region(w, h, margin, radius, |left, top, width, height| {
            region.add(x + left, y + top, width, height)
        });
        host.effect.as_ref()?.set_blur_region(Some(&region));
        host.region = Some(bounds);
        region.destroy();
        // GTK owns wl_surface.commit, including scale and buffer state.
        host.window.queue_draw();
        Some(())
    }

    fn disable(&mut self) {
        for host in &mut self.hosts {
            host.enabled = false;
            host.clear();
        }
    }
}

fn rounded_region(
    w: i32,
    h: i32,
    margin: i32,
    radius: i32,
    mut add: impl FnMut(i32, i32, i32, i32),
) {
    let inset = margin + radius;
    if w <= 2 * inset || h <= 2 * inset {
        return;
    }
    add(margin, inset, w - 2 * margin, h - 2 * inset);
    for row in 0..radius {
        let dy = radius - row;
        let dx = ((radius * radius - dy * dy) as f64).sqrt() as i32;
        let x = inset - dx;
        add(x, margin + row, w - 2 * x, 1);
        add(x, h - margin - 1 - row, w - 2 * x, 1);
    }
}

pub fn init(app: &AppHandle) {
    let Some(blur) = Blur::connect(app) else {
        return;
    };
    for (i, host) in blur.hosts.iter().enumerate() {
        host.window.connect_unmap(move |_| {
            BLUR.with_borrow_mut(|state| {
                if let Some(blur) = state {
                    blur.hosts[i].clear();
                }
            })
        });
        let handle = app.clone();
        host.window.connect_map(move |_| refresh(&handle, i));
        let handle = app.clone();
        host.content
            .connect_size_allocate(move |_, _| refresh(&handle, i));
    }
    BLUR.with(|state| state.replace(Some(blur)));
    // GDK reads the socket. Drain only our queue, including policy changes.
    let app = app.clone();
    glib::timeout_add_seconds_local(2, move || {
        let changed = BLUR.with_borrow_mut(|state| {
            let Some(blur) = state else { return false };
            let old = blur.caps.blur;
            if blur.queue.dispatch_pending(&mut blur.caps).is_err() {
                blur.caps.blur = false;
            }
            old != blur.caps.blur
        });
        if changed {
            notify(&app);
        }
        glib::ControlFlow::Continue
    });
}

fn notify(app: &AppHandle) {
    if let Some(view) = app.get_webview_window("main") {
        let _ = view.eval("window.dispatchEvent(new Event('calino-effects-changed'))");
    }
}

fn refresh(app: &AppHandle, index: usize) {
    // GTK may create a new wl_surface each time the window leaves the tray.
    // Re-check the backdrop before continuing to show translucent content.
    let failed = BLUR.with_borrow_mut(|state| {
        if let Some(blur) = state
            && blur.refresh(index).is_none()
        {
            blur.disable();
            return true;
        }
        false
    });
    if failed {
        notify(app);
    }
}

pub fn apply(enabled: [bool; 2]) -> &'static str {
    BLUR.with_borrow_mut(|state| {
        let Some(blur) = state else {
            return "unsupported";
        };
        for (i, enable) in enabled.into_iter().enumerate() {
            blur.hosts[i].enabled = enable;
            if blur.refresh(i).is_none() {
                blur.disable();
                return "unsupported";
            }
        }
        if blur.caps.blur {
            "wayland"
        } else {
            "disabled"
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn region_excludes_popup_shadow_and_corners() {
        let mut rects = Vec::new();
        rounded_region(400, 620, 10, 18, |x, y, w, h| rects.push((x, y, w, h)));
        assert!(rects.contains(&(10, 28, 380, 564)));
        assert!(rects.contains(&(28, 10, 344, 1)));
        assert!(
            rects
                .iter()
                .all(|&(x, y, w, h)| x >= 10 && y >= 10 && x + w <= 390 && y + h <= 610)
        );
    }

    #[test]
    fn maximized_region_fills_the_window() {
        let mut rects = Vec::new();
        rounded_region(1280, 840, 0, 0, |x, y, w, h| rects.push((x, y, w, h)));
        assert_eq!(rects, [(0, 0, 1280, 840)]);
        rects.clear();
        rounded_region(1280, 840, 0, 12, |x, y, w, h| rects.push((x, y, w, h)));
        assert!(rects.contains(&(12, 0, 1256, 1)));
        assert!(rects.contains(&(0, 12, 1280, 816)));
    }
}
