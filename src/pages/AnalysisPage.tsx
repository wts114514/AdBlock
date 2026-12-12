import { useMemo } from "react";
import type { Analysis, LogEntry } from "../lib/types";
import { formatClock, formatNumber, resourceTypeLabel, timeAgo } from "../lib/format";
import { categoryMeta, categoryOrder, getCategoryMeta, getTrackerProfile } from "../lib/tracker-db";
import { Badge, CategoryBadge, EmptyState, Panel, Progress, Segmented, StatCard } from "../components/ui";
import { DonutChart, TrafficChart } from "../components/charts";
import { Icon } from "../components/Icon";
import type { DetailTarget } from "../components/RequestDetail";

interface AnalysisPageProps {
  analysis: Analysis | null;
  logs: LogEntry[];
  windowMinutes: number;
  onWindowChange: (minutes: number) => void;
  onDetail: (target: DetailTarget) => void;
}

export function AnalysisPage({
  analysis,
  logs,
  windowMinutes,
  onWindowChange,
  onDetail
}: AnalysisPageProps) {
  const totalBlocked = analysis?.total_blocked ?? 0;
  const totalAllowed = analysis?.total_allowed ?? 0;
  const total = totalBlocked + totalAllowed;
  const blockRate = total > 0 ? (totalBlocked / total) * 100 : 0;

  const donutData = useMemo(
    () =>
      categoryOrder
        .map((category) => ({
          label: categoryMeta[category].label,
          value: analysis?.by_category[category] ?? 0,
          color: categoryMeta[category].color
        }))
        .filter((item) => item.value > 0),
    [analysis]
  );

  const topCategory = useMemo(() => {
    let best: { category: string; count: number } | null = null;
    for (const category of categoryOrder) {
      const count = analysis?.by_category[category] ?? 0;
      if (count > 0 && (!best || count > best.count)) best = { category, count };
    }
    return best;
  }, [analysis]);

  const peak = useMemo(() => {
    let best = { blocked: 0, t: 0 };
    for (const point of analysis?.timeline ?? []) {
      if (point.blocked > best.blocked) best = point;
    }
    return best;
  }, [analysis]);

  const resourceTypes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of logs) {
      if (!entry.blocked) continue;
      counts.set(entry.resource_type, (counts.get(entry.resource_type) ?? 0) + 1);
    }
    const rows = Array.from(counts.entries())
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
    const max = rows[0]?.count ?? 1;
    return { rows, max };
  }, [logs]);

  const topDomain = analysis?.top_domains[0];

  return (
    <div className="mx-auto w-full max-w-[1500px] animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="label-eyebrow">Deep analysis</div>
          <h1 className="mt-1 text-[22px] font-semibold tracking-tight text-zinc-100">
            Where the tracking comes from
          </h1>
          <p className="mt-1 text-[12.5px] text-zinc-500">
            Aggregated locally over the last {windowMinutes} minutes. No data leaves this device.
          </p>
        </div>
        <Segmented
          value={String(windowMinutes)}
          onChange={(value) => onWindowChange(Number(value))}
          options={[
            { value: "15", label: "15m" },
            { value: "30", label: "30m" },
            { value: "60", label: "1h" }
          ]}
        />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard
          label="Blocked"
          value={formatNumber(totalBlocked)}
          sub={`${formatNumber(totalAllowed)} allowed`}
          icon="shield"
          accent
          tone="text-accent"
        />
        <StatCard
          label="Unique domains"
          value={formatNumber(analysis?.unique_domains ?? 0)}
          sub="Distinct hosts contacted"
          icon="globe"
        />
        <StatCard
          label="Dominant category"
          value={topCategory ? getCategoryMeta(topCategory.category).short : "—"}
          sub={
            topCategory
              ? `${formatNumber(topCategory.count)} requests · ${(
                  (topCategory.count / Math.max(1, totalBlocked)) *
                  100
                ).toFixed(0)}%`
              : "No blocks in window"
          }
          icon="chart"
        />
        <StatCard
          label="Block rate"
          value={`${blockRate.toFixed(1)}%`}
          sub="Of all proxied requests"
          icon="activity"
        />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.5fr)_minmax(330px,0.9fr)]">
        <Panel className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-3">
            <div>
              <div className="text-[13px] font-semibold text-zinc-200">Domain ranking</div>
              <div className="mt-0.5 text-[11px] text-zinc-500">
                Blocked requests per domain
              </div>
            </div>
            <Badge tone="muted">Top {Math.min(30, analysis?.top_domains.length ?? 0)}</Badge>
          </div>

          {analysis && analysis.top_domains.length > 0 ? (
            <div className="scroll-thin max-h-[520px] overflow-y-auto">
              <div className="sticky top-0 z-10 grid grid-cols-[28px_minmax(0,1fr)_92px_64px] gap-2 border-b border-white/[0.05] bg-ink-900/80 px-4 py-2 text-[9.5px] font-semibold uppercase tracking-[0.08em] text-zinc-600 backdrop-blur">
                <span>#</span>
                <span>Domain</span>
                <span>Category</span>
                <span className="text-right">Hits</span>
              </div>
              {analysis.top_domains.map((domain, index) => {
                const meta = getCategoryMeta(domain.category);
                const profile = getTrackerProfile(domain.domain);
                const share = totalBlocked > 0 ? (domain.count / totalBlocked) * 100 : 0;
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
                    className="group grid w-full grid-cols-[28px_minmax(0,1fr)_92px_64px] items-center gap-2 border-b border-white/[0.035] px-4 py-2.5 text-left transition-colors last:border-0 hover:bg-white/[0.035]"
                  >
                    <span className="tabular text-[10px] text-zinc-600">{index + 1}</span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[12px] font-medium text-zinc-300 group-hover:text-zinc-100">
                          {profile?.name ?? domain.domain}
                        </span>
                      </span>
                      <span className="mt-1 flex items-center gap-2">
                        <span className="truncate font-mono text-[10px] text-zinc-600">
                          {domain.domain}
                        </span>
                        <span className="hidden shrink-0 text-[9.5px] text-zinc-600 sm:inline">
                          {timeAgo(domain.last_seen)}
                        </span>
                      </span>
                      <span className="mt-1.5 block">
                        <Progress value={share} color={meta.color} className="h-1" />
                      </span>
                    </span>
                    <span>
                      <CategoryBadge category={domain.category} />
                    </span>
                    <span className="tabular text-right text-[12px] text-zinc-300">
                      {formatNumber(domain.count)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon="chart"
              title="No blocked requests in this window"
              description="Browse a few sites with protection enabled and the ranking will populate automatically."
            />
          )}
        </Panel>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel className="p-4">
            <div className="text-[13px] font-semibold text-zinc-200">Category mix</div>
            <div className="mt-0.5 text-[11px] text-zinc-500">Share of blocked requests</div>
            <div className="mt-4">
              <DonutChart
                data={donutData}
                centerLabel="Blocked"
                centerValue={formatNumber(totalBlocked)}
              />
            </div>
          </Panel>

          <Panel className="p-4">
            <div className="text-[13px] font-semibold text-zinc-200">Resource types</div>
            <div className="mt-0.5 text-[11px] text-zinc-500">What kind of requests were blocked</div>
            <div className="mt-3 flex flex-col gap-2.5">
              {resourceTypes.rows.length === 0 ? (
                <div className="py-3 text-center text-xs text-zinc-500">No data yet.</div>
              ) : (
                resourceTypes.rows.map((row) => (
                  <div key={row.type}>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-zinc-400">{resourceTypeLabel(row.type)}</span>
                      <span className="tabular text-zinc-500">{row.count}</span>
                    </div>
                    <Progress
                      value={(row.count / resourceTypes.max) * 100}
                      color="#60a5fa"
                      className="mt-1 h-1"
                    />
                  </div>
                ))
              )}
            </div>
          </Panel>

          <Panel className="p-4">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-zinc-200">
              <Icon name="zap" className="size-4 text-accent" />
              Insights
            </div>
            <div className="mt-3 flex flex-col gap-2.5 text-[11.5px] leading-relaxed text-zinc-400">
              {topDomain ? (
                <div className="flex gap-2">
                  <span className="mt-1 size-1.5 shrink-0 rounded-full bg-accent" />
                  <span>
                    <span className="text-zinc-200">{topDomain.domain}</span> is the busiest host with{" "}
                    <span className="tabular text-zinc-200">{formatNumber(topDomain.count)}</span>{" "}
                    blocked requests.
                  </span>
                </div>
              ) : null}
              {topCategory ? (
                <div className="flex gap-2">
                  <span className="mt-1 size-1.5 shrink-0 rounded-full bg-accent" />
                  <span>
                    {getCategoryMeta(topCategory.category).label} accounts for{" "}
                    <span className="tabular text-zinc-200">
                      {((topCategory.count / Math.max(1, totalBlocked)) * 100).toFixed(0)}%
                    </span>{" "}
                    of all blocks.
                  </span>
                </div>
              ) : null}
              {peak.t > 0 ? (
                <div className="flex gap-2">
                  <span className="mt-1 size-1.5 shrink-0 rounded-full bg-accent" />
                  <span>
                    Peak activity at{" "}
                    <span className="tabular text-zinc-200">{formatClock(peak.t)}</span> with{" "}
                    <span className="tabular text-zinc-200">{peak.blocked}</span> blocks in one minute.
                  </span>
                </div>
              ) : null}
              {!topDomain && !topCategory ? (
                <div className="text-zinc-500">Not enough traffic to generate insights yet.</div>
              ) : null}
            </div>
          </Panel>
        </div>
      </div>

      <Panel className="mt-4 p-4">
        <div className="mb-1 flex items-start justify-between">
          <div>
            <div className="text-[13px] font-semibold text-zinc-200">Activity over time</div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              One-minute buckets · blocked vs allowed
            </div>
          </div>
          <Badge tone="muted">{analysis?.window_minutes ?? windowMinutes}m window</Badge>
        </div>
        <TrafficChart points={analysis?.timeline ?? []} />
      </Panel>
    </div>
  );
}
