# AdBlock

An open-source, AdGuard-compatible ad & tracker blocker for **Windows, macOS,
Linux and Android**. On desktop it runs a local HTTP/HTTPS forward proxy with
full TLS interception (MITM), parses EasyList / EasyPrivacy / AdGuard filter
rules, blocks requests at the network layer, hides page elements with injected
CSS, and can optionally intercept DNS. On Android it uses a `VpnService` tunnel
that routes DNS through the same Go resolver. The shell is built with
**Tauri 2 + React + TailwindCSS**; the proxy and rule engine are written in
**Go** with zero third-party dependencies.

The UI is fully bilingual (English / 简体中文), follows the operating system
language by default, and can be switched manually from the settings page.

> **Status:** functional preview. The proxy, MITM, rule engine, DNS, VPN bridge
> and the React/Tauri UI all build and run. Filter lists download automatically
> on first launch.

---

## Features

- **Local HTTP/HTTPS proxy** on `:8080` (configurable) that takes over system traffic.
- **HTTPS deep-packet inspection (MITM):** a locally-generated Root CA signs
  per-host leaf certificates on the fly, so encrypted traffic can be inspected
  and filtered just like plain HTTP.
- **Rule engine:** a reversed-label **suffix trie** for domain rules plus a
  **regex** matcher for ABP/uBO patterns. Supports `||domain^`, `||domain/path`,
  `/regex/` (with `$options`), `@@` exceptions and `##` cosmetic filters.
- **Auto-updating filter subscriptions:** EasyList, EasyPrivacy, AdGuard Base,
  AdGuard DNS Filter, Peter Lowe's list and AdAway (hosts) are subscribed by
  default and refreshed from disk / network.
- **DNS interception** (optional): a minimal UDP DNS forwarder that returns
  `0.0.0.0` for blocked hosts.
- **Element hiding:** cosmetic rules are injected as `<style>` into HTML responses.
- **System integration:** one-click system proxy (Windows registry / macOS
  `networksetup`), launch-at-startup (HKCU Run / LaunchAgent), and Root CA
  install helpers on desktop.
- **Android VPN bridge:** a Kotlin `VpnService` captures DNS traffic and forwards
  it to the Go resolver on `127.0.0.1:5353`, giving domain-level blocking without
  requiring root. Only the virtual resolver IP is routed through the tunnel, so
  apps keep their normal connectivity.
- **Bilingual UI (i18n):** English and Simplified Chinese, detected from the OS
  locale via a Tauri command, with a manual switch in Settings.
- **Dashboard UI:** global toggle, live request log (long-polled), block/allow
  counters, per-list rule counts, filter-list management, certificate onboarding
  and settings.
- **System tray** with open/quit actions.

---

## Architecture

```
┌──────────────────────────────────────────────────────┐
│  Tauri 2 shell (Rust)  —  src-tauri/                 │
│  • spawns the Go sidecar, tray, window lifecycle     │
│  • system_locale command for i18n                    │
│  • adblock-vpn plugin (Android Kotlin VpnService)    │
└───────────────┬──────────────────────────────────────┘
                │ sidecar (externalBin)
                ▼
┌──────────────────────────────────────────────────────┐
│  Go backend  —  backend/                             │
│  :8080  HTTP/HTTPS proxy + MITM  (mitm.go)           │
│  :8081  REST API                  (api.go)           │
│  rule engine (trie + regex)       (engine.go)        │
│  optional DNS server             (dns.go)            │
│  stats + ring-buffer log          (stats.go)         │
│  system proxy / autostart / CA   (sysproxy_*.go)     │
└───────────────┬──────────────────────────────────────┘
                │ HTTP (fetch + polling)
                ▼
┌──────────────────────────────────────────────────────┐
│  React + Tailwind UI  —  src/                        │
│  i18n (en-US / zh-CN), dashboard, rules, certificate │
│  and settings pages                                  │
└──────────────────────────────────────────────────────┘
```

The frontend talks to `http://127.0.0.1:8081` for status, logs, stats and rule
management. The Go backend and the Tauri shell communicate only through process
lifetime management; the UI never depends on IPC for data. Tauri IPC is used
only for the OS locale and, on Android, the VPN bridge.

---

## ⚠️ Security warning — the MITM Root CA

This tool performs **TLS interception**. To decrypt HTTPS it must present a
certificate that the browser trusts. On first run it generates a self-signed
Root CA (`ca.crt` / `ca.key`) in its data directory and signs per-host leaf
certificates with it.

**Read this before installing the CA:**

- Only install the Root CA on **machines you fully control**. A CA that can sign
  certificates for any domain is extremely powerful: anyone with the CA **private
  key** can impersonate any HTTPS site your browser visits.
- Keep `ca.key` secret. It is written to your data directory with `0600`
  permissions. Never share it, never commit it, never put it on a shared drive.
- The proxy only intercepts traffic routed through it (the local proxy / DNS).
  Traffic that bypasses the proxy is not affected.
