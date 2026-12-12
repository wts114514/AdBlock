import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { Analysis, Category, LogEntry, Stats, Status } from "../lib/types";
import type { Page } from "../lib/nav";
import { formatNumber, timeAgo } from "../lib/format";
import {
  categoryMeta,
  categoryOrder,
  getCategoryMeta,
  getTrackerProfile
} from "../lib/tracker-db";
import { Badge, Button, Panel, Progress, Segmented, StatCard } from "../components/ui";
import { TrafficChart } from "../components/charts";
import { LiveFeed } from "../components/LiveFeed";
import { Icon } from "../components/Icon";
import type { DetailTarget } from "../components/RequestDetail";

interface DashboardProps {
  status: Status | null;
  stats: Stats;
  analysis: Analysis | null;
  logs: LogEntry[];
  paused: boolean;
  onTogglePause: () => void;
  onNavigate: (page: Page) => void;
  onDetail: (target: DetailTarget, id?: number) => void;
  selectedId: number | null;
}

export function Dashboard({
  status,
  stats,
  analysis,
  logs,
  paused,
  onTogglePause,
  onNavigate,
  onDetail,
  selectedId
}: DashboardProps) {
  const [showAll, setShowAll] = useState<"blocked" | "all">("blocked");
  const [categoryFilter, setCategoryFilter] = useState<Category | "all">("all");
  const [query, setQuery] = useState("");

  const sessionBlocked = stats.blocked;
  const sessionAllowed = stats.allowed;
  const sessionTotal = sessionBlocked + sessionAllowed;
  const blockRate = sessionTotal > 0 ? (sessionBlocked / sessionTotal) * 100 : 0;
  const windowBlocked = analysis?.total_blocked ?? 0;
  const windowMinutes = analysis?.window_minutes ?? 30;

  const feed = useMemo(() => {
    const base = showAll === "all" ? logs : logs.filter((e) => e.blocked);
    const q = query.trim().toLowerCase();
    return base
      .slice()
      .reverse()
      .filter((e) => categoryFilter === "all" || e.category === categoryFilter)
      .filter((e) => {
        if (!q) return true;
        return (
          e.host.toLowerCase().includes(q) ||
          e.path.toLowerCase().includes(q) ||
          (e.rule ?? "").toLowerCase().includes(q)
        );
      })
      .slice(0, 250);
  }, [logs, showAll, categoryFilter, query]);

  const topCategory = useMemo(() => {
    if (!analysis) return null;
    let best: { category: Category; count: number } | null = null;
    for (const c of categoryOrder) {
      const count = analysis.by_category[c] ?? 0;
      if (count > 0 && (!best || count > best.count)) best = { category: c, count };
    }
    return best;
  }, [analysis]);

  return (
    <div className="mx-auto w-full max-w-[1500px] animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="label-eyebrow">Dashboard</div>
          <h1 className="mt-1 text-[22px] font-semibold tracking-tight text-zinc-100">
            Your network at a glance
          </h1>
          <p className="mt-1 text-[12.5px] text-zinc-500">
            Requests are intercepted locally and matched against {formatNumber(status?.rules ?? 0)} rules.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={onTogglePause}>
            <Icon name={paused ? "play" : "pause"} className="size-3.5" />
            {paused ? "Resume feed" : "Pause feed"}
          </Button>
          <Button size="sm" variant="primary" onClick={() => onNavigate("filters")}>
            <Icon name="filter" className="size-3.5" />
            Manage filters
          </Button>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard
          label="Blocked requests"
          value={formatNumber(sessionBlocked)}
          sub="Since this session started"
          icon="shield"
          accent
          tone="text-accent"
        />
        <StatCard
          label="Allowed requests"
          value={formatNumber(sessionAllowed)}
          sub="Passed through untouched"
          icon="globe"
        />
        <StatCard
          label="Block rate"
          value={`${blockRate.toFixed(1)}%`}
          sub="Share of all proxied requests"
          icon="chart"
        />
        <StatCard
          label="Active rules"
          value={formatNumber(status?.rules ?? 0)}
          sub={
            status
              ? `${status.engine === "adblock-rust" ? "adblock-rust" : "built-in"} engine`
              : "Connecting…"
          }
          icon="database"
        />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.6fr)_minmax(320px,0.85fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Panel className="p-4">
            <div className="mb-1 flex items-start justify-between gap-3">
              <div>
                <div className="text-[13px] font-semibold text-zinc-200">Traffic</div>
                <div className="mt-0.5 text-[11px] text-zinc-500">
                  Blocked versus allowed requests, per minute
                </div>
              </div>
              <Badge tone={paused ? "warn" : "accent"}>
                <span
                  className={`size-1.5 rounded-full ${paused ? "bg-warn" : "bg-accent animate-pulse-soft"}`}
                />
                {paused ? "Paused" : "Live"}
              </Badge>
            </div>
            <TrafficChart points={analysis?.timeline ?? []} />
          </Panel>

          <Panel className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] px-4 py-3">
              <div className="flex items-center gap-2">
                <div className="text-[13px] font-semibold text-zinc-200">Live feed</div>
                <Badge tone="muted">{feed.length} shown</Badge>
              </div>
              <div className="flex items-center gap-2">
                <Segmented
                  value={showAll}
                  onChange={setShowAll}
                  options={[
                    { value: "blocked", label: "Blocked" },
                    { value: "all", label: "All traffic" }
                  ]}
                />
                <Button size="icon" variant="ghost" onClick={onTogglePause} title="Pause / resume feed">
                  <Icon name={paused ? "play" : "pause"} className="size-4" />
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.06] px-4 py-2.5">
              <div className="scroll-thin flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
                <FilterChip
                  active={categoryFilter === "all"}
                  label="All"
                  onClick={() => setCategoryFilter("all")}
                />
                {categoryOrder.map((category) => {
                  const meta = categoryMeta[category];
                  return (
                    <FilterChip
                      key={category}
                      active={categoryFilter === category}
                      label={meta.short}
                      color={meta.color}
                      onClick={() =>
                        setCategoryFilter((current) => (current === category ? "all" : category))
                      }
                    />
                  );
                })}
              </div>
              <div className="relative shrink-0">
                <Icon
                  name="search"
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-zinc-600"
                />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Filter host, path or rule"
                  className="h-7 w-44 rounded-lg border border-white/[0.08] bg-white/[0.03] pl-8 pr-2 text-[11px] text-zinc-200 placeholder:text-zinc-600 focus:border-accent/40 focus:outline-none"
                />
              </div>
            </div>

            <div className="scroll-thin max-h-[420px] overflow-y-auto">
              <LiveFeed
                entries={feed}
                selectedId={selectedId}
                onSelect={(entry) => onDetail(entryToTarget(entry), entry.id)}
                emptyLabel={paused ? "Feed paused" : "No matching requests"}
                emptyHint={
                  paused
                    ? "Resume the feed to see new requests as they arrive."
                    : "Try a different category or search term. New requests appear here in real time."
                }
              />
            </div>
          </Panel>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel className="p-4">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-[13px] font-semibold text-zinc-200">What was blocked</div>
                <div className="mt-0.5 text-[11px] text-zinc-500">
                  Last {windowMinutes} minutes by tracker type
                </div>
              </div>
              {topCategory ? (
                <Badge tone="default">{getCategoryMeta(topCategory.category).short}</Badge>
              ) : null}
            </div>
            <div className="mt-3 flex flex-col gap-3">
              {windowBlocked === 0 ? (
                <div className="py-4 text-center text-xs text-zinc-500">No blocks recorded yet.</div>
              ) : (
                categoryOrder.map((category) => {
                  const meta = categoryMeta[category];
                  const count = analysis?.by_category[category] ?? 0;
                  if (count === 0) return null;
                  const pct = windowBlocked > 0 ? (count / windowBlocked) * 100 : 0;
                  return (
                    <button
                      key={category}
                      onClick={() =>
                        setCategoryFilter((current) => (current === category ? "all" : category))
                      }
                      className="group text-left"
                    >
                      <div className="flex items-center justify-between text-[11.5px]">
                        <span className="flex items-center gap-2 text-zinc-400 group-hover:text-zinc-200">
                          <span className="size-2 rounded-full" style={{ backgroundColor: meta.color }} />
                          {meta.label}
                        </span>
                        <span className="tabular text-zinc-500">
                          {formatNumber(count)} · {pct.toFixed(0)}%
                        </span>
                      </div>
                      <Progress value={pct} color={meta.color} className="mt-1.5" />
                    </button>
                  );
                })
              )}
            </div>
          </Panel>

          <Panel className="p-4">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-[13px] font-semibold text-zinc-200">Top blocked domains</div>
                <div className="mt-0.5 text-[11px] text-zinc-500">
                  Most active trackers in the last {windowMinutes} minutes
                </div>
              </div>
              <button
                onClick={() => onNavigate("analysis")}
                className="focus-ring rounded-md p-1 text-zinc-600 transition-colors hover:bg-white/[0.06] hover:text-zinc-300"
                aria-label="Open deep analysis"
              >
                <Icon name="arrowUpRight" className="size-3.5" />
              </button>
            </div>
            <div className="mt-2">
              {(analysis?.top_domains ?? []).length === 0 ? (
                <div className="py-4 text-center text-xs text-zinc-500">Nothing blocked yet.</div>
              ) : (
                analysis!.top_domains.slice(0, 5).map((domain, index) => {
                  const meta = getCategoryMeta(domain.category);
                  const profile = getTrackerProfile(domain.domain);
                  return (
                    <button
                      key={domain.domain}
                      onClick={() =>
                        onDetail({
                          host: domain.domain,
                          category: domain.category,
                          url: domain.sample_url,
                          rule: domain.rule,
                          resource_type: domain.resource_type,
                          ts: domain.last_seen
                        })
                      }
                      className="group flex w-full items-center gap-2.5 rounded-lg px-1.5 py-2 text-left transition-colors hover:bg-white/[0.04]"
                    >
                      <span className="tabular w-4 shrink-0 text-[10px] text-zinc-600">
                        {index + 1}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] text-zinc-300 group-hover:text-zinc-100">
                          {profile?.name ?? domain.domain}
                        </span>
                        <span className="block truncate text-[10px] text-zinc-600">
                          {domain.domain}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        <span className="size-1.5 rounded-full" style={{ backgroundColor: meta.color }} />
                        <span className="tabular text-[11px] text-zinc-400">{domain.count}</span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </Panel>

          <Panel className="p-4">
            <div className="text-[13px] font-semibold text-zinc-200">Protection status</div>
            <div className="mt-3 flex flex-col gap-2.5 text-[11.5px]">
              <StatusRow label="Matching engine">
                <Badge tone={status?.engine === "adblock-rust" ? "accent" : "muted"}>
                  {status?.engine === "adblock-rust" ? "adblock-rust" : "built-in"}
                </Badge>
              </StatusRow>
              <StatusRow label="Filter lists">
                <span className="tabular text-zinc-400">
                  {formatNumber(status?.rules ?? 0)} rules
                </span>
              </StatusRow>
              <StatusRow label="Lists updated">
                <span className="text-zinc-400">
                  {status?.lists_updated ? timeAgo(Date.parse(status.lists_updated)) : "Never"}
                </span>
              </StatusRow>
              <button
                onClick={() => onNavigate("certificate")}
                className="focus-ring mt-1 flex items-start justify-between gap-2 rounded-lg border border-white/[0.07] bg-white/[0.025] px-2.5 py-2 text-left transition-colors hover:bg-white/[0.05]"
              >
                <span className="flex items-start gap-2">
                  <span
                    className={`mt-0.5 size-1.5 shrink-0 rounded-full ${
                      status?.mitm ? "bg-accent" : "bg-warn"
                    }`}
                  />
                  <span>
                    <span className="block text-[11.5px] font-medium text-zinc-300">
                      {status?.mitm ? "HTTPS inspection active" : "HTTPS inspection paused"}
                    </span>
                    <span className="mt-0.5 block text-[10px] leading-relaxed text-zinc-600">
                      {status?.mitm
                        ? "The root CA is trusted by this system."
                        : "Install the root certificate to inspect HTTPS traffic. Pages still load meanwhile."}
                    </span>
                  </span>
                </span>
                <Icon name="chevronRight" className="mt-0.5 size-3.5 shrink-0 text-zinc-600" />
              </button>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}

function FilterChip({
  active,
  label,
  color,
  onClick
}: {
  active: boolean;
  label: string;
  color?: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={`focus-ring inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border px-2 text-[10.5px] font-medium transition-colors ${
        active
          ? "border-white/[0.14] bg-white/[0.09] text-zinc-100"
          : "border-transparent text-zinc-500 hover:bg-white/[0.05] hover:text-zinc-300"
      }`}
    >
      {color ? <span className="size-1.5 rounded-full" style={{ backgroundColor: color }} /> : null}
      {label}
    </button>
  );
}

function StatusRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-zinc-500">{label}</span>
      {children}
    </div>
  );
}

function entryToTarget(entry: LogEntry): DetailTarget {
  return {
    host: entry.host,
    category: entry.category,
    url: entry.url,
    rule: entry.rule,
    resource_type: entry.resource_type,
    source: entry.source,
    ts: entry.ts,
    status: entry.status,
    method: entry.method,
    blocked: entry.blocked
  };
}

export { entryToTarget };
