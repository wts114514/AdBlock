#!/usr/bin/env bash
# Android smoke test executed by scripts/... in CI on an x86_64 emulator.
#
# Verifies, on a real Android runtime:
#   1. the APK installs and the VPN consent is granted
#   2. AdBlockVpnService starts the Go backend from nativeLibraryDir
#   3. the DNS forwarder and HTTP proxy are reachable
#   4. HTTPS tunnelling through the proxy works (what a browser uses)
#   5. DNS filtering records blocks (dashboard stats/logs)
#
# Usage: android_smoke_test.sh <apk>
set -euo pipefail

APK="${1:?usage: android_smoke_test.sh <apk>}"
PKG="com.adblock.app"
OUT="${SMOKE_OUT:-/tmp/android-smoke}"
API="http://127.0.0.1:18081"
PROXY_PORT=18080

mkdir -p "$OUT"
fail() {
  echo "SMOKE FAIL: $*" >&2
  echo "--- logcat (tail) ---" >&2
  tail -40 "$OUT/logcat.txt" 2>/dev/null || true
  exit 1
}
stats() {
  curl -s "$API/api/stats" | python3 -c 'import sys,json;print(json.load(sys.stdin).get("'"$1"'",0))'
}

echo "== installing $APK"
adb install -r "$APK"

# Keep DNS deterministic: opportunistic DoT would try TCP/853 through the TUN,
# which only forwards UDP/53.
adb shell settings put global private_dns_mode off || true

echo "== granting VPN consent appop"
adb shell appops set "$PKG" ACTIVATE_VPN allow
adb shell pm grant "$PKG" android.permission.WRITE_SECURE_SETTINGS || \
  echo "warning: WRITE_SECURE_SETTINGS not granted (global proxy is optional)"
adb shell input keyevent 82 >/dev/null 2>&1 || true

echo "== emulator network baseline"
adb shell ping -c 2 -W 3 8.8.8.8 > "$OUT/ping-ip.txt" 2>&1 || true
cat "$OUT/ping-ip.txt"
adb shell ping -c 2 -W 3 example.com > "$OUT/ping-host.txt" 2>&1 || true
cat "$OUT/ping-host.txt"

adb logcat -c || true
adb shell am force-stop "$PKG" || true
adb shell am start -n "$PKG/.MainActivity"
sleep 25

echo "== collecting AdBlockVpn logcat"
adb logcat -d -s "AdBlockVpn:*" > "$OUT/logcat.txt" || true
sed -n '1,120p' "$OUT/logcat.txt"
grep -q "starting backend" "$OUT/logcat.txt" || fail "Go backend did not start"
grep -q "DNS forwarder ready" "$OUT/logcat.txt" || fail "DNS forwarder did not start"

echo "== backend process"
adb shell ps -A | tee "$OUT/ps.txt"
grep -qi "adblock" "$OUT/ps.txt" || fail "backend process not found in ps"

echo "== vpn diagnostics"
adb shell ip route | tee "$OUT/ip-route.txt" || true
adb shell dumpsys connectivity | grep -iE "VPN|Dns" | head -30 | tee "$OUT/connectivity.txt" || true
adb shell getprop | grep -i "net.dns" | tee "$OUT/dns-props.txt" || true

echo "== waiting for local API"
adb forward tcp:18081 tcp:8081
adb forward tcp:18080 tcp:8080
for _ in $(seq 1 60); do
  if curl -sf "$API/api/status" > "$OUT/status.json" 2>/dev/null; then
    break
  fi
  sleep 2
done
curl -sf "$API/api/status" > "$OUT/status.json" || fail "API not reachable via adb forward"
cat "$OUT/status.json"

echo "== waiting for filter rules to load"
TOTAL=0
for _ in $(seq 1 150); do
  TOTAL=$(curl -s "$API/api/rules" | python3 -c 'import sys,json;print(json.load(sys.stdin).get("total",0))' 2>/dev/null || echo 0)
  [ "$TOTAL" -gt 0 ] && break
  sleep 3
done
echo "rules=$TOTAL"
[ "$TOTAL" -gt 0 ] || fail "filter rules never loaded (engine update failed)"

echo "== subscription dedup stats"
curl -s "$API/api/subscriptions" > "$OUT/subscriptions.json"
python3 - "$OUT/subscriptions.json" <<'PY'
import json, sys
data = json.load(open(sys.argv[1]))
subs = data.get("subscriptions", [])
dedup = data.get("dedup", {})
print(f"subscriptions={len(subs)} raw={dedup.get('raw')} unique={dedup.get('unique')} dup={dedup.get('duplicates')}")
assert len(subs) >= 16, f"expected >=16 subscriptions, got {len(subs)}"
assert dedup.get("unique", 0) > 0, "no rules merged"
assert dedup.get("raw", 0) >= dedup.get("unique", 0), "dedup stats inconsistent"
assert dedup.get("duplicates", 0) > 0, "expected duplicate rules across the bundled lists"
PY

echo "== HTTP through the proxy (allowed host)"
printf 'GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n' \
  | nc -w 15 127.0.0.1 "$PROXY_PORT" > "$OUT/proxy-http.txt" 2>/dev/null || true
