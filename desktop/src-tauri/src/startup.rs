//! The OS entry is the source of truth. No synced setting can start a program at login.
#[cfg(target_os = "linux")]
use tauri::Manager;
use tauri::WebviewWindow;

const LOGIN: &str = "--autostart";
const SHOW: &str = "--show";

pub fn background(args: &[String]) -> bool {
    match args.get(1).map(String::as_str) {
        Some("--mini" | "--minimized") => true,
        Some(LOGIN) => !args.iter().skip(2).any(|arg| arg == SHOW),
        _ => false,
    }
}

pub fn unattended(args: &[String]) -> bool {
    matches!(args.get(1).map(String::as_str), Some(LOGIN | "--minimized"))
}

fn command(executable: &str, mode: &str) -> String {
    let extra = if mode == "window" { " --show" } else { "" };
    format!("\"{executable}\" {LOGIN}{extra}")
}

fn classify(entry: &str, executable: &str) -> &'static str {
    if entry == command(executable, "tray") {
        "tray"
    } else if entry == command(executable, "window") {
        "window"
    } else {
        "stale"
    }
}

#[tauri::command]
pub fn startup_mode(window: WebviewWindow) -> Result<&'static str, String> {
    access(&window, None)
}

#[tauri::command]
pub fn set_startup_mode(window: WebviewWindow, mode: String) -> Result<&'static str, String> {
    if !matches!(mode.as_str(), "off" | "tray" | "window") {
        return Err("Unknown startup mode".into());
    }
    access(&window, Some(&mode))
}

fn access(window: &WebviewWindow, mode: Option<&str>) -> Result<&'static str, String> {
    if window.label() != "main" {
        return Err("Only the main window can change startup".into());
    }
    #[cfg(target_os = "linux")]
    {
        let path = gtk::glib::user_config_dir().join("autostart/ski.malinov.calino.desktop");
        let binary = window
            .env()
            .appimage
            .map(std::path::PathBuf::from)
            .map(Ok)
            .unwrap_or_else(std::env::current_exe)
            .map_err(|e| e.to_string())?;
        let binary = binary.to_str().ok_or("Invalid executable path")?;
        // Nix's real executable is private to the current store generation.
        let executable = if binary.starts_with("/nix/store/") {
            "Calino"
        } else {
            binary
        };
        linux::update(&path, executable, mode)
    }
    #[cfg(windows)]
    {
        let path = std::env::current_exe().map_err(|e| e.to_string())?;
        windows::update(path.to_str().ok_or("Invalid executable path")?, mode)
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        Err("Unsupported platform".into())
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use super::*;
    use gtk::glib::{KeyFile, KeyFileFlags};
    use std::{fs, path::Path};

    const GROUP: &str = "Desktop Entry";

    // KeyFile handles the desktop-file string escaping. Exec needs another
    // layer for quoted arguments and treats % as a field code introducer.
    fn escape(executable: &str) -> String {
        executable
            .replace('\\', "\\\\")
            .replace('"', "\\\"")
            .replace('`', "\\`")
            .replace('$', "\\$")
            .replace('%', "%%")
    }

    pub(super) fn update(
        path: &Path,
        binary: &str,
        mode: Option<&str>,
    ) -> Result<&'static str, String> {
        let executable = escape(binary);
        let file = KeyFile::new();
        if let Some(mode) = mode {
            if mode == "off" {
                match fs::remove_file(path) {
                    Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
                    _ => return Ok("off"),
                }
            }
            fs::create_dir_all(path.parent().ok_or("No startup directory")?)
                .map_err(|e| e.to_string())?;
            file.set_string(GROUP, "Type", "Application");
            file.set_string(GROUP, "Name", "Calino");
            file.set_string(GROUP, "Exec", &command(&executable, mode));
            file.set_boolean(GROUP, "StartupNotify", false);
            file.save_to_file(path).map_err(|e| e.to_string())?;
        }
        if !path.try_exists().map_err(|e| e.to_string())? {
            return Ok("off");
        }
        file.load_from_file(path, KeyFileFlags::NONE)
            .map_err(|e| e.to_string())?;
        if file.boolean(GROUP, "Hidden").unwrap_or(false)
            || !file
                .boolean(GROUP, "X-GNOME-Autostart-enabled")
                .unwrap_or(true)
        {
            return Ok("off");
        }
        Ok(classify(
            &file.string(GROUP, "Exec").map_err(|e| e.to_string())?,
            &executable,
        ))
    }
}

#[cfg(windows)]
mod windows {
    use super::*;
    use windows_registry::CURRENT_USER;

    const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
    const APPROVED: &str =
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
    const NAME: &str = "Calino";

