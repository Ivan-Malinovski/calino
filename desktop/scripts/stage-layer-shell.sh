#!/usr/bin/env bash
# linuxdeploy cannot discover the optional dlopen dependency from the ELF headers.
set -euo pipefail
cd "$(dirname "$0")/../src-tauri"
pkg-config --print-errors --atleast-version=0.6.0 gtk-layer-shell-0
libdir=$(pkg-config --variable=libdir gtk-layer-shell-0)
# Copy the library, not the distro's symlink to a versioned file.
install -Dm755 "$libdir/libgtk-layer-shell.so.0" target/packaging/libgtk-layer-shell.so.0
