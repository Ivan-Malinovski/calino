# Calino desktop

A [Tauri v2](https://tauri.app) shell that runs the Calino web app as a
standalone desktop app on Windows and Linux. It uses the web build from the
repository root. The desktop controls are in `src/features/desktop/`.
The app version is the version in the root `package.json`.

## Installation

Download the files from the [latest release](https://github.com/Ivan-Malinovski/calino/releases/latest).

### Windows

- **Installer:** `Calino_<version>_x64-setup.exe`. Installs for the current
  user only, so it needs no admin rights. An `.msi` is also attached for
  managed deployments.
- **Portable:** `Calino_<version>_x64-portable.exe`. A single executable that
  runs without installing.

Both need the Microsoft Edge WebView2 runtime, which ships with Windows 10 and
11. The installer downloads it if it is missing.

The builds are not code-signed, so SmartScreen may warn on first launch:
choose _More info → Run anyway_.

### Linux

- **AppImage (portable):** `Calino_<version>_amd64.AppImage`
  ```sh
  chmod +x Calino_*.AppImage
  ./Calino_*.AppImage
  ```
- **Debian/Ubuntu:** `sudo apt install ./Calino_<version>_amd64.deb`
- **Fedora/openSUSE:** `sudo dnf install ./Calino-<version>-1.x86_64.rpm`

### NixOS (flake)

The flake lives in `desktop/`, so its URL needs `?dir=desktop`:

```nix
{
  inputs = {
    calino = {
      url = "github:Ivan-Malinovski/calino?dir=desktop";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs = { nixpkgs, calino, ... }: {
    nixosConfigurations.myhost = nixpkgs.lib.nixosSystem {
      modules = [
        ({ pkgs, ... }: {
          environment.systemPackages = [ calino.packages.${pkgs.system}.default ];
        })
      ];
    };
  };
}
```

Or try it without installing:

```sh
nix run 'github:Ivan-Malinovski/calino?dir=desktop'
```

On NVIDIA GPUs, if the window stays blank, start it with
`WEBKIT_DISABLE_DMABUF_RENDERER=1`.

### Behaviour

- The window controls are in the calendar header. In Settings or when there
  is too little space, the controls move to a separate title bar.
- If the view tabs do not fit, select the current view name to open the
  view menu. To show or hide the Agenda sidebar, first select **Agenda**.
  Then open the view menu again.
- In **Week**, use the arrows next to **Today** to move one week.
  To move one day, put the pointer over the date range or press **Tab**
  until a day arrow has focus. Select the left or right arrow.
  On a touch screen, the day arrows stay visible.
- To move the window, drag an empty part of the header or title bar.
  Double-click the same area to maximize or restore the window.
- To minimize the window, select **Minimize**. To hide Calino in the system
  tray, select **Close to system tray**. Sync and reminders continue.
  To exit Calino, select **Quit** in the tray menu.
- On Windows 11, press **Win+Z** to open [Snap layouts](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/ui/apply-snap-layout-menu).
  The menu does not open when you move the pointer over **Maximize**.
- Web, email and phone links open in your default browser, mail or phone app.
  Other kinds of link, including app links such as `obsidian://`, do nothing.

### Start Calino at sign-in

Automatic startup is off by default. This setting applies to your user
account on this computer.

1. Open **Settings → General → Startup**.
2. Turn on **Start Calino when I sign in**.
3. Keep **Start in the system tray** on to start Calino with the window hidden.
   Turn it off to show the calendar at sign-in.

To show the window, select **Show Calino** in the tray menu or start Calino
again. The second method also works on desktops without a tray icon.
Calino continues to check reminders in the tray. A second sign-in command
leaves the running window as it is.

To stop automatic startup, turn off **Start Calino when I sign in**. Do this
before you remove a portable copy. If you move an AppImage or a portable
executable, open the new copy. Turn on startup again to update the path.

- On Windows, Calino uses the **Calino** entry in the current user's
  `Software\Microsoft\Windows\CurrentVersion\Run` key. If Windows blocks
  startup, enable Calino in **Settings → Apps → Startup** in Windows.
- On Linux, Calino uses `$XDG_CONFIG_HOME/autostart/ski.malinov.calino.desktop`.
  The default configuration directory is `~/.config`. Your desktop session
  must support XDG Autostart. For Nix, install Calino in your profile first.

### Window effects

Both windows use **Solid** by default. The settings stay on this device.

1. Open **Settings → General → Window effects**.
2. Select an effect for **Main window** and **Mini calendar** separately.
3. Select **Back to Calendar** to see the main window. Select **Mini calendar**
   in the tray menu to see the popup.

**Background blur** shows a blurred view of the desktop and other windows.
Windows 11 uses Desktop Acrylic. On Linux, use a Wayland compositor with
the blur capability of `ext-background-effect-v1`. Enable blur in the
compositor settings.

**Mica** uses the desktop wallpaper for its colour. Other windows do not
show through it. Both Windows effects require Windows 11 version 22H2 or
later.

The effect applies to the header, the sidebar and the area around the grid.
The calendar grid, the narrow sidebar drawer and the mini calendar editor
stay solid. Select **Solid** to remove an effect.

Calino hides the controls on unsupported desktops, including X11. If the
system disables effects or requests reduced transparency, Calino uses solid
backgrounds and keeps your selections.

### Shortcuts and command-line actions

Under **Settings → General → Desktop shortcuts**, Windows and Linux X11 users
can record shortcuts directly. No keys are assigned by default. On Wayland,
**Configure** requests the system GlobalShortcuts portal. The desktop decides
which keys can be used. Calino restores an enabled session on launch; **Disable**
closes it without removing the desktop’s saved assignments. Portal v2 supports
reopening the configuration UI; on v1, edit existing assignments in your desktop
settings. No portal is needed for the tray menu or these commands:

```sh
Calino --toggle  # show/focus the full window, or hide it if already focused
Calino --mini    # toggle the mini calendar popup
Calino --minimized  # start in the tray without changing the sign-in setting
```

Each command starts Calino if necessary. Subsequent commands go to the
running instance. The sign-in entry uses `--autostart` for the tray or
`--autostart --show` for a visible window.
On Linux, use the case-sensitive installed executable name `Calino` or replace it
with the absolute path to the AppImage. You can bind these commands in Plasma
System Settings → Keyboard → Shortcuts, or use your compositor's command bindings
(e.g. `bind = SUPER, C, exec, Calino --mini` in Hyprland). Use one binding method
per key combination. Focus and window placement remain compositor-controlled.

The mini calendar opens in the bottom right corner. Pick another corner under
**Settings → General → Desktop shortcuts**. On Wayland, placing it uses the optional
`libgtk-layer-shell.so.0` library and compositor support for layer-shell. Without
either, the mini calendar uses a borderless window, the compositor chooses its
position and the setting is not shown. The AppImage includes the library; DEB and RPM packages request it from the package manager. This is
independent of GlobalShortcuts portal support.

### Show week numbers

1. Open **Settings → Calendar**.
2. Enable **Show Week Numbers in Sidebar and Mini Calendar**.

The sidebar and the mini calendar use the same setting. Each row shows the ISO
week number of its Thursday. Use **Show Week Numbers** to control the numbers
in the main calendar.

### Where your data lives

Accounts, settings and cached calendars are stored by the webview under the
app identifier `ski.malinov.calino`:

- Windows: `%LOCALAPPDATA%\ski.malinov.calino`
- Linux: `~/.local/share/ski.malinov.calino`

The portable Windows build uses the same location, so it shares data with an
installed copy.

## Development

### Prerequisites

- Node.js 22+ and pnpm 10, as for the web app
- Rust via [rustup](https://rustup.rs)
- **Windows:** Visual Studio Build Tools with the "Desktop development with
  C++" workload
  ```powershell
  winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
  winget install Rustlang.Rustup
  ```
- **Linux (Debian/Ubuntu):**
  ```sh
  sudo apt install libwebkit2gtk-4.1-dev libgtk-layer-shell-dev libwayland-dev libayatana-appindicator3-dev librsvg2-dev patchelf build-essential
  ```

### Run and build

From the repository root, after `pnpm install`:

```sh
pnpm desktop:dev     # the Vite dev server inside the app window
pnpm desktop:build   # installers in desktop/src-tauri/target/release/bundle/
```

The desktop directory has its own `package.json` (only the Tauri CLI), which
these scripts install. `tauri build` runs the root `pnpm build` first. On
Windows the portable executable is `desktop/src-tauri/target/release/Calino.exe`.

### How it works

| Path | Purpose |
|---|---|
| `shim/fetch-bridge.js` | Injected before the app loads. Routes the app's cross-origin `fetch` calls through Tauri's Rust HTTP client, so CalDAV/CardDAV work without CORS and with WebDAV methods (`PROPFIND`, `REPORT`, ...). |
| `../src/features/desktop/TitleBar.tsx` | The main window has no system title bar. Its controls mount before the calendar acquires the storage lock. Only the main window has permission to use the title bar commands. |
| `src-tauri/src/links.rs` | Opens links in the browser, mail or phone app instead of the app window. |
| `src-tauri/src/tray.rs` | Close-to-tray, the tray menu, and the one-time "still running" notice. |
| `src-tauri/src/startup.rs` | Reads and updates the sign-in entry. Selects the initial window state. |
| `src-tauri/src/effects.rs`, `src-tauri/src/effects/wayland.rs` | Apply the Windows backdrop or the Wayland blur region. |
| `../src/features/desktop/windowEffects.ts` | Saves local choices and enables translucent surfaces after native confirmation. |
| `src-tauri/` | The rest of the Tauri shell: window config, HTTP/notification/single-instance plugins, permissions. |
| `scripts/icons.mjs` | Generates `src-tauri/icons/` from `public/calino-icon.svg` before each dev run or build. |
| `nix/package.nix`, `flake.nix` | Nix package, built from source. |
| `../.github/workflows/desktop.yml` | Builds Windows and Linux and attaches the installers to each GitHub Release. |

The shell relies on three things in the web app:

1. Cross-origin requests go through the global `fetch`, looked up per request
   (`src/lib/webFetch.ts` outside Capacitor).
2. `pnpm build` outputs to `dist/` with base path `/`.
3. `vite.config.ts` adds the Tauri IPC sources (`ipc:`,
   `http://ipc.localhost`) to the CSP's `connect-src` when `TAURI_ENV_PLATFORM`
   is set, which the Tauri CLI does during desktop builds.

### Icons

The app and tray icons use the rounded outline in `public/calino-icon.svg`.
The generated icons are not committed
(`src-tauri/icons/` is gitignored). `scripts/icons.mjs` runs before every
`tauri dev` and `tauri build` and regenerates them when they are missing or
older than the logo, so a logo change reaches the desktop app on the next
build. Tauri embeds the icons at compile time, so on a fresh clone run
`pnpm desktop:dev` once (or `node desktop/scripts/icons.mjs`) before using
`cargo check` or rust-analyzer in `src-tauri/`.

### Nix dependency hash

`nix/package.nix` pins a hash of the web app's pnpm dependencies. The
`Desktop Check` workflow fails when it is stale, and its log shows the new
value after `got:`. To update it by hand, on a machine with Nix:

1. Set `hash = lib.fakeHash;` in `nix/package.nix`.
2. Run `nix build ./desktop`. It fails with a hash mismatch.
3. Copy the `got: sha256-...` value into `hash` and build again.

## Releases

`.github/workflows/desktop.yml` runs when a GitHub Release is published, which
`scripts/release.sh` does. It checks that the tag matches `package.json`,
builds on Windows and Linux, and attaches:

- `Calino_<version>_x64-setup.exe`, `Calino_<version>_x64_en-US.msi`,
  `Calino_<version>_x64-portable.exe`
- `Calino_<version>_amd64.AppImage`, `Calino_<version>_amd64.deb`,
  `Calino-<version>-1.x86_64.rpm`

`.github/workflows/desktop-check.yml` runs on changes to the desktop app or the
web app's dependencies. It checks the Nix hash, runs the shell's tests and
builds the AppImage and the Windows installers, which can be downloaded from
the run's page.

To rebuild the assets for an existing release, run the workflow by hand from
the Actions tab with the release tag.

Notes:

- The `.msi` target rejects pre-release versions such as `0.44.0-beta.1`.
  Remove it from `bundle.targets` before releasing one.
- Never change `identifier` in `src-tauri/tauri.conf.json`. It decides where
  user data is stored, so changing it makes existing installs start empty.