    pub(super) fn update(exe: &str, mode: Option<&str>) -> Result<&'static str, String> {
        update_entry(RUN, APPROVED, exe, mode)
    }

    fn update_entry(
        run: &str,
        approved: &str,
        exe: &str,
        mode: Option<&str>,
    ) -> Result<&'static str, String> {
        let missing = |code: i32| code == 0x80070002u32 as i32;
        if let Some(mode) = mode {
            if mode == "off" {
                match CURRENT_USER
                    .options()
                    .write()
                    .open(run)
                    .and_then(|k| k.remove_value(NAME))
                {
                    Err(e) if !missing(e.code().0) => return Err(e.to_string()),
                    _ => return Ok("off"),
                }
            }
            let value = command(exe, mode);
            if value.encode_utf16().count() > 260 {
                return Err("The startup command exceeds the Windows Run limit".into());
            }
            CURRENT_USER
                .create(run)
                .and_then(|k| k.set_string(NAME, value))
                .map_err(|e| e.to_string())?;
        }
        let entry = match CURRENT_USER.open(run).and_then(|k| k.get_string(NAME)) {
            Ok(entry) => entry,
            Err(e) if missing(e.code().0) => return Ok("off"),
            Err(e) => return Err(e.to_string()),
        };
        // Task Manager can disable a Run entry without removing it. Never
        // change Windows' approval record to override the user's decision.
        if let Ok(value) = CURRENT_USER.open(approved).and_then(|k| k.get_value(NAME))
            && matches!(value.first(), Some(3 | 7))
        {
            return Ok("blocked");
        }
        Ok(classify(&entry, exe))
    }

    #[test]
    fn register_and_remove_without_overriding_windows_policy() {
        // Never point tests at the user's real startup entries.
        let root = format!(r"Software\CalinoTest-{}", std::process::id());
        let run = format!(r"{root}\Run");
        let approved = format!(r"{root}\Approved");
        let exe = r"C:\Test folder\Calino.exe";
        let update = |mode| update_entry(&run, &approved, exe, mode).unwrap();
        assert_eq!(update(None), "off");
        assert_eq!(update(Some("tray")), "tray");
        assert_eq!(
            CURRENT_USER.open(&run).unwrap().get_string(NAME).unwrap(),
            r#""C:\Test folder\Calino.exe" --autostart"#
        );
        assert_eq!(update(Some("window")), "window");
        assert_eq!(
            update_entry(&run, &approved, "moved", None).unwrap(),
            "stale"
        );
        assert!(update_entry(&run, &approved, &"a".repeat(256), Some("tray")).is_err());
        assert_eq!(update(None), "window");
        let key = CURRENT_USER.create(&approved).unwrap();
        key.set_bytes(NAME, windows_registry::Type::Bytes, &[3, 0, 0, 0])
            .unwrap();
        assert_eq!(update(None), "blocked");
        assert_eq!(update(Some("off")), "off");
        assert_eq!(update(None), "off");
        assert_eq!(key.get_value(NAME).unwrap().first(), Some(&3));
        drop(key);
        CURRENT_USER.remove_tree(&root).unwrap();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn login_is_quiet_and_never_activates_an_existing_instance() {
        for (args, hidden, quiet) in [
            ("Calino", false, false),
            ("Calino --toggle", false, false),
            ("Calino --mini", true, false),
            ("Calino --minimized", true, true),
            ("Calino --autostart", true, true),
            ("Calino --autostart --show", false, true),
        ] {
            let args = args
                .split_whitespace()
                .map(str::to_owned)
                .collect::<Vec<_>>();
            assert_eq!(background(&args), hidden);
            assert_eq!(unattended(&args), quiet);
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn startup_round_trip_and_external_changes() {
        let dir = gtk::glib::mkdtemp(std::env::temp_dir().join("calino-login-XXXXXX")).unwrap();
        let path = dir.join("test.desktop");
        let exe = "/Test Folder/Calino $42% \"one\".AppImage";
        let update = |mode| linux::update(&path, exe, mode).unwrap();
        assert_eq!(update(None), "off");
        assert_eq!(update(Some("tray")), "tray");
        assert_eq!(update(None), "tray");
        assert_eq!(linux::update(&path, "/moved", None).unwrap(), "stale");
        assert_eq!(update(Some("window")), "window");
        std::fs::write(&path, "[Desktop Entry]\nHidden=true\n").unwrap();
        assert_eq!(update(None), "off");
        assert_eq!(update(Some("off")), "off");
        assert!(!path.exists());
        std::fs::remove_dir(dir).unwrap();
    }
}
