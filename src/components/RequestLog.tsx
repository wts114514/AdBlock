import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { LogEntry } from "../lib/api";

function methodColor(method: string): string {
  switch (method) {
    case "GET":
      return "text-sky-400";
    case "POST":
      return "text-violet-400";
    case "CONNECT":
      return "text-amber-400";
    default:
      return "text-zinc-400";
  }
}

export default function RequestLog({ logs }: { logs: LogEntry[] }) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);

  useEffect(() => {
    if (autoScroll && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [logs, autoScroll]);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    setAutoScroll(atBottom);
  };

  const blocked = logs.filter((l) => l.blocked).length;

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <div className="text-sm font-medium text-zinc-300">
          {t("dashboard.live")}
          <span className="ml-2 text-xs text-zinc-500">
            {t("dashboard.liveSummary", { shown: logs.length, blocked })}
          </span>
        </div>
        <label className="flex items-center gap-1.5 text-xs text-zinc-500">
          <input
            type="checkbox"
            checked={autoScroll}
            onChange={(e) => setAutoScroll(e.target.checked)}
            className="accent-accent"
          />
          {t("dashboard.autoScroll")}
        </label>
      </div>
      <div
        ref={scrollRef}
        onScroll={onScroll}
        className="scroll-thin h-[420px] overflow-y-auto rounded-lg border border-white/5 bg-ink-950/60 font-mono text-xs"
      >
        {logs.length === 0 ? (
          <div className="flex h-full items-center justify-center text-zinc-600">
            {t("dashboard.empty")}
          </div>
        ) : (
          <table className="w-full border-collapse">
            <tbody>
              {logs.map((e) => (
                <tr
                  key={e.id}
                  className={`border-b border-white/5 ${e.blocked ? "bg-red-500/5" : ""}`}
                >
                  <td className="whitespace-nowrap px-2 py-1 text-zinc-600">{e.time}</td>
                  <td className={`whitespace-nowrap px-2 py-1 font-semibold ${methodColor(e.method)}`}>
                    {e.method}
                  </td>
                  <td className="px-2 py-1">
                    <span className={e.blocked ? "text-red-400" : "text-zinc-200"}>{e.host}</span>
                    <span className="text-zinc-600"> {e.path}</span>
                  </td>
                  <td className="whitespace-nowrap px-2 py-1 text-right">
                    {e.blocked ? (
                      <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-red-300">
                        {t("common.blocked")}
                      </span>
                    ) : (
                      <span className="text-zinc-500">{e.status || "—"}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
