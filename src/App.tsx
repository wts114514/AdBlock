import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./lib/api";
import type { Analysis, CAStatus, LogEntry, RulesResponse, Stats, Status } from "./lib/types";
import type { Page } from "./lib/nav";
import { formatNumber } from "./lib/format";
import { Badge, Button, Spinner, Toggle } from "./components/ui";
import { Icon, type IconName } from "./components/Icon";
import { DetailDrawer } from "./components/DetailDrawer";
import type { DetailTarget } from "./components/RequestDetail";
import { Dashboard } from "./pages/Dashboard";
import { AnalysisPage } from "./pages/AnalysisPage";
import { FiltersPage } from "./pages/FiltersPage";
import { CertificatePage } from "./pages/CertificatePage";
import { SettingsPage } from "./pages/SettingsPage";

const navItems: Array<{ page: Page; label: string; icon: IconName }> = [
  { page: "overview", label: "Dashboard", icon: "dashboard" },
  { page: "analysis", label: "Deep analysis", icon: "chart" },
  { page: "filters", label: "Filter lists", icon: "filter" },
  { page: "certificate", label: "Certificate", icon: "lock" },
  { page: "settings", label: "Settings", icon: "settings" }
];

const pageLabels: Record<Page, string> = {
  overview: "Dashboard",
  analysis: "Deep analysis",
  filters: "Filter lists",
  certificate: "Certificate",
  settings: "Settings"
};

type ToastTone = "success" | "error" | "info";
interface ToastState {
  tone: ToastTone;
  message: string;
}

