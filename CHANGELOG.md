# Changelog

All notable changes to AlderPad are documented in this file.

## [0.2.2] - 2026-12-18

- **Fixed duplicate daily notes when editing or updating mid-edit:** Serialized note saves in both the frontend (`createSaveQueue`) and Rust backend (`save_lock`) so overlapping autosaves or flushes never race to create `-1.md` or spurious `(Conflict ...).md` duplicates.
- **Anchored daily note filenames:** Canonical ISO daily notes (`Daily/YYYY-MM-DD.md` or root `YYYY-MM-DD.md`) now keep their date filename even when you customize the `# Heading` or use a custom `Daily.md` template, so clicking **Today** always reopens the same note instead of creating a duplicate.
- **Safer mid-edit updates & Windows renames:** In-app updates now flush both pending and in-flight editor saves before downloading/installing and before relaunching, daily note creation writes atomically, and normal note renames retry removing the old file briefly to handle transient Windows AV/sync locks.

## [0.2.1] - 2026-12-18

- **Fixed macOS release bundling:** Only exports Apple code-signing environment variables when secrets are configured, preventing unsigned macOS builds from failing during `security import`.
- **Security & file-safety hardening:** Replaced arbitrary-path `write_file` with a native Rust `export_file` save dialog, canonicalized preview paths before checking `.md` extensions, blocked executable asset extensions and symlink escapes across notes/assets/search/file-manager commands, narrowed the static `asset://` scope, and unified safe URL/anchor/asset validation.
- **Data-loss & sync fixes:** Flushes pending saves from both primary and split editors on window close, folder switch, and rename; prevents switching split notes from overwriting the newly opened note; blocks opening the same note in both panes; remaps split view, Back/Forward history, and search results across note/folder renames and moves; fixes Source Mode dropping buffered WYSIWYG edits; serializes concurrent settings writes (`patchSettings`); hardens atomic temp-file writes, case-only renames on Linux, trash IDs, and percent-encoded unused-asset detection.
- **Tag, search, flat-view & editor polish:** Full Rust/editor `#tag` parity (skips `/toc` links, code blocks, inline code, headings, and hex colors), server-side tag filtering beyond top-20 hits with match-centered snippets, Sort menu + Tags section + sorted arrow navigation in flat list mode, pinned folder-note arrow-nav fix, lowercase/CRLF callouts, `ToggleBlock` paste fix, `SortableTaskItem` load guard, modal `Shift+Tab` focus traps, double-submit guards, and print cleanup.

## [0.2.0] - 2026-12-18

- **Inline `#tags` & filtering:** Write `#tags` (including nested `#work/backend`) inline or in YAML frontmatter. Tags render as clickable pills in the editor while automatically skipping headings, code blocks, inline code, links, and hex colors (`#ff8800`). Clicking a tag opens **Search** filtered with a removable tag chip alongside a quick tag bar, and a collapsible **Tags** section appears in the sidebar whenever your folder contains tags.
- **Sidebar sorting:** Sort notes by **Custom order**, **Last edited**, **Title (A–Z)**, or **Date created** from the new sort menu in the sidebar header (supported in both folder-tree and flat views, saved per folder). Dragging a note to reorder it within a folder automatically switches back to **Custom order**.
- **Side-by-side split view:** Open a second note beside the current one using the **Split view** button in the editor header or **Open to the Side** from any note menu. Shortcuts like `Find` and `/` slash commands stay scoped to the focused pane, the Outline rail hides cleanly while split to preserve writing space, and there is no extra chrome when closed.
- **Spellcheck toggle:** Added a per-folder **Spellcheck** switch under **Settings → Appearance** (enabled by default) that updates the editor live.
- **Optional macOS & Windows code signing:** Pre-wired Hardened Runtime, WKWebView entitlements, and optional Apple notarization and Windows Authenticode signing into the release workflow, with setup documentation in `docs/SIGNING.md`. Releases continue building unsigned cleanly whenever signing secrets are not configured.

## [0.1.10] - 2026-12-18

- **Fixed lingering tooltips & animations:** Disabled hoverable-content grace polygons on tooltips, added `pointer-events-none`, and removed exit delay so moving between adjacent toolbar buttons dismisses the previous tooltip immediately. Converted enter/exit/slide animation classes to Tailwind v4 `@utility` rules so `data-state` and `data-side` transitions compile properly across tooltips and dialogs.
- **Fixed `Escape` & `Enter` input bugs:** Pressing `Escape` in **Default Note Name**, template rename, font-size/line-height steppers, and custom page width now properly cancels and reverts instead of saving on blur; pressing `Enter` no longer double-saves.
- **Sidebar & folder tree fixes:** Fixed hover actions (`Pin` / `+`) sticking open after clicking a row or closing a context menu, prevented arrow keys inside open dropdown/context menus from switching notes behind them, automatically expanded collapsed folders when creating a new note from their menu, clamped sidebar width to the window width, fixed Windows path formatting (`Copy Path` and `FolderPicker`), and prevented duplicate folder picker dialogs.
- **Editor & popover fixes:** Cancelled pending rich-editor autosaves when switching into Source Mode, dismissed lingering Link/Emoji popups on note switch or Source Mode, made faded Focus Mode header buttons `inert` (no longer tabbable), wrapped disabled tooltip buttons so tooltips remain readable (Outline in source mode, collapsed update spinner), fixed `#heading` links in the bubble menu, stopped `/` from triggering inside inline code, and fixed `ResizableImage` drag cleanup, `ToggleBlock` duplicate commits, `TableOfContents` initial highlight, and `EditorWidthHandle` stale drops.
- **Modals, Settings & Print fixes:** Stopped the Command Palette from smooth-scrolling hovered items under the cursor and ensured `Escape` closes it from anywhere; prevented Search from creating a note on `Enter` when a search errored; eliminated modal focus bouncing on re-renders and download progress ticks; guarded `NotesContext` reload/save/delete races and `ThemeContext` zoom persistence; fixed 4 Print/PDF bugs (clipped tables, dark-mode checkmark contrast, hidden search toolbar/template banner, and code backgrounds inside callouts).