- To stop intercepting, toggle the proxy off in the UI and/or remove the CA from
  your trust store (instructions below). The CA key remains on disk until you
  delete the data directory.

### Installing the Root CA (so HTTPS sites load without warnings)

The CA certificate can be downloaded from the running backend at
`http://127.0.0.1:8081/api/cert`, or found at
`<data-dir>/ca.crt` (default: `%APPDATA%\AdBlock\ca.crt` on Windows,
`~/Library/Application Support/AdBlock/ca.crt` on macOS).

- **Windows:** double-click `ca.crt` → *Install Certificate* → *Local Machine* →
  *Place all certificates in the following store* → **Trusted Root Certification
  Authorities**. (Or run `certutil -addstore -f Root ca.crt` from an elevated
  prompt.) The UI's *Install CA* button automates this.
- **macOS:** open *Keychain Access* → drag `ca.crt` into **System** → double-click
  it → *Trust* → set *When using this certificate* to **Always Trust**. (Or run
  `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain ca.crt`.)
- Restart your browser after installing.

### Uninstalling the Root CA

- **Windows:** `certmgr.msc` → *Trusted Root Certification Authorities* → delete
  the `AdBlock Local MITM CA` certificate. (CLI:
  `certutil -delstore Root "AdBlock Local MITM CA"`.)
- **macOS:** *Keychain Access* → **System** → delete `AdBlock Local MITM CA` and
  remove its trust setting.
- Then delete the data directory (`ca.crt` / `ca.key`) so a fresh CA is generated
  next launch if you ever re-enable.

### Android trust model (important)

Android 7.0+ ignores user-installed CAs for app traffic by default. That means
the CA can be installed, but most apps will still reject the MITM certificate.
AdBlock therefore treats Android as follows:

- The `VpnService` tunnel routes **only DNS** (`10.8.0.1/32`). All DNS queries
  are forwarded to the Go resolver, which returns `0.0.0.0` for blocked domains.
  This delivers domain-level blocking without root and without breaking apps.
- When the platform supports it (Android 10+), the VPN advertises the Go proxy
  (`127.0.0.1:8080`) as its HTTP proxy. Apps that honour the VPN proxy get full
  URL matching for plain HTTP and host matching for HTTPS; the proxy runs with
  `-mitm=false` on Android, so HTTPS is tunneled instead of being re-signed.
- HTTPS deep inspection requires the CA to be a **system** CA. On a rooted device
  this can be done with a Magisk module or by copying the certificate (with its
  Android hash name) into `/system/etc/security/cacerts`. Without root, the app
  explicitly falls back to domain-level blocking and says so in the certificate
  page.
- The UI never claims that installing the CA is enough on Android; the warning
  is shown in both English and Chinese.

---

## Internationalization

UI strings live in `src/i18n/locales/en-US.json` and `zh-CN.json`. The bootstrap
sequence (`src/i18n/index.ts`) resolves the language in this order:

1. a manual choice stored in `localStorage` (`adblock.locale`);
2. the OS locale returned by the Tauri `system_locale` command (backed by
   `sys-locale`);
3. the browser language via `i18next-browser-languagedetector`.

Settings → Language exposes *System default*, *English* and *简体中文*. Adding a
language means dropping a new JSON file into `src/i18n/locales`, registering it
in `resources`, and adding it to `SUPPORTED_LOCALES`. Backend failures return
stable codes (`ca_install_failed`, `sysproxy_failed`, `autostart_failed`, …) so
the UI can translate them instead of displaying Go error strings.

---

## Building from source

### Prerequisites

