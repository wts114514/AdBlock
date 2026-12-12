import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "../lib/cn";
import { getCategoryMeta } from "../lib/tracker-db";
import { Icon, type IconName } from "./Icon";

export function Panel({
  className,
  children
}: {
  className?: string;
  children: ReactNode;
}) {
  return <div className={cn("panel", className)}>{children}</div>;
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "outline" | "danger";
type ButtonSize = "sm" | "md" | "icon";

const variantClass: Record<ButtonVariant, string> = {
  primary:
    "bg-accent text-ink-950 shadow-[0_8px_28px_-12px_rgba(46,230,168,0.65)] hover:bg-accent-soft active:bg-accent-dim",
  secondary:
    "border border-white/10 bg-white/[0.055] text-zinc-100 hover:bg-white/[0.09] active:bg-white/[0.11]",
  ghost: "text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100",
  outline: "border border-white/[0.14] text-zinc-200 hover:border-white/25 hover:bg-white/[0.05]",
  danger: "border border-danger/30 bg-danger/10 text-danger hover:bg-danger/[0.16]"
};

const sizeClass: Record<ButtonSize, string> = {
  sm: "h-8 gap-1.5 rounded-lg px-3 text-xs",
  md: "h-9 gap-2 rounded-lg px-4 text-[13px]",
  icon: "size-9 rounded-lg"
};

export function Button({
  variant = "secondary",
  size = "md",
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
}) {
  return (
    <button
      className={cn(
        "focus-ring inline-flex select-none items-center justify-center font-medium transition-colors disabled:pointer-events-none disabled:opacity-45",
        variantClass[variant],
        sizeClass[size],
        className
      )}
      {...props}
    >
      {children}
    </button>
  );
}

export function ButtonLink({
  href,
  variant = "secondary",
  size = "md",
  className,
  children
}: {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      download
      className={cn(
        "focus-ring inline-flex select-none items-center justify-center font-medium transition-colors",
        variantClass[variant],
        sizeClass[size],
        className
      )}
    >
      {children}
    </a>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "focus-ring relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors disabled:opacity-40",
        checked
          ? "border-accent/40 bg-accent/90 shadow-[0_0_18px_-4px_rgba(46,230,168,0.5)]"
          : "border-white/10 bg-white/[0.08]"
      )}
    >
      <span
        className={cn(
          "inline-block size-4 rounded-full bg-white shadow-sm transition-transform",
          checked ? "translate-x-6" : "translate-x-1"
        )}
      />
    </button>
  );
}

type BadgeTone = "default" | "accent" | "danger" | "warn" | "muted" | "info";

const badgeTone: Record<BadgeTone, string> = {
  default: "border-white/10 bg-white/[0.06] text-zinc-300",
  accent: "border-accent/25 bg-accent/10 text-accent",
  danger: "border-danger/25 bg-danger/10 text-danger",
  warn: "border-warn/25 bg-warn/10 text-warn",
  muted: "border-white/[0.06] bg-white/[0.03] text-zinc-500",
  info: "border-sky-400/25 bg-sky-400/10 text-sky-300"
};

export function Badge({
  tone = "default",
  className,
  children
}: {
  tone?: BadgeTone;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em]",
        badgeTone[tone],
        className
      )}
    >
      {children}
    </span>
  );
}

export function CategoryBadge({ category, className }: { category?: string; className?: string }) {
  const meta = getCategoryMeta(category);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.06em]",
        className
      )}
      style={{ backgroundColor: `${meta.color}18`, color: meta.color }}
    >
      <span className="size-1.5 rounded-full" style={{ backgroundColor: meta.color }} />
      {meta.short}
    </span>
  );
}

export function StatCard({
  label,
  value,
  sub,
  icon,
  tone,
  accent
}: {
  label: string;
  value: string;
  sub?: string;
  icon?: IconName;
  tone?: string;
  accent?: boolean;
}) {
  return (
    <div className="panel relative overflow-hidden p-4">
      {accent ? (
        <div className="pointer-events-none absolute -right-10 -top-12 size-32 rounded-full bg-accent/10 blur-2xl" />
      ) : null}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="label-eyebrow truncate">{label}</div>
          <div
            className={cn(
              "tabular mt-2 text-[26px] font-semibold leading-none tracking-tight",
              tone ?? "text-zinc-100"
            )}
          >
            {value}
          </div>
          {sub ? <div className="mt-1.5 truncate text-[11px] text-zinc-500">{sub}</div> : null}
        </div>
        {icon ? (
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-zinc-400">
            <Icon name={icon} className="size-4" />
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  size = "sm"
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  size?: "sm" | "md";
}) {
  return (
    <div className="inline-flex items-center gap-0.5 rounded-lg border border-white/[0.08] bg-white/[0.03] p-0.5">
      {options.map((option) => (
        <button
          key={option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "focus-ring rounded-md font-medium transition-colors",
            size === "sm" ? "h-7 px-2.5 text-[11px]" : "h-8 px-3 text-xs",
            value === option.value
              ? "bg-white/[0.1] text-zinc-100 shadow-sm"
              : "text-zinc-500 hover:text-zinc-300"
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={cn("size-4 animate-spin", className)}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.5" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export function EmptyState({
  icon = "shield",
  title,
  description,
  action
}: {
  icon?: IconName;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
      <div className="flex size-11 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.03] text-zinc-500">
        <Icon name={icon} className="size-5" />
      </div>
      <div className="space-y-1">
        <div className="text-sm font-medium text-zinc-300">{title}</div>
        {description ? <div className="max-w-sm text-xs leading-relaxed text-zinc-500">{description}</div> : null}
      </div>
      {action}
    </div>
  );
}

export function Progress({
  value,
  color = "#2ee6a8",
  className
}: {
  value: number;
  color?: string;
  className?: string;
}) {
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]", className)}>
      <div
        className="h-full rounded-full transition-[width] duration-500"
        style={{ width: `${Math.max(0, Math.min(100, value))}%`, backgroundColor: color }}
      />
    </div>
  );
}

export function DetailRow({
  label,
  children,
  mono
}: {
  label: string;
  children: ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1 border-b border-white/[0.055] py-2.5 last:border-0">
      <span className="text-[10px] font-semibold uppercase tracking-[0.1em] text-zinc-600">{label}</span>
      <div className={cn("break-all text-xs leading-relaxed text-zinc-300", mono && "font-mono text-[11px]")}>
        {children}
      </div>
    </div>
  );
}
