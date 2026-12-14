# Changelog

All notable changes to AlderPad are documented in this file.

## [0.1.4] - 2026-12-14

- **Linux AppImage fix on Arch / CachyOS / Fedora / Wayland:** Automatically disables WebKitGTK's DMA-BUF renderer and preloads the host's `libwayland-client.so.0` inside AppImage builds to prevent `EGL_BAD_PARAMETER` crashes on newer Mesa/Wayland systems.
- **Safer Linux source-build updates:** Locally compiled Linux binaries now fall back cleanly to the GitHub Releases download button instead of overwriting a native binary with an AppImage.
- **Updated screenshots & social preview:** Refreshed Light and Dark Mode showcase imagery across the README and repository preview.

## [0.1.3] - 2026-12-14

- **Quick sidebar update badge:** Added a subtle, directly clickable **Update available** pill right above **Settings** at the bottom of the sidebar (and in the collapsed icon rail) with inline download progress and hover-to-dismiss.
- **Quieter startup:** Removed automatic launch popup toasts in favor of the non-intrusive sidebar badge.

## [0.1.2] - 2026-12-14

- **Smart checklist sorting while typing:** Adding a new unchecked item below already-checked items stays in place while you type, then automatically moves above the checked items once you press `Enter` or leave the line.

## [0.1.1] - 2026-12-14

- **Draggable & auto-sorting checklists:** Added a left grip handle on checklist items for drag-to-reorder, plus automatic sorting of checked items to the bottom of the list (with single-step `Ctrl+Z` / `⌘Z` undo).
- **Uncategorized new notes:** Clicking **New note** or pressing `Ctrl+N` / `⌘N` now always creates an uncategorized note instead of nesting inside `Daily/`.
- **In-app updates:** Added background GitHub Releases update checks and 1-click **Update & Restart** under **Settings → About**.

## [0.1.0] - 2026-12-12

- Initial release of AlderPad for macOS (Universal), Windows, and Linux.
- Native Tauri v2 + Rust backend with in-memory full-text search, pinned notes, drag-to-reorder folders and notes, daily notes, editable templates, customizable shortcuts, light & dark themes, `.trash/` recovery, and PDF / HTML / Markdown export.
