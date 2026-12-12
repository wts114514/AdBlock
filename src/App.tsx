import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type ActionResponse, type LogEntry, type Stats } from "./lib/api";
import RequestLog from "./components/RequestLog";
import Rules from "./components/Rules";
import CertificatePage from "./pages/CertificatePage";
import SettingsPage from "./pages/SettingsPage";
import { isAndroid } from "./lib/platform";
import {
  getVpnStatus,
  startVpn,
  stopVpn,
  vpnSupported,
  type VpnStatus,
} from "./lib/vpn";

type Tab = "dashboard" | "rules" | "certificate" | "settings";

interface Bucket {
  blocked: number;
  allowed: number;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function Sparkline({ buckets }: { buckets: Bucket[] }) {
  const w = 520;
  const h = 120;
  const max = Math.max(1, ...buckets.map((b) => b.blocked + b.allowed));
  const step = buckets.length > 1 ? w / (buckets.length - 1) : w;
  const pathFor = (key: "blocked" | "allowed") =>
    buckets
      .map((b, i) => {
        const x = i * step;
        const y = h - (b[key] / max) * (h - 10) - 5;
        return `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-28">
      <path d={pathFor("allowed")} fill="none" stroke="#3f3f46" strokeWidth="2" />
      <path d={pathFor("blocked")} fill="none" stroke="#22c55e" strokeWidth="2" />
    </svg>
  );
}

function StatCard({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: string;
}) {
  return (
    <div className="rounded-xl border border-white/5 bg-ink-900/60 p-4 backdrop-blur">
      <div className="text-xs uppercase tracking-wider text-zinc-500">{label}</div>
      <div className={`mt-1 text-3xl font-semibold ${tone ?? "text-zinc-100"}`}>{value}</div>
      {sub ? <div className="mt-0.5 text-xs text-zinc-500">{sub}</div> : null}
    </div>
  );
}

export default function App() {
  const { t } = useTranslation();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [stats, setStats] = useState<Stats>({ blocked: 0, allowed: 0, bytes: 0, rules: 0 });
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [tab, setTab] = useState<Tab>("dashboard");
  const [connected, setConnected] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [history, setHistory] = useState<Bucket[]>([]);
  const [version, setVersion] = useState("1.0.0");
  const [vpn, setVpn] = useState<VpnStatus | null>(null);
  const lastID = useRef(0);
  const prevStats = useRef({ blocked: 0, allowed: 0 });

  // status polling
  useEffect(() => {
    let active = true;
    const tick = async () => {
      const s = await api.status();
      if (!active) return;
      if (s) {
        setConnected(true);
        setEnabled(s.enabled);
        setVersion(s.version);
      } else {
        setConnected(false);
      }
    };
    tick();
    const id = window.setInterval(tick, 3000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  // stats polling + history buckets
  useEffect(() => {
    let active = true;
    const tick = async () => {
      const s = await api.stats();
      if (!active || !s) return;
      setStats(s);
      const dBlocked = Math.max(0, s.blocked - prevStats.current.blocked);
      const dAllowed = Math.max(0, s.allowed - prevStats.current.allowed);
      prevStats.current = { blocked: s.blocked, allowed: s.allowed };
      setHistory((h) => {
        const next = [...h, { blocked: dBlocked, allowed: dAllowed }];
        return next.slice(-30);
      });
    };
    tick();
    const id = window.setInterval(tick, 2000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  // log polling
  useEffect(() => {
    let active = true;
    const tick = async () => {
      const res = await api.logs(lastID.current);
      if (!active || !res) return;
      if (res.entries.length) {
        lastID.current = res.last_id;
        setLogs((prev) => {
          const merged = [...prev, ...res.entries];
          return merged.slice(-400);
        });
      }
    };
    tick();
    const id = window.setInterval(tick, 1500);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  // Android VPN status polling
  useEffect(() => {
    if (!isAndroid) return;
    let active = true;
    const tick = async () => {
      const res = await getVpnStatus();
      if (active && res) setVpn(res);
    };
    tick();
    const id = window.setInterval(tick, 3000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  const toggle = async () => {
    const next = !enabled;
    const res = await api.toggle(next);
    if (res) setEnabled(res.enabled);
  };

  const runAction = async (
    action: Promise<ActionResponse | null>,
    fallbackCode: string
  ) => {
    const res = await action;
    if (!res) {
      setNotice(t("app.connecting"));
      return;
    }
    if (!res.ok) {
      setNotice(t(`errors.${res.code ?? fallbackCode}`, { error: res.error ?? "" }));
    }
  };

  const handleVpn = async () => {
    const running = vpn?.status === "running";
    const res = running ? await stopVpn() : await startVpn();
    if (!res) {
      setNotice(t("errors.vpn_unavailable"));
      return;
    }
    setVpn(res);
    if (!running && res.status === "permission_required") {
      setNotice(t("dashboard.vpnPermission"));
    }
  };

  const total = stats.blocked + stats.allowed;
  const rate = total > 0 ? Math.round((stats.blocked / total) * 100) : 0;

  const tabs: [Tab, string][] = [
    ["dashboard", t("nav.dashboard")],
    ["rules", t("nav.rules")],
    ["certificate", t("nav.certificate")],
    ["settings", t("nav.settings")],
  ];

  return (
    <div className="min-h-screen text-zinc-100">
      <header className="sticky top-0 z-10 border-b border-white/5 bg-ink-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-accent to-emerald-700 font-black text-ink-950">
              A
            </div>
            <div>
              <div className="text-sm font-semibold leading-tight">{t("app.name")}</div>
              <div className="text-[11px] text-zinc-500">{t("app.tagline")}</div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span
              className={`flex items-center gap-1.5 text-xs ${connected ? "text-accent" : "text-zinc-500"}`}
            >
              <span className={`h-2 w-2 rounded-full ${connected ? "bg-accent pulse-dot" : "bg-zinc-600"}`} />
              {connected ? t("app.online") : t("app.connecting")}
            </span>
            <button
              onClick={toggle}
              disabled={enabled === null}
              className={`relative h-7 w-14 rounded-full transition-colors disabled:opacity-50 ${
                enabled ? "bg-accent" : "bg-zinc-700"
              }`}
              aria-label={t("nav.toggleProtection")}
              aria-pressed={enabled === true}
            >
              <span
                className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${
                  enabled ? "left-8" : "left-1"
                }`}
              />
            </button>
          </div>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-6">
          {tabs.map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors ${
                tab === key
                  ? "border-accent text-zinc-100"
                  : "border-transparent text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-6">
        {notice ? (
          <div className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
            <span>{notice}</span>
            <button className="underline" onClick={() => setNotice(null)}>
              {t("common.dismiss")}
            </button>
          </div>
        ) : null}

        {tab === "dashboard" ? (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <StatCard
                label={t("dashboard.blocked")}
                value={stats.blocked.toLocaleString()}
                tone="text-accent"
              />
              <StatCard label={t("dashboard.allowed")} value={stats.allowed.toLocaleString()} />
              <StatCard
                label={t("dashboard.blockRate")}
                value={`${rate}%`}
                sub={t("dashboard.blockRateSub")}
              />
              <StatCard
                label={t("dashboard.dataSaved")}
                value={formatBytes(stats.bytes)}
                sub={t("dashboard.rules", { count: stats.rules.toLocaleString() })}
              />
            </div>

            <div className="rounded-xl border border-white/5 bg-ink-900/60 p-4">
              <div className="mb-2 flex items-center justify-between">
                <div className="text-sm font-medium text-zinc-300">{t("dashboard.activity")}</div>
                <div className="flex items-center gap-4 text-xs text-zinc-500">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-accent" /> {t("dashboard.legendBlocked")}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-zinc-600" /> {t("dashboard.legendAllowed")}
                  </span>
                </div>
              </div>
              <Sparkline buckets={history} />
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="rounded-xl border border-white/5 bg-ink-900/60 p-4 lg:col-span-2">
                <RequestLog logs={logs} />
              </div>
              <div className="space-y-4">
                {isAndroid ? (
                  <div className="rounded-xl border border-white/5 bg-ink-900/60 p-4">
                    <div className="flex items-center justify-between">
                      <div className="text-sm font-medium text-zinc-200">
                        {t("dashboard.androidVpn")}
                      </div>
                      <span
                        className={`flex items-center gap-1.5 text-xs ${
                          vpn?.status === "running" ? "text-accent" : "text-zinc-500"
                        }`}
                      >
                        <span
                          className={`h-2 w-2 rounded-full ${
                            vpn?.status === "running" ? "bg-accent" : "bg-zinc-600"
                          }`}
                        />
                        {vpn?.status === "running"
                          ? t("dashboard.vpnRunning")
                          : vpnSupported
                            ? t("dashboard.vpnStopped")
                            : t("dashboard.vpnUnavailable")}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-zinc-500">{t("dashboard.androidVpnDesc")}</p>
                    <button
                      onClick={handleVpn}
                      disabled={!vpnSupported}
                      className="mt-3 w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-ink-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {vpn?.status === "running"
                        ? t("dashboard.vpnStop")
                        : t("dashboard.vpnStart")}
                    </button>
                  </div>
                ) : (
                  <div className="rounded-xl border border-white/5 bg-ink-900/60 p-4">
                    <div className="text-sm font-medium text-zinc-200">{t("dashboard.system")}</div>
                    <p className="mt-1 text-xs text-zinc-500">{t("dashboard.systemDesc")}</p>
                    <div className="mt-3 space-y-2">
                      <button
                        onClick={() => runAction(api.setSysProxy(true), "sysproxy_failed")}
                        className="w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-ink-950 hover:bg-emerald-400"
                      >
                        {t("dashboard.enableProxy")}
                      </button>
                      <button
                        onClick={() => runAction(api.setSysProxy(false), "sysproxy_failed")}
                        className="w-full rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-300 hover:bg-white/5"
                      >
                        {t("dashboard.disableProxy")}
                      </button>
                      <button
                        onClick={() => runAction(api.setAutoStart(true), "autostart_failed")}
                        className="w-full rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-300 hover:bg-white/5"
                      >
                        {t("dashboard.startLogin")}
                      </button>
                    </div>
                  </div>
                )}

                <div className="rounded-xl border border-red-500/20 bg-red-500/5 p-4">
                  <div className="text-sm font-medium text-red-300">{t("dashboard.mitm")}</div>
                  <p className="mt-1 text-xs text-zinc-400">{t("dashboard.mitmDesc")}</p>
                  <button
                    onClick={() => setTab("certificate")}
                    className="mt-3 w-full rounded-lg border border-red-500/40 px-3 py-2 text-sm text-red-200 hover:bg-red-500/10"
                  >
                    {t("dashboard.installCA")}
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : tab === "rules" ? (
          <Rules />
        ) : tab === "certificate" ? (
          <CertificatePage onNotice={setNotice} />
        ) : (
          <SettingsPage version={version} rules={stats.rules} />
        )}
      </main>

      <footer className="mx-auto max-w-6xl px-6 py-6 text-center text-xs text-zinc-600">
        {t("app.footer")}
      </footer>
    </div>
  );
}
