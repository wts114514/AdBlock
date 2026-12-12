import { useState } from "react";
import type { Category } from "../lib/types";
import { formatClock, resourceTypeLabel, timeAgo } from "../lib/format";
import { getCategoryMeta, getTrackerProfile, riskColor, riskLabel } from "../lib/tracker-db";
import { Badge, CategoryBadge, DetailRow } from "./ui";
import { Icon } from "./Icon";

export interface DetailTarget {
  host: string;
  category: Category;
  url: string;
  rule?: string;
  resource_type?: string;
  source?: string;
  ts?: number;
  status?: number;
  method?: string;
  blocked?: boolean;
}

export function RequestDetail({
  target,
  onClose
}: {
  target: DetailTarget | null;
  onClose?: () => void;
}) {
  const [copied, setCopied] = useState(false);

  if (!target) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="flex size-11 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.03] text-zinc-500">
          <Icon name="search" className="size-5" />
        </div>
        <div className="space-y-1">
          <div className="text-sm font-medium text-zinc-300">Select a request</div>
          <div className="max-w-[220px] text-xs leading-relaxed text-zinc-500">
            Pick any entry in the feed to see the URL, the exact rule that matched, and who is behind it.
          </div>
        </div>
      </div>
    );
  }

  const meta = getCategoryMeta(target.category);
  const profile = getTrackerProfile(target.host);
  const risk = profile?.risk ?? "medium";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(target.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-start justify-between gap-3 border-b border-white/[0.07] px-4 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="size-2 rounded-full" style={{ backgroundColor: meta.color }} />
            <span className="truncate text-sm font-semibold text-zinc-100">{target.host}</span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <CategoryBadge category={target.category} />
            {target.blocked === false ? (
              <Badge tone="muted">Allowed</Badge>
            ) : (
              <Badge tone="danger">Blocked</Badge>
            )}
            {target.resource_type ? (
              <Badge tone="muted">{resourceTypeLabel(target.resource_type)}</Badge>
            ) : null}
          </div>
        </div>
        {onClose ? (
          <button
            onClick={onClose}
            className="focus-ring rounded-md p-1 text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-200"
            aria-label="Close details"
          >
            <Icon name="x" className="size-4" />
          </button>
        ) : null}
      </div>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {profile ? (
          <div className="mb-3 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-[13px] font-semibold text-zinc-100">{profile.name}</div>
                <div className="mt-0.5 truncate text-[11px] text-zinc-500">{profile.owner}</div>
              </div>
              <span
                className="shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em]"
                style={{ backgroundColor: `${riskColor[risk]}18`, color: riskColor[risk] }}
              >
                {riskLabel[risk]}
              </span>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-zinc-400">{profile.description}</p>
            <div className="mt-2.5">
              <div className="label-eyebrow">Data collected</div>
              <div className="mt-1.5 flex flex-wrap gap-1">
                {profile.dataCollected.map((item) => (
                  <span
                    key={item}
                    className="rounded-md border border-white/[0.07] bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-zinc-400"
                  >
                    {item}
                  </span>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="mb-3 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
            <div className="flex items-center gap-2">
              <Icon name={meta.icon} className="size-4" />
              <div className="text-[13px] font-semibold text-zinc-200">{meta.label}</div>
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-zinc-400">{meta.whatItMeans}</p>
          </div>
        )}

        <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-1">
          <DetailRow label="Request URL">
            <div className="flex items-start gap-2">
              <span className="min-w-0 flex-1 font-mono text-[11px] text-zinc-300">{target.url}</span>
              <button
                onClick={copy}
                className="focus-ring shrink-0 rounded-md p-1 text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-200"
                aria-label="Copy URL"
                title={copied ? "Copied" : "Copy URL"}
              >
                <Icon name={copied ? "check" : "copy"} className="size-3.5" />
              </button>
            </div>
          </DetailRow>
          <DetailRow label="Matched rule" mono>
            {target.rule ? target.rule : "No rule text available"}
          </DetailRow>
          {target.source ? <DetailRow label="Initiated by">{target.source}</DetailRow> : null}
          <DetailRow label="Category">
            <span className="flex items-center gap-1.5">
              <span className="size-1.5 rounded-full" style={{ backgroundColor: meta.color }} />
              {meta.description}
            </span>
          </DetailRow>
          <DetailRow label="Resource type">
            {resourceTypeLabel(target.resource_type ?? "other")}
          </DetailRow>
          {target.method ? (
            <DetailRow label="Method / status">
              <span className="font-mono text-[11px]">
                {target.method}
                {typeof target.status === "number" && target.status > 0 ? ` · ${target.status}` : ""}
              </span>
            </DetailRow>
          ) : null}
          {target.ts ? (
            <DetailRow label="Seen">
              {formatClock(target.ts)} · {timeAgo(target.ts)}
            </DetailRow>
          ) : null}
        </div>

        <div className="mt-3 flex items-start gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2 text-[10px] leading-relaxed text-zinc-500">
          <Icon name="info" className="mt-0.5 size-3.5 shrink-0" />
          <span>
            Blocking happens locally on this device. URLs and rules never leave your machine.
          </span>
        </div>
      </div>
    </div>
  );
}
