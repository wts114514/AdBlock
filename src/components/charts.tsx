import type { TimelinePoint } from "../lib/types";
import { formatClock } from "../lib/format";

export function TrafficChart({ points }: { points: TimelinePoint[] }) {
  const w = 760;
  const h = 188;
  const pad = { top: 14, right: 10, bottom: 22, left: 10 };
  const innerW = w - pad.left - pad.right;
  const innerH = h - pad.top - pad.bottom;
  const n = Math.max(2, points.length);
  const max = Math.max(1, ...points.map((p) => Math.max(p.blocked, p.allowed)));

  const x = (i: number) => pad.left + (i / (n - 1)) * innerW;
  const y = (v: number) => pad.top + (1 - v / max) * innerH;
  const line = (key: "blocked" | "allowed") =>
    points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(2)},${y(p[key]).toFixed(2)}`).join(" ");
  const area = (key: "blocked" | "allowed") =>
    `${line(key)} L${x(n - 1).toFixed(2)},${(pad.top + innerH).toFixed(2)} L${pad.left},${(
      pad.top + innerH
    ).toFixed(2)} Z`;

  const grid = [0, 0.33, 0.66, 1].map((f) => pad.top + f * innerH);
  const first = points[0];
  const last = points[points.length - 1];

  return (
    <div className="w-full">
      <div className="mb-2 flex items-center justify-between text-[11px] text-zinc-500">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-accent" /> Blocked
          </span>
          <span className="flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-sky-400/70" /> Allowed
          </span>
        </div>
        <span className="tabular">
          {first && last ? `${formatClock(first.t)} – ${formatClock(last.t)}` : "No traffic yet"}
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-44 w-full" preserveAspectRatio="none" role="img">
        <defs>
          <linearGradient id="blockedFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2ee6a8" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#2ee6a8" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="allowedFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#60a5fa" stopOpacity="0.12" />
            <stop offset="100%" stopColor="#60a5fa" stopOpacity="0" />
          </linearGradient>
        </defs>

        {grid.map((gy, i) => (
          <line
            key={i}
            x1={pad.left}
            x2={w - pad.right}
            y1={gy}
            y2={gy}
            stroke="rgba(255,255,255,0.055)"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        ))}

        {points.length > 1 ? (
          <>
            <path d={area("allowed")} fill="url(#allowedFill)" />
            <path d={area("blocked")} fill="url(#blockedFill)" />
            <path
              d={line("allowed")}
              fill="none"
              stroke="#60a5fa"
              strokeOpacity="0.65"
              strokeWidth="1.6"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={line("blocked")}
              fill="none"
              stroke="#2ee6a8"
              strokeWidth="2"
              vectorEffect="non-scaling-stroke"
            />
            {points.map((p, i) => (
              <g key={p.t}>
                <circle cx={x(i)} cy={y(p.blocked)} r="7" fill="transparent">
                  <title>{`${formatClock(p.t)} · ${p.blocked} blocked · ${p.allowed} allowed`}</title>
                </circle>
              </g>
            ))}
          </>
        ) : (
          <line
            x1={pad.left}
            x2={w - pad.right}
            y1={pad.top + innerH}
            y2={pad.top + innerH}
            stroke="rgba(255,255,255,0.12)"
            strokeDasharray="4 6"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
    </div>
  );
}

export function DonutChart({
  data,
  centerLabel,
  centerValue
}: {
  data: Array<{ label: string; value: number; color: string }>;
  centerLabel: string;
  centerValue: string;
}) {
  const total = data.reduce((sum, d) => sum + d.value, 0);
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="flex items-center gap-5">
      <div className="relative size-36 shrink-0">
        <svg viewBox="0 0 140 140" className="size-full -rotate-90">
          <circle cx="70" cy="70" r={radius} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="14" />
          {total > 0 &&
            data.map((d) => {
              const fraction = d.value / total;
              const dash = fraction * circumference;
              const segment = (
                <circle
                  key={d.label}
                  cx="70"
                  cy="70"
                  r={radius}
                  fill="none"
                  stroke={d.color}
                  strokeWidth="14"
                  strokeLinecap="butt"
                  strokeDasharray={`${Math.max(0, dash - 2)} ${circumference}`}
                  strokeDashoffset={-offset}
                />
              );
              offset += dash;
              return segment;
            })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <div className="text-[10px] uppercase tracking-[0.14em] text-zinc-500">{centerLabel}</div>
          <div className="tabular text-xl font-semibold text-zinc-100">{centerValue}</div>
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {data.length === 0 ? (
          <div className="text-xs text-zinc-500">No blocked requests yet.</div>
        ) : (
          data.map((d) => (
            <div key={d.label} className="flex items-center gap-2 text-xs">
              <span className="size-2 shrink-0 rounded-sm" style={{ backgroundColor: d.color }} />
              <span className="min-w-0 flex-1 truncate text-zinc-400">{d.label}</span>
              <span className="tabular text-zinc-300">{d.value.toLocaleString()}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
