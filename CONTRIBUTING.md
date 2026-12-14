# Contributing to AlderPad

Thanks for your interest in improving AlderPad! Bug reports, UX feedback, and pull requests are welcome.

## Reporting Bugs & Requesting Features

- Check [existing issues](https://github.com/noahbeanie/AlderPad/issues) first to avoid duplicates.
- Use the **Bug Report** or **Feature Request** issue template and include your OS (macOS, Windows, or Linux) and AlderPad version.

## Local Development

### Prerequisites

- **Node.js 20+**
- **Rust** (stable via [rustup](https://rustup.rs))
- **Linux (Debian/Ubuntu):** `sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`

### Run & Verify

```bash
npm install
npm run tauri dev
```

Before opening a pull request, make sure all checks pass:

```bash
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings
```

## Guidelines

- Keep the app fast, lightweight, and uncluttered — avoid adding heavy dependencies unless clearly justified.
- Keep notes 100% readable as standard `.md` files in the user's chosen folder.
- Keep pull requests focused on one change or fix at a time.
