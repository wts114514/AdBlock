# AdBlock

An open-source, AdGuard-compatible desktop ad & tracker blocker. It runs a local
HTTP/HTTPS forward proxy with full TLS interception (MITM), parses EasyList /
EasyPrivacy / AdGuard filter rules, blocks requests at the network layer, hides
page elements with injected CSS, and can optionally intercept DNS. The desktop
shell is built with **Tauri 2 + React + TailwindCSS**; the proxy and rule engine
are written in **Go** with zero third-party dependencies.

> **Status:** functional preview. The proxy, MITM, rule engine, DNS and the
> React/Tauri UI all build and run. Filter lists download automatically on first
> launch.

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
  install helpers.
- **Dashboard UI:** global toggle, live request log (long-polled), block/allow
  counters, per-list rule counts and filter-list management.
- **System tray** with open/quit actions.

---

## Architecture

```
┌──────────────────────────────────────────────────────┐
│  Tauri 2 shell (Rust)  —  src-tauri/                 │
│  • spawns the Go sidecar, tray, window lifecycle     │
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
                │ HTTP (fetch + SSE-style polling)
                ▼
┌──────────────────────────────────────────────────────┐
│  React + Tailwind UI  —  src/                        │
│  App.tsx dashboard, Rules.tsx, RequestLog.tsx        │
└──────────────────────────────────────────────────────┘
```

The frontend talks to `http://127.0.0.1:8081` for status, logs, stats and rule
management. The Go backend and the Tauri shell communicate only through process
lifetime management; the UI never depends on IPC for data.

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

---

## Building from source

### Prerequisites

| Tool    | Version | Notes |
|---------|---------|-------|
| Go      | 1.22+   | zero external deps; `CGO_ENABLED=0` static binaries |
| Rust    | stable  | via [rustup](https://rustup.rs) |
| Node.js | 20+     | with npm |
| (Linux) | —       | `libwebkit2gtk-4.1-dev` etc. (see Tauri docs) |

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

### 2. Build the desktop app

```bash
npm install                 # or: npm ci
npm run tauri build         # produces bundles in src-tauri/target/release/bundle
```

This compiles the React frontend (Vite), links the Rust shell, and embeds the Go
sidecar. On first build, generate the icon set:

```bash
npx tauri icon src-tauri/icon.png
```

Outputs:

- **Windows:** `bundle/nsis/*.exe` (NSIS installer) and `bundle/msis/*.msi`
- **macOS:** `bundle/dmg/*.dmg`

### 3. Run in development

```bash
npm run tauri dev
```

The Go sidecar is launched automatically by the Tauri shell with a `-datadir`
pointing at the app config directory; on exit the sidecar is killed.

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
| POST | `/api/install-ca`  | install the Root CA into the OS trust store |
| GET  | `/api/sysproxy`    | current system-proxy state |
| POST | `/api/sysproxy`    | `{ "enabled": bool }` |
| GET  | `/api/autostart`   | current autostart state |
| POST | `/api/autostart`   | `{ "enabled": bool }` |
| GET  | `/api/element.css?host=<host>` | cosmetic CSS for a host |

---

## CI / CD — automated releases

Pushing to `main` (or running the workflow manually) triggers
`.github/workflows/release.yml`, which:

1. Cross-compiles the Go sidecar for Windows x64, macOS arm64 and macOS x86_64,
   placing each binary at `src-tauri/binaries/adblock-backend-<triple>`.
2. Generates the icon set, builds the React frontend, and runs `tauri build`
   (cross-targeting macOS x86_64 from the arm64 runner).
3. Uploads `.msi` / `.exe` (NSIS) / `.dmg` artifacts.
4. Creates a GitHub Release (auto-generated tag `v1.0.0.<run>`) via
   `softprops/action-gh-release@v2` and attaches every bundle.

`permissions: contents: write` is required for the release step and is granted
to the default `GITHUB_TOKEN`.

> **macOS builds are opt-in.** GitHub does not provision macOS runners for every
> account by default, and an unavailable runner configuration fails at
> *Set up job* (`'macos-14-arm64-us-default' is not supported`). To keep the
> Windows release green, the `build-macos` job is skipped unless you add a
> repository variable. Go to **Settings → Secrets and variables → Actions →
> Variables** and create `ENABLE_MACOS` with the value `true`. Once macOS
> runners are enabled for the account, the workflow will also build and attach
> the `.dmg` (arm64 + x86_64).

---

## License

MIT — see [LICENSE](LICENSE).

This project is not affiliated with AdGuard or EasyList. Filter lists remain the
property of their respective authors and are downloaded at runtime per their
licenses.