## [0.1.9] - 2026-12-18

- **Fixed folder-qualified & aliased `[[wikilinks]]`:** Links like `[[Getting Started/Editor & Formatting]]`, `[[Meetings/1-1 with Maya|Maya]]`, and `[[Note#Section]]` now resolve properly and display clean labels instead of raw folder paths or `|alias` syntax. Clicking an unresolved folder-qualified link creates the new note inside that folder, and autocomplete searches both titles and folder paths (automatically using the folder path when two notes share a title).
- **Smoother first launch:** Added a one-click **Use Default Folder** option (`Documents/AlderPad`) alongside **Choose another folder…**, with clear reassurance that existing files are never overwritten and sample notes are only added to empty folders. Fresh folders now automatically open **Welcome to AlderPad** instead of a blank screen.
- **Explicit Rename action:** Added **Rename** to every note's `...` and right-click menu (and in flat list mode), updating the note's top heading, filename, pins, history, and incoming wikilinks automatically.
- **Focus Mode & `/` discoverability:** Added a **Focus Mode** button to the top-right editor header plus a subtle hover-to-reveal **Exit focus** button while active, and enabled a `Type / for blocks…` placeholder on the focused empty line (and `Untitled` on an empty top heading).
- **Updated starter notes & README:** Fixed the stale `Settings → Folder → Recently Deleted` reference to `Settings → Storage → Recently Deleted`, documented renaming and Focus Mode shortcuts, shortened `Copy Filepath` to `Copy Path`, and added `.rpm` install instructions for Linux.

## [0.1.8] - 2026-12-18

- **Settings overhaul:** Rebuilt **Settings** with refreshed card and row styling, segmented controls for font family and text direction, joined steppers for font size and line height, clickable zoom reset, exact pixel hints for page width, accurate light/dark/system theme previews, and a compact live preview placed directly above typography controls.
- **General & Storage tabs:** Split the old **Folder** tab into focused **General** (library, default note naming, templates) and **Storage** (recently deleted, unused attachments, ignored folders) tabs, adding a confirmation prompt before permanently deleting a trashed note and an unused attachment count badge.
- **Streamlined About tab & in-app Changelog:** Removed extraneous info from **Settings → About** and added a **Changelog** button that opens a navigable release-history modal with version rail, `Current` / `New` badges, and keyboard stepping (`←`/`→`).
- **Editor & menu polish:** Added distinct text-selection vs. highlight colors, thin theme-matched scrollbars, subtle code-block borders, placeholder text styling, hover-to-select and category headers in the slash command menu, active checkmarks and `assets/` attachment opening in the bubble menu, soft wrapping in source mode, scoped strikethrough on completed checklist items (so nested unchecked subtasks stay legible), and read-only safety guards on interactive blocks.
- **Sidebar, navigation & modal refinements:** Merged the duplicate collapsed-sidebar expand buttons into a single icon cross-fade, aligned top window spacing across Linux and Settings, fixed drag-overlay icons and truncated labels for folders, added toast feedback for copy-path and pin errors, skipped collapsed sections during keyboard navigation, preserved sidebar visibility when exiting focus mode, prevented the command palette from stealing focus from newly opened dialogs, and added error states and `Esc` handling across search and templates modals.

## [0.1.7] - 2026-12-17

- **In-app patch notes modal:** Added a note icon to the sidebar update alert above **Settings** so you can read formatted release notes (bullets, bold text, and inline code) in a modal before or during an update, with quick actions to view on GitHub or install right away.

## [0.1.6] - 2026-12-17

- **One-click removal for structured blocks:** Added a subtle, right-aligned hover trash button (hidden at rest, hidden in Print/PDF export, single-step `Ctrl+Z` / `⌘Z` undo) to Code Blocks, Callouts, Toggle Lists, Images, Dividers (`---`), and YAML Frontmatter blocks.
- **Easier Frontmatter & collapsed Toggle cleanup:** Toggle Lists can now be removed even while collapsed without flushing stale edits, and empty Frontmatter blocks can also be removed with `Backspace`.
- **Cleaner Print/PDF export:** Ensured the floating table toolbar and all block remove buttons are suppressed when printing or exporting to PDF.

## [0.1.5] - 2026-12-14

- **Automatic background update checks:** AlderPad now checks for new releases periodically while open (every 30 minutes) and when returning to the window (throttled to every 5 minutes), so the sidebar **Update available** badge appears automatically without needing to restart.
- **Reliable Linux link & download opening:** Replaced blocking desktop openers on Linux with a non-blocking launcher that strips AppImage library overrides (`LD_LIBRARY_PATH` / `LD_PRELOAD`), preventing broken external links and giving clear toast feedback when opening GitHub Releases.
- **Cleaner sidebar update pill:** Separated the `×` dismiss control from the main update button so hovering or clicking near the version badge never accidentally dismisses the update.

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
