import { useState } from "react";
import type { FilterList, Status } from "../lib/types";
import type { RulesResponse } from "../lib/api";
import { formatDateTime, formatNumber, timeAgo } from "../lib/format";
import { getListMeta } from "../lib/tracker-db";
import { Badge, Button, EmptyState, Panel, Spinner, Toggle } from "../components/ui";
import { Icon } from "../components/Icon";

interface FiltersPageProps {
  rules: RulesResponse | null;
  status: Status | null;
  updating: boolean;
  onToggleRule: (name: string, enabled: boolean) => Promise<void>;
  onUpdate: () => Promise<void>;
  onRefresh: () => void;
}

export function FiltersPage({
  rules,
  status,
  updating,
  onToggleRule,
  onUpdate,
  onRefresh
}: FiltersPageProps) {
  const [pending, setPending] = useState<Set<string>>(new Set());

  const lists = rules?.lists ?? [];
  const enabledCount = lists.filter((list) => list.enabled).length;
  const presetCount = lists.filter((list) => getListMeta(list.name).preset).length;

  const toggle = async (list: FilterList, next: boolean) => {
    setPending((current) => new Set(current).add(list.name));
    try {
      await onToggleRule(list.name, next);
    } finally {
      setPending((current) => {
        const updated = new Set(current);
        updated.delete(list.name);
        return updated;
      });
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1200px] animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="label-eyebrow">Filter lists</div>
          <h1 className="mt-1 text-[22px] font-semibold tracking-tight text-zinc-100">
            Rules that power the blocker
          </h1>
          <p className="mt-1 text-[12.5px] text-zinc-500">
            Matching is handled by Brave&apos;s adblock-rust engine. Toggle a list to enable it instantly.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={onRefresh} title="Refresh list state">
            <Icon name="refresh" className="size-3.5" />
          </Button>
          <Button size="sm" variant="primary" onClick={onUpdate} disabled={updating}>
            {updating ? <Spinner className="size-3.5" /> : <Icon name="download" className="size-3.5" />}
            {updating ? "Updating…" : "Update now"}
          </Button>
        </div>
      </div>

      {updating ? (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-accent/20 bg-accent/[0.06] px-3 py-2 text-[11.5px] text-accent">
          <Spinner className="size-3.5" />
          Downloading lists and rebuilding the adblock-rust engine. Blocking keeps working with the previous rules.
        </div>
      ) : null}

      <div className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <MiniStat label="Enabled lists" value={`${enabledCount} / ${lists.length || 0}`} sub={`${presetCount} presets available`} />
        <MiniStat label="Active rules" value={formatNumber(rules?.total ?? 0)} sub="Across enabled lists" />
        <MiniStat
          label="Engine"
          value={status?.engine === "adblock-rust" ? "adblock-rust" : "Built-in"}
          sub="Brave open-source matcher"
        />
        <MiniStat
          label="Auto-update"
          value="Every 24h"
          sub={
            rules?.last_updated
              ? `Last run ${timeAgo(Date.parse(rules.last_updated))}`
              : "Waiting for first run"
          }
        />
      </div>

      {lists.length === 0 ? (
        <Panel className="mt-4">
          <EmptyState
            icon="filter"
            title="Loading filter lists"
            description="The backend is preparing the subscriptions. This usually takes a moment."
          />
        </Panel>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
          {lists.map((list) => {
            const meta = getListMeta(list.name);
            const busy = pending.has(list.name);
            return (
              <Panel
                key={list.name}
                className={`relative overflow-hidden p-4 transition-colors ${
                  list.enabled ? "border-accent/20" : ""
                }`}
              >
                {list.enabled ? (
                  <span className="absolute inset-y-0 left-0 w-[2px] bg-accent/70" />
                ) : null}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13.5px] font-semibold text-zinc-100">{list.name}</span>
                      {meta.preset ? <Badge tone="accent">Preset</Badge> : <Badge tone="muted">Optional</Badge>}
                      {busy ? <Spinner className="size-3 text-zinc-500" /> : null}
                    </div>
                    <p className="mt-1.5 max-w-[42ch] text-[11.5px] leading-relaxed text-zinc-500">
                      {meta.description}
                    </p>
                  </div>
                  <Toggle
                    checked={list.enabled}
                    disabled={busy}
                    label={`Toggle ${list.name}`}
                    onChange={(next) => toggle(list, next)}
                  />
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.055] pt-3 text-[10.5px]">
                  <div className="flex items-center gap-3 text-zinc-500">
                    <span className="tabular">{formatNumber(list.count)} rules</span>
                    <span className="text-zinc-700">·</span>
                    <span>{list.updated_at ? `Updated ${formatDateTime(list.updated_at)}` : "Not downloaded yet"}</span>
                  </div>
                  {meta.homepage ? (
                    <a
                      href={meta.homepage}
                      target="_blank"
                      rel="noreferrer"
                      className="focus-ring inline-flex items-center gap-1 rounded text-zinc-600 transition-colors hover:text-zinc-300"
                    >
                      Source
                      <Icon name="external" className="size-3" />
                    </a>
                  ) : null}
                </div>
              </Panel>
            );
          })}
        </div>
      )}

      <Panel className="mt-4 p-4">
        <div className="flex items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-zinc-400">
            <Icon name="info" className="size-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[12.5px] font-semibold text-zinc-200">How updates work</div>
            <ul className="mt-2 flex flex-col gap-1.5 text-[11.5px] leading-relaxed text-zinc-500">
              <li className="flex gap-2">
                <span className="mt-1.5 size-1 shrink-0 rounded-full bg-zinc-600" />
                Every 24 hours the backend downloads each enabled list, validates it, and atomically swaps
                the adblock-rust rule set.
              </li>
              <li className="flex gap-2">
                <span className="mt-1.5 size-1 shrink-0 rounded-full bg-zinc-600" />
                If a download fails, the last cached copy stays active so protection never drops to zero.
              </li>
              <li className="flex gap-2">
                <span className="mt-1.5 size-1 shrink-0 rounded-full bg-zinc-600" />
                Lists are fetched directly from their publishers. No account, telemetry or cloud dependency
                is involved.
              </li>
            </ul>
          </div>
        </div>
      </Panel>
    </div>
  );
}

function MiniStat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <Panel className="p-4">
      <div className="label-eyebrow">{label}</div>
      <div className="mt-2 truncate text-[17px] font-semibold tracking-tight text-zinc-100">{value}</div>
      <div className="mt-1 truncate text-[10.5px] text-zinc-500">{sub}</div>
    </Panel>
  );
}
