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
- **Auto-updating filter subscriptions:** 16 public lists (EasyList, EasyPrivacy,
  AdGuard Base/DNS/Mobile/Tracking/Annoyances/URL-Tracking, Peter Lowe's, AdAway,
  Fanboy's Annoyance & Social, EasyList Cookie, KADhosts, URLhaus, NoCoin) are
  subscribed by default. Every enabled list is merged and **deduplicated per rule
  line** (normalized + hashed) before loading; per-list failures never block the
  others.
- **Subscription management:** add custom lists (validated + downloaded before
  saving), enable/disable, rename, refresh a single list, delete custom ones and
  see raw/unique/duplicate rule counters.
- **DNS interception** (optional): a minimal UDP DNS forwarder that returns
  `0.0.0.0` / `::` for blocked hosts.
- **Element hiding:** cosmetic rules are injected as `<style>` into HTML responses.
- **Element picker (desktop):** with MITM active and the Root CA trusted, a
  picker script is injected into pages; click an element to generate a selector
  (`#id` → stable classes → `tag[attr]` → CSS path) and save a
  `example.com##.ad-box` rule that applies immediately.
- **Windows TUN mode:** a WinTun adapter takes over all IPv4 traffic with a
  default route, hijacks DNS to the local resolver, sniffs SNI/Host for domain
  matching, restores routing on exit, cleans stale routes at startup and falls
  back to the system proxy if the tunnel fails.
- **System integration:** one-click system proxy (Windows registry / macOS
  `networksetup`), launch-at-startup (HKCU Run / LaunchAgent), and Root CA
  install helpers.
- **Dashboard UI:** global toggle, live request log (long-polled), block/allow
  counters, interception-mode switch, element picker, filter-list management and
  English/Chinese i18n.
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
| GET  | `/api/status`      | enabled flag, rule count, version, mode, MITM/CA state |
| GET  | `/api/stats`       | blocked / allowed / bytes counters |
| GET  | `/api/logs?after=N`| ring-buffered request log (id > N) |
| POST | `/api/toggle`      | `{ "enabled": bool, "addr": "..."}` |
| GET  | `/api/rules`       | subscriptions + dedup stats + rule total |
| POST | `/api/rules`       | enable/disable a list by `id` (or `name`) |
| GET  | `/api/subscriptions` | all subscriptions with `dedup {raw, unique, duplicates}` |
| POST | `/api/subscriptions` | `{ "title", "url" }` — validated + downloaded before saving |
| PUT  | `/api/subscriptions/:id` | `{ "enabled"?, "title"? }` |
| DELETE | `/api/subscriptions/:id` | remove a custom subscription |
| POST | `/api/subscriptions/:id/refresh` | re-download one subscription |
| GET  | `/api/cosmetic-rules` | custom element-hiding rules |
| POST | `/api/cosmetic-rules` | `{ "domain", "selector" }` |
| DELETE | `/api/cosmetic-rules/:id` | remove a custom rule |
| GET  | `/api/picker`      | element-picker armed state |
| POST | `/api/picker`      | `{ "enabled": bool }` (5 minute window) |
| GET  | `/api/tun`         | TUN support / running / admin state |
| POST | `/api/tun`         | `{ "enabled": bool }` — start/stop TUN mode |
| POST | `/api/update`      | refresh all enabled filter lists |
| GET  | `/api/cert`        | download the Root CA (PEM) |
| POST | `/api/install-ca`  | install the Root CA into the OS trust store |
| GET  | `/api/sysproxy`    | current system-proxy state |
| POST | `/api/sysproxy`    | `{ "enabled": bool }` |
| GET  | `/api/autostart`   | current autostart state |
| POST | `/api/autostart`   | `{ "enabled": bool }` |
| GET  | `/api/element.css?host=<host>` | cosmetic CSS for a host |

### Element picker transport

Pages cannot call `http://127.0.0.1:8081` from an `https://` origin (mixed
content), so the injected picker script posts to a **same-origin** path
`/__adblock/cosmetic`. The proxy answers that path itself instead of forwarding
it upstream, and the script hides the element immediately with an inline
`<style>`.

---

## Windows TUN mode

TUN mode is implemented with `golang.zx2c4.com/wintun` (`backend/tun_windows.go`)
— no custom WFP driver, no kernel signing.

1. `wintun.dll` is loaded from the app directory or `resources/wintun.dll`
   (`bundle.resources` in `src-tauri/tauri.windows.conf.json`; CI downloads the
   official 0.14.1 build into `src-tauri/resources/`).
2. The adapter **AdBlock TUN** gets `10.8.0.1/24`, DNS `10.8.0.2` and a
   `0.0.0.0/0` default route, so all IPv4 traffic enters the tunnel.
3. UDP/53 is hijacked to the local resolver (`127.0.0.1:5353`) for domain
   blocking. TCP flows are sniffed for TLS SNI / HTTP `Host`, matched against the
   same rule engine, dropped when blocked and otherwise relayed upstream.
4. Outbound sockets are bound to the physical adapter address so relayed traffic
   cannot loop back into the tunnel.
5. Routing safety:
   - normal exit removes the TUN default route, re-adds any missing original
     default route and removes the virtual adapter;
   - startup deletes stale `AdBlock TUN` routes/adapters left by a crash;
   - a watchdog restarts the default route if it disappears and falls back to the
     system proxy if the tunnel fails, so the machine never loses connectivity.
6. The Windows executable manifest requests `requireAdministrator`
   (`src-tauri/windows-app-manifest.xml` via `tauri-build`); the UI disables TUN
   mode when the process is not elevated.

Verify on a real machine:

```powershell
route print -4            # 0.0.0.0/0 must point at the AdBlock TUN interface
# ... quit AdBlock (or kill it), then:
route print -4            # original default route restored, adapter gone
```

---

## CI / CD — automated releases

Push a `v*` tag (or run the workflow manually with a version input) to run
`.github/workflows/release.yml`:

1. The tag is synced into `src-tauri/tauri.conf.json`, `package.json` and
   `package-lock.json`, so bundles are named `AdBlock_<version>_...`
   (e.g. `AdBlock_1.0.9_x64-setup.exe`).
2. Four platforms build in parallel:
   - Windows x64 → NSIS `.exe` + WiX `.msi` (the official `wintun.dll` 0.14.1 is
     downloaded into `src-tauri/resources/` and bundled as a Tauri resource)
   - Linux x64 → `.deb` + `.AppImage`
   - macOS arm64 / x86_64 → `.dmg`
   - Android arm64 + x86_64 → signed `.apk` with the Go backend packaged as
     `lib/<abi>/libadblock_backend.so`
3. The Android job verifies that the APK is signed and that
   `libadblock_backend.so` exists for both ABIs, failing the build otherwise.
4. A `smoke-android` job boots an x86_64 emulator (KVM), installs the APK,
   grants VPN consent, and runs
   [android_smoke_test.sh](scripts/android_smoke_test.sh): it asserts the Go
   backend started, DNS/HTTP are reachable, HTTPS CONNECT through the proxy
   works, the subscription dedup stats show `raw > unique > 0` and a blocked
   domain is recorded in the dashboard stats/logs.
   Logs and screenshots are uploaded as the `android-smoke-evidence` artifact.
5. `softprops/action-gh-release@v2` publishes a GitHub Release named after the
   tag and attaches every installer (only when the smoke test passed).

`permissions: contents: write` is required for the release step and is granted
to the default `GITHUB_TOKEN`.

---

## Android 真机测试

Android 端由 Kotlin 侧负责拉起后端并建立 VPN：

- `AdBlockVpnService` 从 `applicationInfo.nativeLibraryDir/libadblock_backend.so`
  启动 Go 后端（`-mitm=false -proxy 127.0.0.1:8080 -dns 127.0.0.1:15353`）。
- 建立默认网络 TUN（`0.0.0.0/0`，虚拟 DNS 服务器 `10.0.0.2`），把 UDP/53
  转发到 `127.0.0.1:15353`（Android 的 mDNS 守护进程占用 5353，故本地端口改为 15353）；本应用自身通过 `addDisallowedApplication` 排除在
  VPN 之外，保证后端出站解析与代理连接可用。
- Android 10+ 上尝试写入全局 HTTP 代理 `127.0.0.1:8080`。
- 遵循系统代理的应用（浏览器/WebView）经 `127.0.0.1:8080` 上网；不遵循代理
  的 TCP 流量目前会被 TUN 丢弃。

1. 安装（arm64 真机）：

   ```bash
   adb install -r app-universal-release.apk
   ```

2. 首次启动会弹出系统 VPN 授权，选择“允许”。授权后服务会启动后端并建立 TUN。

3. 确认后端与 VPN 已启动：

   ```bash
   adb shell ps -A | grep -i adblock
   adb logcat -s AdBlockVpn
   ```

   日志中应出现 `starting backend: ...libadblock_backend.so ...` 和
   `DNS forwarder ready (10.0.0.2:53 -> 127.0.0.1:15353)`。

4. 设置系统代理（二选一）：

   ```bash
   # 方式一：授权应用写入安全设置，应用启动时自动设置代理
   # （APK 已声明 WRITE_SECURE_SETTINGS，这条 grant 即可生效）
   adb shell pm grant com.adblock.app android.permission.WRITE_SECURE_SETTINGS

   # 方式二：手工设置，测试结束用 :0 清除
   adb shell settings put global http_proxy 127.0.0.1:8080
   adb shell settings put global http_proxy :0
   ```

   > Android 10+ 的代理是按网络保存的，部分应用只读取当前 Wi-Fi 网络的代理。
   > 若全局代理不生效，请在 Wi-Fi 高级设置里手动填写代理 `127.0.0.1:8080`。

5. 校验 APK 内确实带有后端：

   ```bash
   unzip -l app-universal-release.apk | grep libadblock_backend.so
   ```

> 说明：Android 10+ 限制执行应用私有目录内的二进制，因此后端必须随
> `jniLibs` 打包、在安装时解压到只读的 `nativeLibraryDir`；Gradle 的
> `jniLibs.useLegacyPackaging = true` 负责这一点。非 HTTP 且不遵循系统
> 代理的流量不会经过代理（当前 Android 端只做 DNS 过滤 + HTTP 代理）。

### 模拟器自动化冒烟测试

CI 的 `Smoke Test (Android emulator)` job 会在 `ubuntu-latest`（KVM）上启动
`android-34 google_apis x86_64` 模拟器并执行：

```bash
adb install -r app-universal-release.apk
adb shell appops set com.adblock.app ACTIVATE_VPN allow
adb shell am start -n com.adblock.app/.MainActivity
adb logcat -d -s AdBlockVpn:*
```

断言内容：`starting backend`、`DNS forwarder ready`、后端进程存在、
`/api/rules` 规则数 > 0、HTTP 与 HTTPS CONNECT 经代理可用、全局代理已写入
`127.0.0.1:8080`、对被拦截域名的 DNS 查询使 `/api/stats` 的 `blocked` 增长并在
`/api/logs` 留下 `[dns]` 记录，另外保存仪表盘（含拦截记录）与 Chrome 打开
`https://example.com` 的截图。失败时日志与截图在
`android-smoke-evidence` artifact 中。

---

## License

MIT — see [LICENSE](LICENSE).

This project is not affiliated with AdGuard or EasyList. Filter lists remain the
property of their respective authors and are downloaded at runtime per their
licenses.