export default function App() {
  const [page, setPage] = useState<Page>("overview");
  const [status, setStatus] = useState<Status | null>(null);
  const [stats, setStats] = useState<Stats>({ blocked: 0, allowed: 0, bytes: 0, rules: 0 });
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [rules, setRules] = useState<RulesResponse | null>(null);
  const [ca, setCa] = useState<CAStatus | null>(null);
  const [connected, setConnected] = useState(false);
  const [booted, setBooted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [windowMinutes, setWindowMinutes] = useState(30);
  const [detail, setDetail] = useState<DetailTarget | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [installing, setInstalling] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const lastIdRef = useRef(0);
  const pausedRef = useRef(paused);
  const windowRef = useRef(windowMinutes);
  const toastTimer = useRef<number | null>(null);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    windowRef.current = windowMinutes;
  }, [windowMinutes]);

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    };
  }, []);

  const showToast = useCallback((tone: ToastTone, message: string) => {
    setToast({ tone, message });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 5600);
  }, []);

  // Global state polling: status, stats, analysis and list metadata.
  useEffect(() => {
    let cancelled = false;
    let inFlight = false;

    const tick = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const [nextStatus, nextStats, nextAnalysis, nextRules] = await Promise.all([
          api.status(),
          api.stats(),
          api.analysis(windowRef.current),
          api.rules()
        ]);
        if (cancelled) return;
        setConnected(Boolean(nextStatus));
        setBooted(true);
        if (nextStatus) setStatus(nextStatus);
        if (nextStats) setStats(nextStats);
        if (nextAnalysis) setAnalysis(nextAnalysis);
        if (nextRules) setRules(nextRules);
      } finally {
        inFlight = false;
      }
    };

    void tick();
    const id = window.setInterval(tick, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  // Fast log polling so the live feed feels immediate.
  useEffect(() => {
    let cancelled = false;
    let inFlight = false;

    const tick = async () => {
      if (cancelled || inFlight || pausedRef.current) return;
      inFlight = true;
      try {
        const after = lastIdRef.current;
        let data = await api.logs(after);
        if (cancelled || !data) return;
        if (data.last_id < after) {
          // Backend restarted: reset the cursor and reload the buffer.
          lastIdRef.current = 0;
          setLogs([]);
          data = await api.logs(0);
          if (cancelled || !data) return;
        }
        lastIdRef.current = data.last_id;
        if (data.entries.length > 0) {
          const incoming = data.entries;
          setLogs((prev) => {
            const next = [...prev, ...incoming];
            return next.length > 800 ? next.slice(next.length - 800) : next;
          });
        }
      } finally {
        inFlight = false;
      }
    };

    void tick();
    const id = window.setInterval(tick, 1200);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  // Analysis window switching.
  useEffect(() => {
    let cancelled = false;
    api.analysis(windowMinutes).then((next) => {
      if (!cancelled && next) setAnalysis(next);
    });
    return () => {
      cancelled = true;
    };
  }, [windowMinutes]);

  // Certificate trust status.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const next = await api.caStatus();
      if (!cancelled && next) setCa(next);
    };
    void load();
    if (page !== "certificate") {
      return () => {
        cancelled = true;
      };
    }
    const id = window.setInterval(load, 8000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [page]);

  const navigate = useCallback((next: Page) => {
    setPage(next);
    setDetail(null);
    setDetailId(null);
  }, []);

  const toggleProtection = useCallback(
    async (enabled: boolean) => {
      const res = await api.toggle(enabled);
      if (!res) {
        showToast("error", "The local backend is not reachable.");
        return;
      }
      setStatus((prev) => (prev ? { ...prev, enabled: res.enabled } : prev));
      if (res.error) showToast("error", res.error);
      else showToast("success", res.enabled ? "Protection enabled." : "Protection paused.");
    },
    [showToast]
  );

  const toggleRule = useCallback(
    async (name: string, enabled: boolean) => {
      const res = await api.toggleRule(name, enabled);
      if (res) {
        setRules(res);
        showToast("success", `${name} ${enabled ? "enabled" : "disabled"}.`);
      } else {
        showToast("error", "Could not update the filter list.");
      }
    },
    [showToast]
  );

  const updateRules = useCallback(async () => {
    const res = await api.updateRules();
    if (res) showToast("info", "Downloading filter lists in the background.");
    else showToast("error", "The local backend is not reachable.");
  }, [showToast]);

  const installCA = useCallback(async () => {
    setInstalling(true);
    try {
      const res = await api.installCA();
      if (!res || !res.ok) {
        throw new Error(res?.error ?? "The backend could not install the certificate.");
      }
      const next = await api.caStatus();
      if (next) {
        setCa(next);
        setStatus((prev) => (prev ? { ...prev, mitm: next.mitm } : prev));
      }
      showToast(
        res.trusted ? "success" : "info",
        res.trusted
          ? "Root certificate installed and trusted. HTTPS inspection is active."
          : "Certificate installed. Restart the browser and press Re-check."
      );
    } finally {
      setInstalling(false);
    }
  }, [showToast]);

  const recheckCA = useCallback(async () => {
    const res = await api.caStatus();
    if (!res) {
      showToast("error", "The local backend is not reachable.");
      return;
    }
    setCa(res);
    setStatus((prev) => (prev ? { ...prev, mitm: res.mitm } : prev));
    showToast(
      res.trusted ? "success" : "info",
      res.trusted
        ? "Certificate is trusted. HTTPS inspection is active."
        : "Certificate is still not trusted by the operating system."
    );
  }, [showToast]);

  const setSysProxy = useCallback(
    async (enabled: boolean) => {
      const res = await api.setSysProxy(enabled);
      if (res?.ok) {
        showToast("success", enabled ? "System proxy enabled." : "System proxy disabled.");
        return true;
      }
      showToast("error", res?.error ?? "Could not change the system proxy.");
      return false;
    },
    [showToast]
  );

  const setAutoStart = useCallback(
    async (enabled: boolean) => {
      const res = await api.setAutoStart(enabled);
      if (res?.ok) {
        showToast("success", enabled ? "AdBlock will launch at login." : "Launch at login disabled.");
        return true;
      }
      showToast("error", res?.error ?? "Could not change the launch-at-login setting.");
      return false;
    },
    [showToast]
  );

  const openDetail = useCallback((target: DetailTarget, id: number | null = null) => {
    setDetail(target);
    setDetailId(id);
  }, []);

  const closeDetail = useCallback(() => {
    setDetail(null);
    setDetailId(null);
  }, []);

  const engineLabel = status?.engine === "adblock-rust" ? "adblock-rust" : "built-in";

  return (
    <div className="flex h-full w-full overflow-hidden">
      <aside className="flex w-[220px] shrink-0 flex-col border-r border-white/[0.06] bg-ink-900/50 max-lg:w-[72px]">
        <div className="flex h-14 items-center gap-2.5 px-4 max-lg:justify-center max-lg:px-0">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent text-ink-950 shadow-[0_0_24px_-6px_rgba(46,230,168,0.8)]">
            <Icon name="shield" className="size-5" strokeWidth={2.1} />
          </div>
          <div className="min-w-0 max-lg:hidden">
            <div className="truncate text-[13px] font-semibold tracking-tight text-zinc-100">AdBlock</div>
            <div className="truncate text-[9.5px] text-zinc-500">Local privacy proxy</div>
          </div>
        </div>

        <nav className="mt-2 flex flex-col gap-0.5 px-2">
          {navItems.map((item) => {
            const active = page === item.page;
            return (
              <button
                key={item.page}
                onClick={() => navigate(item.page)}
                title={item.label}
                className={`focus-ring group flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[12px] font-medium transition-colors max-lg:justify-center max-lg:px-0 ${
                  active
                    ? "bg-white/[0.075] text-zinc-100"
                    : "text-zinc-500 hover:bg-white/[0.04] hover:text-zinc-300"
                }`}
              >
                <Icon name={item.icon} className="size-4 shrink-0" />
                <span className="truncate max-lg:hidden">{item.label}</span>
                {active ? (
                  <span className="ml-auto size-1.5 rounded-full bg-accent max-lg:hidden" />
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="mt-auto p-3 max-lg:p-2">
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3 max-lg:hidden">
            <div className="flex items-center justify-between">
              <span className="label-eyebrow">Engine</span>
              <Badge tone={status?.engine === "adblock-rust" ? "accent" : "muted"}>{engineLabel}</Badge>
            </div>
            <div className="tabular mt-2 text-[11.5px] text-zinc-300">
              {formatNumber(status?.rules ?? 0)} rules
            </div>
            <div className="mt-0.5 text-[10px] text-zinc-600">
              {status?.mitm ? "HTTPS inspection on" : "CA not trusted"}
            </div>
            {!status?.mitm ? (
              <button
                onClick={() => navigate("certificate")}
                className="focus-ring mt-2 flex w-full items-center justify-between rounded-lg bg-warn/10 px-2 py-1.5 text-[10px] font-medium text-warn transition-colors hover:bg-warn/[0.16]"
              >
                Fix certificate
                <Icon name="chevronRight" className="size-3" />
              </button>
            ) : null}
          </div>
          <div className="mt-2 flex items-center justify-between px-1 max-lg:hidden">
            <span className="text-[9.5px] text-zinc-600">v{status?.version ?? "1.0.0"}</span>
            <span className="flex items-center gap-1 text-[9.5px] text-zinc-600">
              <span className={`size-1.5 rounded-full ${connected ? "bg-accent" : "bg-danger"}`} />
              {connected ? "Connected" : "Offline"}
            </span>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-white/[0.06] px-4 md:px-5">
          <div className="flex min-w-0 items-center gap-2 text-[12px]">
            <span className="text-zinc-600">AdBlock</span>
            <Icon name="chevronRight" className="size-3 shrink-0 text-zinc-700" />
            <span className="truncate font-medium text-zinc-300">{pageLabels[page]}</span>
          </div>

          <div className="flex items-center gap-2">
            <div
              className={`hidden items-center gap-1.5 rounded-md border px-2 py-1 text-[10.5px] sm:flex ${
                connected ? "border-white/[0.07] text-zinc-500" : "border-danger/20 text-danger"
              }`}
            >
              <span
                className={`size-1.5 rounded-full ${
                  connected ? "bg-accent animate-pulse-soft" : "bg-danger"
                }`}
              />
              {connected ? "Live" : "Backend offline"}
            </div>
            <Button
              size="icon"
              variant="ghost"
              onClick={updateRules}
              disabled={status?.updating}
              title="Update filter lists"
            >
              {status?.updating ? <Spinner className="size-4" /> : <Icon name="refresh" className="size-4" />}
            </Button>
            <div className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] py-1 pl-2.5 pr-1.5">
              <span className="hidden text-[10.5px] font-medium text-zinc-400 sm:inline">Protection</span>
              <Toggle
                checked={status?.enabled ?? false}
                onChange={toggleProtection}
                label="Protection"
              />
            </div>
          </div>
        </header>

        {booted && !connected ? (
          <div className="flex items-center gap-2 border-b border-danger/15 bg-danger/[0.06] px-5 py-1.5 text-[11px] text-danger">
            <span className="size-1.5 rounded-full bg-danger animate-pulse-soft" />
            Local backend is offline. Waiting for the Go proxy on 127.0.0.1:8081…
          </div>
        ) : null}

        <main className="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-5 md:py-5">
          {page === "overview" ? (
            <Dashboard
              status={status}
              stats={stats}
              analysis={analysis}
              logs={logs}
              paused={paused}
              onTogglePause={() => setPaused((value) => !value)}
              onNavigate={navigate}
              onDetail={openDetail}
              selectedId={detailId}
            />
          ) : null}
          {page === "analysis" ? (
            <AnalysisPage
              analysis={analysis}
              logs={logs}
              windowMinutes={windowMinutes}
              onWindowChange={setWindowMinutes}
              onDetail={(target) => openDetail(target)}
            />
          ) : null}
          {page === "filters" ? (
            <FiltersPage
              rules={rules}
              status={status}
              updating={Boolean(status?.updating)}
              onToggleRule={toggleRule}
              onUpdate={updateRules}
              onRefresh={() => {
                void api.rules().then((next) => {
                  if (next) setRules(next);
                });
              }}
            />
          ) : null}
          {page === "certificate" ? (
            <CertificatePage
              ca={ca}
              status={status}
              installing={installing}
              onInstall={installCA}
              onRecheck={recheckCA}
            />
          ) : null}
          {page === "settings" ? (
            <SettingsPage
              status={status}
              updating={Boolean(status?.updating)}
              onToggleProtection={toggleProtection}
              onSysProxy={setSysProxy}
              onAutoStart={setAutoStart}
              onUpdateRules={updateRules}
            />
          ) : null}
        </main>
      </div>

      <DetailDrawer target={detail} onClose={closeDetail} />

      {toast ? (
        <Toast tone={toast.tone} message={toast.message} onClose={() => setToast(null)} />
      ) : null}
    </div>
  );
}

function Toast({
  tone,
  message,
  onClose
}: {
  tone: ToastTone;
  message: string;
  onClose: () => void;
}) {
  const styles =
    tone === "success"
      ? "border-accent/25 bg-accent/[0.09] text-accent"
      : tone === "error"
        ? "border-danger/25 bg-danger/[0.09] text-danger"
        : "border-sky-400/25 bg-sky-400/[0.09] text-sky-300";
  const icon = tone === "success" ? "check" : tone === "error" ? "alert" : "info";

  return (
    <div
      className={`fixed bottom-4 right-4 z-[60] flex max-w-[380px] animate-fade-in items-start gap-2 rounded-xl border px-3 py-2.5 text-[11.5px] shadow-2xl backdrop-blur-xl ${styles}`}
      role="status"
    >
      <Icon name={icon} className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 flex-1 leading-relaxed">{message}</span>
      <button
        onClick={onClose}
        className="focus-ring shrink-0 rounded p-0.5 text-current opacity-60 transition-opacity hover:opacity-100"
        aria-label="Dismiss notification"
      >
        <Icon name="x" className="size-3.5" />
      </button>
    </div>
  );
}
