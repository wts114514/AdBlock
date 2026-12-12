import { useState } from "react";
import type { ReactNode } from "react";
import type { Status } from "../lib/types";
import { formatDateTime, formatNumber, timeAgo } from "../lib/format";
import { Badge, Button, DetailRow, Panel, Spinner, Toggle } from "../components/ui";
import { Icon } from "../components/Icon";

interface SettingsPageProps {
  status: Status | null;
  updating: boolean;
  onToggleProtection: (enabled: boolean) => Promise<void>;
  onSysProxy: (enabled: boolean) => Promise<boolean>;
  onAutoStart: (enabled: boolean) => Promise<boolean>;
  onUpdateRules: () => Promise<void>;
}

export function SettingsPage({
  status,
  updating,
  onToggleProtection,
  onSysProxy,
  onAutoStart,
  onUpdateRules
}: SettingsPageProps) {
  const [sysProxy, setSysProxy] = useState(false);
  const [autoStart, setAutoStart] = useState(false);
  const [sysBusy, setSysBusy] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);

  const enabled = status?.enabled ?? false;

  const changeSysProxy = async (next: boolean) => {
    setSysBusy(true);
    try {
      const ok = await onSysProxy(next);
      if (ok) setSysProxy(next);
    } finally {
      setSysBusy(false);
    }
  };

  const changeAutoStart = async (next: boolean) => {
    setAutoBusy(true);
    try {
      const ok = await onAutoStart(next);
      if (ok) setAutoStart(next);
    } finally {
      setAutoBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1100px] animate-fade-in">
      <div>
        <div className="label-eyebrow">Settings</div>
        <h1 className="mt-1 text-[22px] font-semibold tracking-tight text-zinc-100">
          System integration
        </h1>
        <p className="mt-1 text-[12.5px] text-zinc-500">
          Control how AdBlock attaches to this device and keep the engine up to date.
        </p>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[13px] font-semibold text-zinc-200">Protection</div>
              <div className="mt-0.5 text-[11px] text-zinc-500">
                Pause matching without stopping the proxy.
              </div>
            </div>
            <Toggle
              checked={enabled}
              label="Protection"
              onChange={(next) => void onToggleProtection(next)}
            />
          </div>
          <div className="mt-4 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
            <div className="flex items-center gap-2">
              <span
                className={`flex size-8 items-center justify-center rounded-lg ${
                  enabled ? "bg-accent/10 text-accent" : "bg-white/[0.04] text-zinc-500"
                }`}
              >
                <Icon name="shield" className="size-4" />
              </span>
              <div>
                <div className="text-[12px] font-medium text-zinc-200">
                  {enabled ? "Protection is on" : "Protection is paused"}
                </div>
                <div className="text-[10.5px] text-zinc-500">
                  {enabled
                    ? `${formatNumber(status?.rules ?? 0)} rules are actively matching requests.`
                    : "Requests pass through without being matched."}
                </div>
              </div>
            </div>
          </div>
          <div className="mt-3">
            <DetailRow label="Matching engine">
              <Badge tone={status?.engine === "adblock-rust" ? "accent" : "muted"}>
                {status?.engine === "adblock-rust" ? "adblock-rust" : "built-in"}
              </Badge>
            </DetailRow>
            <DetailRow label="HTTPS inspection">
              <span className="flex items-center gap-1.5">
                <span className={`size-1.5 rounded-full ${status?.mitm ? "bg-accent" : "bg-warn"}`} />
                {status?.mitm ? "Active" : "Paused — certificate not trusted"}
              </span>
            </DetailRow>
            <DetailRow label="Rule count">{formatNumber(status?.rules ?? 0)}</DetailRow>
          </div>
        </Panel>

        <Panel className="p-5">
          <div className="text-[13px] font-semibold text-zinc-200">System integration</div>
          <div className="mt-0.5 text-[11px] text-zinc-500">
            Route traffic from the operating system through the local proxy.
          </div>
          <div className="mt-4 flex flex-col gap-3">
            <SettingRow
              title="System proxy"
              description="Point HTTP and HTTPS traffic at 127.0.0.1:8080. Turning this off leaves other proxies untouched."
            >
              <div className="flex items-center gap-2">
                {sysBusy ? <Spinner className="size-3 text-zinc-500" /> : null}
                <Toggle checked={sysProxy} disabled={sysBusy} label="System proxy" onChange={changeSysProxy} />
              </div>
            </SettingRow>
            <SettingRow
              title="Launch at login"
              description="Start AdBlock in the background when you sign in to this device."
            >
              <div className="flex items-center gap-2">
                {autoBusy ? <Spinner className="size-3 text-zinc-500" /> : null}
                <Toggle checked={autoStart} disabled={autoBusy} label="Launch at login" onChange={changeAutoStart} />
              </div>
            </SettingRow>
          </div>
        </Panel>

        <Panel className="p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[13px] font-semibold text-zinc-200">Engine updates</div>
              <div className="mt-0.5 text-[11px] text-zinc-500">
                Presets refresh automatically every 24 hours.
              </div>
            </div>
            <Button size="sm" variant="secondary" onClick={onUpdateRules} disabled={updating}>
              {updating ? <Spinner className="size-3.5" /> : <Icon name="refresh" className="size-3.5" />}
              {updating ? "Updating" : "Update now"}
            </Button>
          </div>
          <div className="mt-3">
            <DetailRow label="Last successful update">
              {status?.lists_updated ? (
                <span>
                  {formatDateTime(status.lists_updated)} · {timeAgo(Date.parse(status.lists_updated))}
                </span>
              ) : (
                "Not run yet"
              )}
            </DetailRow>
            <DetailRow label="Schedule">Every 24 hours, in the background</DetailRow>
            <DetailRow label="Fallback">Cached lists stay active if a download fails</DetailRow>
          </div>
        </Panel>

        <Panel className="p-5">
          <div className="text-[13px] font-semibold text-zinc-200">About</div>
          <div className="mt-0.5 text-[11px] text-zinc-500">Local-first ad blocking for the desktop.</div>
          <div className="mt-3">
            <DetailRow label="Version">{status?.version ?? "1.0.0"}</DetailRow>
            <DetailRow label="Stack">Go proxy · Tauri shell · React UI</DetailRow>
            <DetailRow label="Matching">adblock-rust (MPL-2.0) by Brave</DetailRow>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              href="https://github.com/brave/adblock-rust"
              target="_blank"
              rel="noreferrer"
              className="focus-ring inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] px-2.5 py-1.5 text-[11px] text-zinc-400 transition-colors hover:bg-white/[0.05] hover:text-zinc-200"
            >
              adblock-rust
              <Icon name="external" className="size-3" />
            </a>
            <a
              href="https://github.com/Atomics-hub/privacy-browser"
              target="_blank"
              rel="noreferrer"
              className="focus-ring inline-flex items-center gap-1.5 rounded-lg border border-white/[0.09] px-2.5 py-1.5 text-[11px] text-zinc-400 transition-colors hover:bg-white/[0.05] hover:text-zinc-200"
            >
              privacy-browser
              <Icon name="external" className="size-3" />
            </a>
          </div>
        </Panel>
      </div>

      <Panel className="mt-4 p-4">
        <div className="flex items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-zinc-400">
            <Icon name="server" className="size-4" />
          </div>
          <div className="text-[11.5px] leading-relaxed text-zinc-500">
            <div className="text-[12.5px] font-semibold text-zinc-200">Everything stays on this device</div>
            <p className="mt-1">
              The proxy, the rule engine, the statistics and the certificate private key are local. AdBlock
              has no account system, no cloud sync and no telemetry. Filter lists are the only outbound
              requests, and they are fetched directly from their publishers.
            </p>
          </div>
        </div>
      </Panel>
    </div>
  );
}

function SettingRow({
  title,
  description,
  children
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2.5">
      <div className="min-w-0">
        <div className="text-[12px] font-medium text-zinc-200">{title}</div>
        <div className="mt-0.5 text-[10.5px] leading-relaxed text-zinc-500">{description}</div>
      </div>
      <div className="shrink-0 pt-0.5">{children}</div>
    </div>
  );
}
