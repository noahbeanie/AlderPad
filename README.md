<p align="center">
  <img src="docs/app-icon.png" alt="AlderPad" width="84" height="84" />
</p>

<h1 align="center">AlderPad</h1>

<p align="center">
  A fast, 9 MB native markdown notebook built in Rust.<br />
  Plain <code>.md</code> files on disk. Calm interface. Zero bloat.
</p>

<p align="center">
  <a href="https://github.com/noahbeanie/alderpad/releases/latest"><strong>Download Latest Release</strong></a>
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

AlderPad is a desktop notes app designed to open instantly and stay out of your way. Every note lives as a standard `.md` file inside whatever local or network folder you choose, with no database, no account, and no cloud sync layer sitting between you and your writing.

### Install

Grab the installer for your OS from the **[Releases page](https://github.com/noahbeanie/alderpad/releases/latest)**:

- **macOS** — Download the `.dmg` (Universal: Apple Silicon & Intel), open it, and drag **AlderPad** into Applications.
  *First launch note: because releases aren't Apple-notarized yet, run `xattr -cr /Applications/AlderPad.app` once in Terminal if macOS blocks it.*
- **Windows** — Download and run the `.exe` installer (Windows 10/11).
  *If SmartScreen prompts on first run, click **More info → Run anyway**.*
- **Linux** — Download the `.AppImage` (make executable and run on any distro) or the `.deb` package for Ubuntu/Debian (`sudo apt install ./AlderPad_*.deb`).

### What's inside

- **Fast, tiny footprint.** Tauri v2 + Rust backend with an in-memory full-text search index and a ~9 MB standalone binary.
- **Calm editor.** Rich Markdown editing with `/` slash commands (headings, checklists, callouts, toggles, tables, code blocks, highlights, timestamps), floating formatting toolbar, pasted images, and a raw source toggle.
- **Simple organization.** Pinned notes at the top, drag-to-reorder folders and notes, daily notes (`Today`), reusable plain-`.md` templates you edit right inside the app, and automatic `[[wikilink]]` updates when notes move or rename.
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
git clone https://github.com/noahbeanie/alderpad.git
cd alderpad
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

### License

[MIT](LICENSE)
