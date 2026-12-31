//! Keeps the window on Calino: links open in the system's browser, mail or
//! phone app. Left alone, the webview ignores `target="_blank"` links and
//! `mailto:` links replace the app with a blank page.

use tauri::webview::NewWindowResponse;
use tauri::{App, Url, WebviewWindowBuilder};

/// Builds the window from `tauri.conf.json`, which sets `create: false` so
/// that these handlers can be attached to it.
pub fn create_main_window(app: &App, visible: bool) -> tauri::Result<()> {
    let config = app.config().app.windows[0].clone();
    let dev_url = tauri::is_dev()
        .then(|| app.config().build.dev_url.clone())
        .flatten();

    let builder = WebviewWindowBuilder::from_config(app, &config)?;
    // The alpha channel must be available at creation. The page stays opaque
    // until the user opts in and the compositor accepts the request.
    #[cfg(any(windows, target_os = "linux"))]
    let builder = builder.transparent(cfg!(windows) || !crate::shortcuts::direct());
    builder
        .visible(visible)
        // `target="_blank"` and `window.open`.
        .on_new_window(|url, _features| {
            open_external(&url);
            NewWindowResponse::Deny
        })
        // Anything else that would take the window away from the app.
        .on_navigation(move |url| {
            let stays = is_app(url, dev_url.as_ref());
            if !stays {
                open_external(url);
            }
            stays
        })
        .build()?;
    Ok(())
}

/// Whether the window itself may load `url`.
fn is_app(url: &Url, dev_url: Option<&Url>) -> bool {
    match url.scheme() {
        "tauri" | "about" | "blob" | "data" => true,
        // Windows serves the app from http://tauri.localhost.
        "http" | "https" => {
            url.host_str() == Some("tauri.localhost")
                || dev_url.is_some_and(|dev| dev.origin() == url.origin())
        }
        _ => false,
    }
}

/// Links come from calendar invites and contact cards, so only these schemes
/// are handed to the operating system.
fn is_openable(url: &Url) -> bool {
    matches!(url.scheme(), "http" | "https" | "mailto" | "tel")
}

fn open_external(url: &Url) {
    if !is_openable(url) {
        return;
    }
    if let Err(error) = tauri_plugin_opener::open_url(url.as_str(), None::<&str>) {
        eprintln!("Could not open a link: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(value: &str) -> Url {
        Url::parse(value).unwrap()
    }

    #[test]
    fn the_window_only_loads_the_app() {
        assert!(is_app(&url("tauri://localhost/month"), None));
        assert!(is_app(&url("http://tauri.localhost/month"), None));
        assert!(!is_app(&url("https://example.com/"), None));
        assert!(!is_app(&url("mailto:someone@example.com"), None));
        assert!(!is_app(&url("http://localhost:5173/"), None));
        assert!(is_app(
            &url("http://localhost:5173/month"),
            Some(&url("http://localhost:5173"))
        ));
    }

    #[test]
    fn only_web_mail_and_phone_links_reach_the_system() {
        for allowed in [
            "https://example.com/",
            "http://example.com/",
            "mailto:someone@example.com",
            "tel:+4512345678",
        ] {
            assert!(is_openable(&url(allowed)), "{allowed}");
        }
        for refused in [
            "file:///etc/passwd",
            "smb://server/share",
            "search-ms:query=x",
        ] {
            assert!(!is_openable(&url(refused)), "{refused}");
        }
    }
}
