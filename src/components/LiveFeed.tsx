import type { LogEntry } from "../lib/types";
import { formatClock, resourceTypeLabel } from "../lib/format";
import { getCategoryMeta } from "../lib/tracker-db";
import { CategoryBadge, EmptyState } from "./ui";
import { Icon } from "./Icon";

export function LiveFeed({
  entries,
  selectedId,
  onSelect,
  emptyLabel = "Listening for requests",
  emptyHint = "Enable the system proxy and browse the web. Blocked requests appear here in real time."
}: {
  entries: LogEntry[];
  selectedId?: number | null;
  onSelect: (entry: LogEntry) => void;
  emptyLabel?: string;
  emptyHint?: string;
}) {
  if (entries.length === 0) {
    return <EmptyState icon="activity" title={emptyLabel} description={emptyHint} />;
  }

  return (
    <div className="divide-y divide-white/[0.045]">
      {entries.map((entry) => {
        const meta = getCategoryMeta(entry.category);
        return (
          <button
            key={entry.id}
            onClick={() => onSelect(entry)}
            data-selected={selectedId === entry.id}
            className="feed-row flex w-full items-center gap-3 px-3 py-2.5 text-left focus:outline-none"
          >
            <div
              className="flex size-8 shrink-0 items-center justify-center rounded-lg border"
              style={{
                borderColor: `${meta.color}30`,
                backgroundColor: `${meta.color}12`,
                color: meta.color
              }}
            >
              <Icon name={meta.icon} className="size-4" />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-[12.5px] font-medium text-zinc-200">{entry.host}</span>
                <CategoryBadge category={entry.category} className="hidden shrink-0 sm:inline-flex" />
                {!entry.blocked ? (
                  <span className="shrink-0 rounded border border-white/[0.07] px-1 py-0.5 text-[9px] uppercase tracking-wide text-zinc-600">
                    allowed
                  </span>
                ) : null}
              </div>
              <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-zinc-500">
                <span className="truncate font-mono">{entry.path || "/"}</span>
                <span className="shrink-0 text-zinc-700">·</span>
                <span className="shrink-0">{resourceTypeLabel(entry.resource_type)}</span>
              </div>
            </div>

            <div className="hidden shrink-0 items-center gap-2 md:flex">
              {entry.rule ? (
                <span className="max-w-[180px] truncate rounded border border-white/[0.06] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[10px] text-zinc-500">
                  {entry.rule}
                </span>
              ) : null}
              <span className="tabular w-14 text-right text-[10px] text-zinc-600">
                {entry.time || formatClock(entry.ts)}
              </span>
            </div>

            <Icon
              name="chevronRight"
              className="size-3.5 shrink-0 text-zinc-700 md:hidden"
            />
          </button>
        );
      })}
    </div>
  );
}
