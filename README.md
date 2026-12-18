<p align="center">
  <img src="docs/app-icon.png" alt="AlderPad" width="84" height="84" />
</p>

<h1 align="center">AlderPad</h1>

<p align="center">
  A fast, lightweight desktop notes app built with Tauri &amp; Rust.<br />
  Opens instantly. Zero bloat.
</p>

<p align="center">
  <a href="https://github.com/noahbeanie/AlderPad/releases/latest">
    <img src="https://img.shields.io/github/v/release/noahbeanie/AlderPad?style=flat&color=3d6347" alt="Latest Release" />
  </a>
  <a href="https://github.com/noahbeanie/AlderPad/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/noahbeanie/AlderPad/ci.yml?style=flat&label=CI" alt="CI Status" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-525252?style=flat" alt="MIT License" />
  </a>
</p>

<p align="center">
  <a href="https://github.com/noahbeanie/AlderPad/releases/latest"><strong>Download Latest Release</strong></a>
  &nbsp;·&nbsp;
  macOS · Windows · Linux
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshot-light.jpg" />
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.jpg" />
    <img src="docs/screenshot-light.jpg" alt="AlderPad workspace" width="100%" />
  </picture>
</p>

---

AlderPad is a desktop notes app that launches in a split second and stays out of your way. Pick any folder on your computer or network drive, organize notes with folders and pins, and write without accounts, sync layers, or subscriptions.

### Install

Grab the installer for your OS from the **[Releases page](https://github.com/noahbeanie/AlderPad/releases/latest)**:

- **macOS** — Download the `.dmg` (Universal: Apple Silicon & Intel), open it, and drag **AlderPad** into Applications.
  *First launch note: because releases aren't Apple-notarized yet, run `xattr -cr /Applications/AlderPad.app` once in Terminal if macOS blocks it.*
- **Windows** — Download and run the `.exe` installer (Windows 10/11).
  *If SmartScreen prompts on first run, click **More info → Run anyway**.*
- **Linux** — Download the `.AppImage` (make executable and run on any distro), `.deb` for Ubuntu/Debian (`sudo apt install ./AlderPad_*.deb`), or `.rpm` for Fedora/RHEL (`sudo dnf install ./AlderPad-*.rpm`).

Once installed, AlderPad quietly checks for new versions and supports 1-click **Update & Restart** right from the sidebar or **Settings → About**.

### What's inside

- **Fast, tiny footprint.** Tauri v2 + Rust backend with an in-memory full-text search index and a ~9 MB standalone binary.
- **Rich editor.** Clean formatting with `/` slash commands (headings, draggable auto-sorting checklists, callouts, toggles, tables, code blocks, highlights, timestamps), floating selection toolbar, pasted images, and an optional raw Markdown view.
- **Simple organization.** Pinned notes at the top, drag-to-reorder folders and notes, daily notes (`Today`), reusable templates you edit right inside the app, and automatic `[[wikilink]]` updates when notes move or rename.
- **Built for daily use.** Centered full-text search with highlighted snippets, customizable cross-platform shortcuts (`⌘` on macOS, `Ctrl` on Linux and Windows), soft-delete `.trash/` recovery, multi-window note view, and PDF / HTML / Markdown export.

### Light & Dark Themes (Defaults to System Theme)

| Light Mode | Dark Mode |
| :---: | :---: |
| ![AlderPad Light Mode](docs/screenshot-light.jpg) | ![AlderPad Dark Mode](docs/screenshot-dark.jpg) |

### Folder layout

Everything stays readable inside your chosen folder:

```text
notes/
├── *.md                    # Your notes and subfolders
├── Daily/                  # Daily notes
├── assets/                 # Pasted images and attached files
├── templates/              # Reusable .md templates
├── .trash/                 # Recently deleted notes
└── .alderpad/settings.json # Appearance, ordering, and custom shortcuts
```

<details>
<summary><strong>Build from source (developers)</strong></summary>

Requires **Node.js 20+** and **Rust** (stable). On Debian/Ubuntu, install the WebKitGTK libraries first:

```bash
sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf
```

```bash
git clone https://github.com/noahbeanie/AlderPad.git
cd AlderPad
npm install

npm run tauri dev       # Run in development
npm run install:local   # Build & install locally on Linux (~/.local/bin/alderpad)
npm run tauri build     # Build release installer for your current OS
```

Run tests:

```bash
npm test
cargo test --manifest-path src-tauri/Cargo.toml
```

</details>

### Changelog & Contributing

See [CHANGELOG.md](CHANGELOG.md) for release history and [CONTRIBUTING.md](CONTRIBUTING.md) if you'd like to report a bug or submit a pull request.

### License

[MIT](LICENSE)
