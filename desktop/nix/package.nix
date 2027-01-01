{
  lib,
  rustPlatform,
  cargo-tauri,
  nodejs,
  pnpm_10,
  fetchPnpmDeps,
  pnpmConfigHook,
  pkg-config,
  wrapGAppsHook3,
  glib-networking,
  gtk-layer-shell,
  libayatana-appindicator,
  openssl,
  wayland,
  webkitgtk_4_1,
}:

let
  # The flake lives in desktop/, but builds the whole repository.
  root = ../..;
in
rustPlatform.buildRustPackage (finalAttrs: {
  pname = "calino";
  inherit (lib.importJSON (root + "/package.json")) version;

  src = root;

  cargoRoot = "desktop/src-tauri";
  buildAndTestSubdir = finalAttrs.cargoRoot;
  cargoLock.lockFile = root + "/desktop/src-tauri/Cargo.lock";

  # The web app's node_modules. Only the manifest and lockfile go in, so the
  # hash changes only when pnpm-lock.yaml does: then build once and copy the
  # "got:" hash from the error into here.
  pnpmDeps = fetchPnpmDeps {
    inherit (finalAttrs) pname version;
    src = lib.fileset.toSource {
      inherit root;
      fileset = lib.fileset.unions [
        (root + "/package.json")
        (root + "/pnpm-lock.yaml")
      ];
    };
    pnpm = pnpm_10;
    fetcherVersion = 5;
    hash = "sha256-FqvSGZDHiwMBIRLU9XiBx+b35LaTDd+zTK9sLa0pNBs=";
  };

  nativeBuildInputs = [
    cargo-tauri.hook
    nodejs
    pnpm_10
    pnpmConfigHook
    pkg-config
    wrapGAppsHook3
  ];

  buildInputs = [
    glib-networking
    libayatana-appindicator
    openssl
    wayland
    webkitgtk_4_1
  ];

  # Build the web app here rather than through tauri.conf.json's
  # beforeBuildCommand, so the sandbox build doesn't depend on which directory
  # the Tauri CLI treats as the frontend. TAURI_ENV_PLATFORM makes
  # vite.config.ts allow the desktop IPC channel in the CSP, as `tauri build`
  # would.
  tauriBuildFlags = [
    "--config"
    ''{"build":{"beforeBuildCommand":""}}''
  ];

  # Same steps as the hook, minus the pnpm-run Tauri CLI: icons from the
  # logo (they are not committed), then the web app. Subshell + explicit path:
  # the Tauri build hook may already have changed into desktop/src-tauri.
  preBuild = ''
    (
      cd "$NIX_BUILD_TOP/$sourceRoot"
      cargo tauri icon public/calino-icon.svg --output desktop/src-tauri/icons
      TAURI_ENV_PLATFORM=linux pnpm build
    )
  '';

  # The tray and Wayland popup load their libraries with dlopen at runtime.
  preFixup = ''
    gappsWrapperArgs+=(--prefix LD_LIBRARY_PATH : ${lib.makeLibraryPath [ libayatana-appindicator gtk-layer-shell ]})
  '';

  doCheck = false;

  meta = {
    description = "CalDAV/CardDAV calendar client (Tauri desktop build)";
    homepage = "https://github.com/Ivan-Malinovski/calino";
    license = lib.licenses.mit;
    mainProgram = "Calino";
    platforms = lib.platforms.linux;
  };
})
