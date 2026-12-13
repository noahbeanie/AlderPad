#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "==> Building AlderPad release binary (frontend + Rust/Tauri with embedded assets)..."
npx tauri build --no-bundle --config src-tauri/tauri.linux.conf.json

BIN_SRC="$ROOT_DIR/src-tauri/target/release/alderpad"
BIN_DEST="$HOME/.local/bin/alderpad"
APP_DIR="$HOME/.local/share/applications"
ICON_BASE="$HOME/.local/share/icons/hicolor"

mkdir -p "$HOME/.local/bin" "$APP_DIR"
install -m 755 "$BIN_SRC" "$BIN_DEST"
echo "==> Installed binary to $BIN_DEST"

# Install icons into hicolor theme
install_icon() {
  local size="$1"
  local src="$2"
  if [[ -f "$src" ]]; then
    mkdir -p "$ICON_BASE/${size}x${size}/apps"
    install -m 644 "$src" "$ICON_BASE/${size}x${size}/apps/alderpad.png"
  fi
}

install_icon 32 "$ROOT_DIR/src-tauri/icons/32x32.png"
install_icon 128 "$ROOT_DIR/src-tauri/icons/128x128.png"
install_icon 256 "$ROOT_DIR/src-tauri/icons/128x128@2x.png"
install_icon 512 "$ROOT_DIR/src-tauri/icons/icon.png"

# Write desktop entry
cat > "$APP_DIR/alderpad.desktop" <<EOF
[Desktop Entry]
Name=AlderPad
Comment=Lightweight offline-first markdown notes
Exec=$BIN_DEST %F
Icon=alderpad
Terminal=false
Type=Application
Categories=Office;Utility;TextEditor;
MimeType=text/markdown;text/x-markdown;
StartupWMClass=alderpad
StartupNotify=true
EOF

echo "==> Installed desktop entry to $APP_DIR/alderpad.desktop"

# Refresh desktop & icon caches (best-effort)
command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APP_DIR" 2>/dev/null || true
command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -f -t "$ICON_BASE" 2>/dev/null || true
command -v kbuildsycoca6 >/dev/null 2>&1 && kbuildsycoca6 --noincremental 2>/dev/null || true
command -v kbuildsycoca5 >/dev/null 2>&1 && kbuildsycoca5 --noincremental 2>/dev/null || true

echo ""
echo "AlderPad installed! Launch it from your application menu or run: alderpad"
