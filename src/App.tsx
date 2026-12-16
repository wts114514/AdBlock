import { useEffect, useRef, useState } from "react";
import { api, type LogEntry, type Stats, type Status } from "./lib/api";
import RequestLog from "./components/RequestLog";
import Rules from "./components/Rules";
import { useI18n } from "./lib/i18n";

type Tab = "dashboard" | "rules";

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

function StatCard({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-white/5 bg-ink-900/60 p-4 backdrop-blur">
      <div className="text-xs uppercase tracking-wider text-zinc-500">{label}</div>
      <div className={`mt-1 text-3xl font-semibold ${tone ?? "text-zinc-100"}`}>{value}</div>
      {sub ? <div className="mt-0.5 text-xs text-zinc-500">{sub}</div> : null}
    </div>
  );
}

export default function App() {
  const { t, lang, setLang } = useI18n();
  const [status, setStatus] = useState<Status | null>(null);
  const [stats, setStats] = useState<Stats>({ blocked: 0, allowed: 0, bytes: 0, rules: 0 });
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [tab, setTab] = useState<Tab>("dashboard");
  const [connected, setConnected] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [history, setHistory] = useState<Bucket[]>([]);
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
        setStatus(s);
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

  const refreshStatus = async () => {
    const s = await api.status();
    if (s) setStatus(s);
  };

  const toggle = async () => {
    const next = !status?.enabled;
    await api.toggle(next);
    await refreshStatus();
  };

  const installCA = async () => {
    const res = await api.installCA();
    if (res.ok) setNotice(t("caInstalled"));
    else setNotice(`${t("caInstallFailed")}${res.error ? ": " + res.error : ""}. ${t("installManually")}`);
    await refreshStatus();
  };

  const selectMode = async (mode: "system" | "tun") => {
    if (mode === "tun") {
      const res = await api.tun(true);
      if (!res.ok) {
        setNotice(`${t("tunStartFailed")}: ${res.error ?? ""}`);
        await refreshStatus();
        return;
      }
      setNotice(t("tunRunning"));
    } else {
      await api.tun(false);
    }
    await refreshStatus();
  };

  const togglePicker = async () => {
    const res = await api.picker(!status?.pickerArmed);
    if (!res.ok) setNotice(res.error ?? "");
    await refreshStatus();
  };

  const total = stats.blocked + stats.allowed;
  const rate = total > 0 ? Math.round((stats.blocked / total) * 100) : 0;

  const mitm = status?.mitm ?? true;
  const caTrusted = status?.caTrusted ?? false;
  const pickerDisabled = !mitm || !caTrusted;
  const tunSupported = status?.tunSupported ?? false;
  const tunAllowed = tunSupported && (status?.isAdmin ?? false);
  const mode = status?.mode ?? "system";

  return (
    <div className="min-h-screen text-zinc-100">
      <header className="sticky top-0 z-10 border-b border-white/5 bg-ink-950/80 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-accent to-emerald-700 font-black text-ink-950">
              A
            </div>
            <div>
              <div className="text-sm font-semibold leading-tight">AdBlock</div>
              <div className="text-[11px] text-zinc-500">{t("appSubtitle")}</div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span
              className={`flex items-center gap-1.5 text-xs ${connected ? "text-accent" : "text-zinc-500"}`}
            >
              <span className={`h-2 w-2 rounded-full ${connected ? "bg-accent pulse-dot" : "bg-zinc-600"}`} />
              {connected ? t("backendOnline") : t("connecting")}
            </span>
            <div className="flex overflow-hidden rounded-md border border-white/10 text-[11px]">
              {(["en", "zh"] as const).map((l) => (
                <button
                  key={l}
                  onClick={() => setLang(l)}
                  className={`px-2 py-1 ${lang === l ? "bg-white/10 text-zinc-100" : "text-zinc-500 hover:text-zinc-300"}`}
                >
                  {l === "en" ? "EN" : "中文"}
                </button>
              ))}
            </div>
            <button
              onClick={toggle}
              className={`relative h-7 w-14 rounded-full transition-colors ${
                status?.enabled ? "bg-accent" : "bg-zinc-700"
              }`}
              aria-label={t("enabled")}
            >
              <span
                className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${
                  status?.enabled ? "left-8" : "left-1"
                }`}
              />
            </button>
          </div>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 px-6">
          {(
            [
              ["dashboard", t("tabDashboard")],
              ["rules", t("tabFilters")]
            ] as [Tab, string][]
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`border-b-2 px-3 py-2 text-sm transition-colors ${
                tab === key ? "border-accent text-zinc-100" : "border-transparent text-zinc-500 hover:text-zinc-300"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-6">
        {notice ? (
          <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
            {notice}
            <button className="ml-2 underline" onClick={() => setNotice(null)}>
              {t("dismiss")}
            </button>
          </div>
        ) : null}

        {tab === "dashboard" ? (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <StatCard label={t("blocked")} value={stats.blocked.toLocaleString()} tone="text-accent" />
              <StatCard label={t("allowed")} value={stats.allowed.toLocaleString()} />
              <StatCard label={t("blockRate")} value={`${rate}%`} sub={t("ofAllRequests")} />
              <StatCard label={t("dataSaved")} value={formatBytes(stats.bytes)} sub={`${stats.rules.toLocaleString()} ${t("rules")}`} />
            </div>

            <div className="rounded-xl border border-white/5 bg-ink-900/60 p-4">
              <div className="mb-2 flex items-center justify-between">
                <div className="text-sm font-medium text-zinc-300">{t("requestActivity")}</div>
                <div className="flex items-center gap-4 text-xs text-zinc-500">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-accent" /> {t("blocked")}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-zinc-600" /> {t("allowed")}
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
                <div className="rounded-xl border border-white/5 bg-ink-900/60 p-4">
                  <div className="text-sm font-medium text-zinc-200">{t("systemIntegration")}</div>
                  <p className="mt-1 text-xs text-zinc-500">{t("systemIntegrationHint")}</p>
                  <div className="mt-3 space-y-2">
                    {(
                      [
                        ["system", t("modeProxy"), t("modeProxyHint"), true],
                        ["tun", t("modeTun"), t("modeTunHint"), tunAllowed]
                      ] as [string, string, string, boolean][]
                    ).map(([value, label, hint, allowed]) => (
                      <button
                        key={value}
                        onClick={() => selectMode(value as "system" | "tun")}
                        disabled={!allowed}
                        title={!tunSupported ? t("tunUnavailable") : !tunAllowed ? t("tunNoAdmin") : hint}
                        className={`w-full rounded-lg border px-3 py-2 text-left transition-colors ${
                          mode === value
                            ? "border-accent/50 bg-accent/10"
                            : "border-white/10 hover:bg-white/5"
                        } ${!allowed ? "cursor-not-allowed opacity-50" : ""}`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-sm text-zinc-200">{label}</span>
                          {mode === value ? <span className="text-[10px] uppercase text-accent">active</span> : null}
                        </div>
                        <div className="mt-0.5 text-[11px] leading-snug text-zinc-500">{hint}</div>
                      </button>
                    ))}
                    {!tunSupported ? (
                      <p className="text-[11px] text-zinc-600">{t("tunUnavailable")}</p>
                    ) : !tunAllowed ? (
                      <p className="text-[11px] text-amber-400/80">{t("tunNoAdmin")}</p>
                    ) : null}
                  </div>
                  <div className="mt-3 space-y-2">
                    <button
                      onClick={() => api.setSysProxy(true)}
                      className="w-full rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-300 hover:bg-white/5"
                    >
                      {t("enableSystemProxy")}
                    </button>
                    <button
                      onClick={() => api.setSysProxy(false)}
                      className="w-full rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-300 hover:bg-white/5"
                    >
                      {t("disableSystemProxy")}
                    </button>
                    <button
                      onClick={() => api.setAutoStart(true)}
                      className="w-full rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-300 hover:bg-white/5"
                    >
                      {t("startAtLogin")}
                    </button>
                  </div>
                </div>

                <div className="rounded-xl border border-white/5 bg-ink-900/60 p-4">
                  <div className="text-sm font-medium text-zinc-200">{t("elementPicker")}</div>
                  <p className="mt-1 text-xs text-zinc-500">{t("pickerHint")}</p>
                  <button
                    onClick={togglePicker}
                    disabled={pickerDisabled}
                    className={`mt-3 w-full rounded-lg px-3 py-2 text-sm font-medium ${
                      pickerDisabled
                        ? "cursor-not-allowed bg-zinc-800 text-zinc-500"
                        : status?.pickerArmed
                          ? "border border-white/10 text-zinc-200 hover:bg-white/5"
                          : "bg-accent text-ink-950 hover:bg-emerald-400"
                    }`}
                  >
                    {status?.pickerArmed ? t("pickerDisarm") : t("pickerEnable")}
                  </button>
                  {pickerDisabled ? (
                    <p className="mt-2 text-[11px] text-amber-400/80">
                      {!mitm ? t("pickerRequiresMITM") : t("pickerRequiresCA")}
                    </p>
                  ) : status?.pickerArmed ? (
                    <p className="mt-2 text-[11px] text-accent">{t("pickerArmed")}</p>
                  ) : null}
                </div>

                <div className="rounded-xl border border-red-500/20 bg-red-500/5 p-4">
                  <div className="text-sm font-medium text-red-300">{t("httpsInspection")}</div>
                  <p className="mt-1 text-xs text-zinc-400">{t("httpsHint")}</p>
                  <button
                    onClick={installCA}
                    className="mt-3 w-full rounded-lg border border-red-500/40 px-3 py-2 text-sm text-red-200 hover:bg-red-500/10"
                  >
                    {t("installRootCA")}
                  </button>
                  {caTrusted ? <p className="mt-2 text-[11px] text-accent">{t("caInstalled")}</p> : null}
                </div>
              </div>
            </div>
          </div>
        ) : (
          <Rules />
        )}
      </main>

      <footer className="mx-auto max-w-6xl px-6 py-6 text-center text-xs text-zinc-600">
        AdBlock · open source · Go + Tauri + React · not affiliated with AdGuard
      </footer>
    </div>
  );
}