head -3 "$OUT/proxy-http.txt"
grep -q "HTTP/1\.[01] " "$OUT/proxy-http.txt" || fail "HTTP proxy did not answer"
if grep -q " 204" "$OUT/proxy-http.txt"; then
  fail "example.com was blocked unexpectedly (false positive)"
fi

echo "== HTTPS CONNECT through the proxy (browser path)"
printf 'CONNECT example.com:443 HTTP/1.1\r\nHost: example.com:443\r\n\r\n' \
  | nc -w 15 127.0.0.1 "$PROXY_PORT" > "$OUT/proxy-connect.txt" 2>/dev/null || true
head -3 "$OUT/proxy-connect.txt"
grep -q " 200" "$OUT/proxy-connect.txt" || fail "HTTPS CONNECT through proxy failed"

echo "== blocked host through the proxy"
BLOCKED_DOMAIN=""
for domain in doubleclick.net googleadservices.com adservice.google.com; do
  first=$(printf 'GET http://%s/ HTTP/1.1\r\nHost: %s\r\nConnection: close\r\n\r\n' "$domain" "$domain" \
    | nc -w 15 127.0.0.1 "$PROXY_PORT" 2>/dev/null | head -1 || true)
  echo "$domain -> $first"
  case "$first" in
    *" 403"*|*" 204"*) BLOCKED_DOMAIN="$domain"; break ;;
  esac
done
[ -n "$BLOCKED_DOMAIN" ] || fail "no test domain was blocked by the filter rules"
BLOCKED_BEFORE=$(stats blocked)

echo "== DNS block through the VPN ($BLOCKED_DOMAIN)"
DNS_TEST_HOST="adtest-$(date +%s).$BLOCKED_DOMAIN"
echo "querying $DNS_TEST_HOST"
adb shell ping -c 1 -W 3 "$DNS_TEST_HOST" > "$OUT/ping.txt" 2>&1 || true
cat "$OUT/ping.txt"
sleep 5
adb logcat -d -s "AdBlockVpn:*" > "$OUT/logcat-dns.txt" || true
tail -20 "$OUT/logcat-dns.txt"
BLOCKED_AFTER=$(stats blocked)
echo "blocked before=$BLOCKED_BEFORE after=$BLOCKED_AFTER"
[ "$BLOCKED_AFTER" -gt "$BLOCKED_BEFORE" ] || fail "DNS query for $BLOCKED_DOMAIN was not recorded as blocked"

curl -s "$API/api/stats" > "$OUT/stats.json"
curl -s "$API/api/logs" > "$OUT/logs.json"
cat "$OUT/stats.json"
python3 - "$OUT/logs.json" <<'PY'
import json, sys
logs = json.load(open(sys.argv[1]))
blocked = [e for e in logs.get("entries", []) if e.get("blocked")]
print(f"blocked log entries: {len(blocked)}")
for e in blocked[-5:]:
    print(f"  [{e.get('scheme')}] {e.get('host')} rule={e.get('rule')}")
assert blocked, "no blocked entries in /api/logs"
PY

echo "== system proxy"
adb shell settings get global http_proxy | tee "$OUT/http_proxy.txt"
grep -q "127.0.0.1:8080" "$OUT/http_proxy.txt" || fail "global HTTP proxy was not applied"

echo "== screenshots"
# Do not force-stop the app here: that also kills the Go sidecar and resets
# its in-memory counters, so the dashboard would render 0 blocked requests.
adb shell am start -n "$PKG/.MainActivity" >/dev/null 2>&1 || true
# Generate one more blocked request so the dashboard shows a live record.
printf 'GET http://doubleclick.net/ HTTP/1.1\r\nHost: doubleclick.net\r\nConnection: close\r\n\r\n' \
  | nc -w 5 127.0.0.1 "$PROXY_PORT" > /dev/null 2>&1 || true
sleep 8
adb exec-out screencap -p > "$OUT/dashboard.png" || true

tap_text() {
  local label="$1"
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || return 1
  adb shell cat /sdcard/ui.xml > "$OUT/ui.xml" 2>/dev/null || return 1
  local xy
  xy=$(python3 - "$OUT/ui.xml" "$label" <<'PY'
import re
import sys

xml = open(sys.argv[1], encoding="utf-8", errors="ignore").read()
label = sys.argv[2]
for m in re.finditer(
    r'text="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', xml
):
    if m.group(1).strip() == label:
        x = (int(m.group(2)) + int(m.group(4))) // 2
        y = (int(m.group(3)) + int(m.group(5))) // 2
        print(f"{x} {y}")
        break
PY
)
  [ -n "$xy" ] || return 1
  # shellcheck disable=SC2086
  adb shell input tap $xy
}

echo "== browser (Chrome) through the VPN"
adb shell am start -a android.intent.action.VIEW -d "https://example.com" >/dev/null 2>&1 || true
sleep 10
# First-run screens of Chrome block the page; dismiss them when present.
tap_text "Use without an account" || true
sleep 6
tap_text "No thanks" || true
sleep 4
adb shell am start -a android.intent.action.VIEW -d "https://example.com" >/dev/null 2>&1 || true
sleep 12
adb exec-out screencap -p > "$OUT/browser.png" || true
adb shell dumpsys window | grep -i "mCurrentFocus" | tee "$OUT/focus.txt" || true

echo "== SMOKE PASS"