| Tool    | Version | Notes |
|---------|---------|-------|
| Go      | 1.22+   | zero external deps; `CGO_ENABLED=0` static binaries |
| Rust    | stable  | via [rustup](https://rustup.rs) |
| Node.js | 20+     | with npm |
| (Linux) | —       | `libwebkit2gtk-4.1-dev` etc. (see Tauri docs) |
| (Android) | API 24+ | Android SDK, NDK 27, JDK 17 |

Tauri 2 also requires platform toolchains: MSVC build tools + WebView2 on Windows
(preinstalled on Windows 11), and Xcode Command Line Tools on macOS.

### 1. Build the Go backend

```bash
cd backend
go build -o adblock-backend .       # local binary
# cross-compile examples:
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -o adblock-backend.exe .
GOOS=darwin  GOARCH=arm64 CGO_ENABLED=0 go build -o adblock-backend-darwin-arm64 .
```

Run it standalone to test the proxy + API without the desktop shell:

```bash
./adblock-backend -proxy :8080 -api :8081 -datadir ./data
curl -x http://127.0.0.1:8080 http://example.com/        # through the proxy
curl http://127.0.0.1:8081/api/logs                       # live request log
curl http://127.0.0.1:8081/api/stats                      # counters
```

Run the tests:

```bash
cd backend && go test -v ./...
```

### 2. Build the sidecars

Tauri requires the Go binary to carry the Rust target-triple suffix. The helper
script derives the host triple and, for Android, emits every supported ABI:

```bash
node scripts/build-sidecars.mjs           # host desktop binary
node scripts/build-sidecars.mjs --android # arm64-v8a, armeabi-v7a, x86, x86_64
```

Android outputs are written to `src-tauri/binaries/adblock-backend-<triple>`
and, after `tauri android init`, copied into
`src-tauri/gen/android/app/src/main/jniLibs/<abi>/libadblock-backend.so`.
`armeabi-v7a`, `x86` and `x86_64` need `ANDROID_NDK_HOME` (Go requires cgo for
those architectures); `arm64-v8a` is built with `CGO_ENABLED=0`.

Tauri's shell plugin cannot spawn processes on Android, so the Kotlin plugin
starts the bundled binary from `nativeLibraryDir` (the manifest enables
`extractNativeLibs`), passing the loopback ports and `-mitm=false`.

### 3. Build the desktop app

```bash
npm install                 # or: npm ci
npm run build:sidecars
npm run tauri build         # bundles in src-tauri/target/release/bundle
```

On first build, generate the icon set:

```bash
npx tauri icon src-tauri/icon.png
```

Outputs:

- **Windows:** `bundle/nsis/*.exe` (NSIS installer) and `bundle/msi/*.msi`
- **macOS:** `bundle/dmg/*.dmg`
- **Linux:** `bundle/deb/*.deb` and `bundle/appimage/*.AppImage`

### 4. Build the Android APK

```bash
npm run android:init                        # creates src-tauri/gen/android
npm run build:sidecars:android              # needs Android SDK/NDK
npm run android:build                       # tauri android build --apk
```

`npm run android:dev` runs the app on a connected device or emulator. The
generated project's `keystore.properties` is read for release signing; CI writes
one automatically (see below).

### 5. Run in development

```bash
npm run tauri dev
```

The Go sidecar is launched automatically by the Tauri shell with a `-datadir`
pointing at the app config directory; on exit the sidecar is killed. On Android
the shell also passes `-proxy 127.0.0.1:8080 -api 127.0.0.1:8081
-dns 127.0.0.1:5353` so the VPN bridge has a loopback resolver to forward to.

---

## REST API (`backend/api.go`)

| Method | Path | Description |
|--------|------|-------------|
| GET  | `/api/status`      | enabled flag, rule count, version |
| GET  | `/api/stats`       | blocked / allowed / bytes counters |
| GET  | `/api/logs?after=N`| ring-buffered request log (id > N) |
| POST | `/api/toggle`      | `{ "enabled": bool, "addr": "..."}` |
| GET  | `/api/rules`       | subscribed filter lists + counts |
| POST | `/api/rules`       | enable/disable a list by name |
| POST | `/api/update`      | refresh all enabled filter lists |
| GET  | `/api/cert`        | download the Root CA (PEM) |
| GET  | `/api/ca`          | CA subject, SHA-256 fingerprint, expiry, path |
| POST | `/api/install-ca`  | install the Root CA into the OS trust store |
| GET  | `/api/sysproxy`    | current system-proxy state |
| POST | `/api/sysproxy`    | `{ "enabled": bool }` |
| GET  | `/api/autostart`   | current autostart state |
| POST | `/api/autostart`   | `{ "enabled": bool }` |
| GET  | `/api/element.css?host=<host>` | cosmetic CSS for a host |

---

## CI / CD — automated releases

Pushing to `main` (or running the workflow manually) triggers
`.github/workflows/release.yml`, which builds a `matrix` of four targets:

| Job | Runner | Output |
|-----|--------|--------|
| Windows | `windows-latest` | `.msi` + NSIS `.exe` |
| macOS | `macos-latest` | `.dmg` |
| Linux | `ubuntu-latest` | `.deb` + `.AppImage` |
| Android | `ubuntu-latest` (SDK/NDK) | universal `.apk` |

Every leg:

1. Builds the Go sidecar with `scripts/build-sidecars.mjs` (host triple on
   desktop, all Android ABIs on the Android leg).
2. Generates the icon set and builds the React frontend.
3. Runs `tauri build` or `tauri android build --apk`.
4. Uploads its installers as a workflow artifact.

The `release` job waits for the matrix, downloads every artifact, computes the
tag `v1.0.0.<run_number>`, and publishes them with
`softprops/action-gh-release@v2`. It runs with `always()` so a single failing
platform does not block releases for the others; if no artifact was produced it
fails loudly.

Android signing uses a keystore generated on the runner
(`keystore.properties` + `$RUNNER_TEMP/adblock.keystore`). Replace this with a
long-lived keystore stored in Actions secrets before publishing to Google Play.

`permissions: contents: write` is required for the release step and is granted
to the default `GITHUB_TOKEN`.

---

## License

MIT — see [LICENSE](LICENSE).

This project is not affiliated with AdGuard or EasyList. Filter lists remain the
property of their respective authors and are downloaded at runtime per their
licenses.
