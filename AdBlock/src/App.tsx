import { useEffect, useRef, useState } from "react";
import { api, type LogEntry, type Stats } from "./lib/api";
import RequestLog from "./components/RequestLog";
import Rules from "./components/Rules";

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
  const [enabled, setEnabled] = useState<boolean | null>(null);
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
        setEnabled(s.enabled);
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

  const toggle = async () => {
    const next = !enabled;
    const res = await api.toggle(next);
    if (res) setEnabled(res.enabled);
  };

  const installCA = async () => {
    const res = await api.installCA();
    if (res?.ok) setNotice("Root CA installed. Restart your browser for HTTPS filtering to take effect.");
    else setNotice(`CA install failed${res?.error ? ": " + res.error : ""}. Install it manually from Settings.`);
  };

  const total = stats.blocked + stats.allowed;
  const rate = total > 0 ? Math.round((stats.blocked / total) * 100) : 0;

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
              <div className="text-[11px] text-zinc-500">Local MITM ad & tracker blocker</div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span
              className={`flex items-center gap-1.5 text-xs ${connected ? "text-accent" : "text-zinc-500"}`}
            >
              <span className={`h-2 w-2 rounded-full ${connected ? "bg-accent pulse-dot" : "bg-zinc-600"}`} />
              {connected ? "Backend online" : "Connecting…"}
            </span>
            <button
              onClick={toggle}
              className={`relative h-7 w-14 rounded-full transition-colors ${
                enabled ? "bg-accent" : "bg-zinc-700"
              }`}
              aria-label="toggle protection"
            >
              <span
                className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${
                  enabled ? "left-8" : "left-1"
                }`}
              />
            </button>
          </div>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 px-6">
          {(
            [
              ["dashboard", "Dashboard"],
              ["rules", "Filter Lists"]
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
              dismiss
            </button>
          </div>
        ) : null}

        {tab === "dashboard" ? (
          <div className="space-y-6">
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <StatCard label="Blocked" value={stats.blocked.toLocaleString()} tone="text-accent" />
              <StatCard label="Allowed" value={stats.allowed.toLocaleString()} />
              <StatCard label="Block rate" value={`${rate}%`} sub="of all requests" />
              <StatCard label="Data saved" value={formatBytes(stats.bytes)} sub={`${stats.rules.toLocaleString()} rules`} />
            </div>

            <div className="rounded-xl border border-white/5 bg-ink-900/60 p-4">
              <div className="mb-2 flex items-center justify-between">
                <div className="text-sm font-medium text-zinc-300">Request activity (last 60s)</div>
                <div className="flex items-center gap-4 text-xs text-zinc-500">
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-accent" /> blocked
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-zinc-600" /> allowed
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
                  <div className="text-sm font-medium text-zinc-200">System integration</div>
                  <p className="mt-1 text-xs text-zinc-500">
                    Route all HTTP/HTTPS traffic through AdBlock and run at login.
                  </p>
                  <div className="mt-3 space-y-2">
                    <button
                      onClick={() => api.setSysProxy(true)}
                      className="w-full rounded-lg bg-accent px-3 py-2 text-sm font-medium text-ink-950 hover:bg-emerald-400"
                    >
                      Enable system proxy
                    </button>
                    <button
                      onClick={() => api.setSysProxy(false)}
                      className="w-full rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-300 hover:bg-white/5"
                    >
                      Disable system proxy
                    </button>
                    <button
                      onClick={() => api.setAutoStart(true)}
                      className="w-full rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-300 hover:bg-white/5"
                    >
                      Start at login
                    </button>
                  </div>
                </div>
                <div className="rounded-xl border border-red-500/20 bg-red-500/5 p-4">
                  <div className="text-sm font-medium text-red-300">HTTPS inspection (MITM)</div>
                  <p className="mt-1 text-xs text-zinc-400">
                    AdBlock generates a local Root CA. Installing it allows deep HTTPS filtering. Only install on
                    machines you control.
                  </p>
                  <button
                    onClick={installCA}
                    className="mt-3 w-full rounded-lg border border-red-500/40 px-3 py-2 text-sm text-red-200 hover:bg-red-500/10"
                  >
                    Install Root CA certificate
                  </button>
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
