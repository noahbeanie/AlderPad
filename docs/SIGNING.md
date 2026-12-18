# Code Signing & Notarization

AlderPad's release workflow (`.github/workflows/release.yml`) is pre-wired for optional OS-level code signing and macOS notarization.

- **When the secrets below are not set**, release builds still succeed cleanly and produce unsigned macOS/Windows installers (users will see Gatekeeper / SmartScreen warnings on first launch).
- **When the secrets are added**, GitHub Actions automatically signs the installers (and notarizes the macOS app) on every `v*` tag release.

> **Note:** OS code-signing secrets are separate from `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, which are only used to verify AlderPad's in-app updater packages.

---

## macOS (Signing + Notarization)

### Prerequisites

1. An active **Apple Developer Program** membership ($99/year).
2. A **Developer ID Application** certificate created in the Apple Developer portal (downloaded and installed in Keychain Access on a Mac).
3. An **App-Specific Password** generated at `https://account.apple.com` under *Sign-In and Security → App-Specific Passwords* (used for notarization).
4. Your 10-character **Apple Team ID** from the Apple Developer portal (*Membership details*).

### Export the certificate as Base64

1. Open **Keychain Access** → **My Certificates**, expand your **Developer ID Application** certificate (so both the certificate and its private key are visible), select both, right-click → **Export 2 items…**, and save as `developer-id.p12` with a strong export password.
2. Convert it to a single-line base64 string:
   ```bash
   base64 -i developer-id.p12 | pbcopy
   ```
3. Note the exact signing identity name by running:
   ```bash
   security find-identity -v -p codesigning
   ```
   Copy the quoted string, e.g. `Developer ID Application: Your Name (TEAMID1234)`.

Hardened Runtime and entitlements are already configured in `src-tauri/tauri.conf.json` and `src-tauri/entitlements.plist`.

### GitHub Secrets (macOS)

Add these in **GitHub → Settings → Secrets and variables → Actions**:

| Secret | Value |
| --- | --- |
| `APPLE_CERTIFICATE` | Base64-encoded contents of `developer-id.p12` |
| `APPLE_CERTIFICATE_PASSWORD` | Password used when exporting `developer-id.p12` |
| `APPLE_SIGNING_IDENTITY` | Exact identity string (e.g. `Developer ID Application: Your Name (TEAMID1234)`) |
| `APPLE_ID` | Apple Account email used for notarization |
| `APPLE_PASSWORD` | App-specific password generated for notarization |
| `APPLE_TEAM_ID` | 10-character Apple Developer Team ID |

---

## Windows (Authenticode Signing)

### Prerequisites

A Windows **Code Signing Certificate** exported as a `.pfx` file (for example from a commercial CA).

> **Note on cloud/hardware-backed signing (e.g., Azure Trusted Signing or EV USB tokens):** Most newly issued commercial OV/EV certificates use cloud HSMs or hardware tokens rather than exportable `.pfx` files. If you use **Azure Trusted Signing** or **DigiCert KeyLocker**, replace the `.pfx` import step in `.github/workflows/release.yml` with the provider's official GitHub Action and set `bundle.windows.signCommand` in a temporary Tauri config file.

### Export a `.pfx` as Base64

In PowerShell:
```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("alderpad-signing.pfx")) | Set-Clipboard
```

Or on Linux/macOS:
```bash
base64 -w 0 alderpad-signing.pfx
```

### GitHub Secrets (Windows)

Add these in **GitHub → Settings → Secrets and variables → Actions**:

| Secret | Value |
| --- | --- |
| `WINDOWS_CERTIFICATE` | Base64-encoded contents of your `.pfx` file |
| `WINDOWS_CERTIFICATE_PASSWORD` | Password protecting the `.pfx` file |

The workflow imports the certificate into the runner's `CurrentUser\My` store, reads its thumbprint, deletes the temporary `.pfx`, and signs with SHA-256 and the DigiCert RFC 3161 timestamp server (`http://timestamp.digicert.com`).

---

## After Activating Signing

Once your first signed `v*` release finishes building and passes verification, you can remove the Gatekeeper / SmartScreen warning notes from `README.md`.
