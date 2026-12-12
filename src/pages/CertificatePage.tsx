import { useState } from "react";
import type { CAStatus, Status } from "../lib/types";
import { formatDate } from "../lib/format";
import { Badge, Button, ButtonLink, DetailRow, Panel, Spinner } from "../components/ui";
import { Icon } from "../components/Icon";
import { api } from "../lib/api";

interface CertificatePageProps {
  ca: CAStatus | null;
  status: Status | null;
  installing: boolean;
  onInstall: () => Promise<void>;
  onRecheck: () => void;
}

const guides: Record<
  string,
  { label: string; hint: string; steps: Array<{ text: string; code?: string }> }
> = {
  windows: {
    label: "Windows",
    hint: "Trusted Root store",
    steps: [
      { text: "Download the certificate with the button above." },
      { text: "Double-click AdBlock-CA.crt and choose Install Certificate." },
      { text: "Select Local Machine, then Next." },
      { text: "Choose Place all certificates in the following store." },
      { text: "Browse to Trusted Root Certification Authorities, then OK and Finish." },
      { text: "Restart the browser and press Re-check." }
    ]
  },
  darwin: {
    label: "macOS",
    hint: "System keychain",
    steps: [
      { text: "Open the downloaded AdBlock-CA.crt in Keychain Access." },
      { text: "Add it to the System keychain." },
      { text: "Double-click the certificate, open Trust, and set Secure Sockets Layer to Always Trust." },
      { text: "Or run the command below in Terminal.", code: "sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain AdBlock-CA.crt" },
      { text: "Restart the browser and press Re-check." }
    ]
  },
  linux: {
    label: "Linux",
    hint: "Debian / Ubuntu, Fedora and Firefox",
    steps: [
      { text: "Debian / Ubuntu: copy the certificate and refresh the store.", code: "sudo cp AdBlock-CA.crt /usr/local/share/ca-certificates/adblock-local-ca.crt\nsudo update-ca-certificates" },
      { text: "Fedora / RHEL: anchor the certificate and extract the bundle.", code: "sudo cp AdBlock-CA.crt /etc/pki/ca-trust/source/anchors/adblock-local-ca.crt\nsudo update-ca-trust extract" },
      { text: "Firefox keeps its own store: Settings → Privacy & Security → Certificates → View Certificates → Authorities → Import." },
      { text: "Restart the browser and press Re-check." }
    ]
  }
};

export function CertificatePage({
  ca,
  status,
  installing,
  onInstall,
  onRecheck
}: CertificatePageProps) {
  const [error, setError] = useState<string | null>(null);
  const trusted = ca?.trusted ?? false;
  const platform = ca?.platform ?? "windows";

  const install = async () => {
    setError(null);
    try {
      await onInstall();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Installation failed");
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1200px] animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="label-eyebrow">Root certificate</div>
          <h1 className="mt-1 text-[22px] font-semibold tracking-tight text-zinc-100">
            Trust the local proxy
          </h1>
          <p className="mt-1 text-[12.5px] text-zinc-500">
            HTTPS inspection needs a local certificate authority that only this device trusts.
          </p>
        </div>
        <Badge tone={trusted ? "accent" : "warn"}>
          <span className={`size-1.5 rounded-full ${trusted ? "bg-accent" : "bg-warn"}`} />
          {ca === null ? "Checking" : trusted ? "Trusted" : "Not trusted"}
        </Badge>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.85fr)]">
        <Panel className="relative overflow-hidden p-5">
          <div className="grid-backdrop pointer-events-none absolute inset-0 opacity-60" />
          <div className="relative flex flex-col gap-4 sm:flex-row sm:items-start">
            <div
              className={`flex size-14 shrink-0 items-center justify-center rounded-2xl border ${
                trusted
                  ? "border-accent/30 bg-accent/10 text-accent shadow-[0_0_40px_-12px_rgba(46,230,168,0.7)]"
                  : "border-warn/25 bg-warn/10 text-warn"
              }`}
            >
              <Icon name={trusted ? "shield" : "lock"} className="size-7" strokeWidth={1.6} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[16px] font-semibold tracking-tight text-zinc-100">
                {ca === null
                  ? "Checking certificate trust…"
                  : trusted
                    ? "HTTPS inspection is active"
                    : "The root certificate is not installed"}
              </div>
              <p className="mt-1.5 max-w-[60ch] text-[12px] leading-relaxed text-zinc-500">
                {ca === null
                  ? "The backend is checking whether the operating system trusts the AdBlock certificate authority."
                  : trusted
                    ? "The system trusts the local CA, so encrypted requests can be decrypted, matched against filter lists, and re-encrypted before they reach the browser."
                    : "Until the CA is trusted, AdBlock deliberately tunnels HTTPS without decrypting it. Pages keep working, but URL-level ad and tracker rules cannot be applied inside encrypted sites."}
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-2">
                <Button variant="primary" size="sm" onClick={install} disabled={installing || trusted}>
                  {installing ? <Spinner className="size-3.5" /> : <Icon name="download" className="size-3.5" />}
                  {installing ? "Installing…" : trusted ? "Already trusted" : "Install root certificate"}
                </Button>
                <ButtonLink href={api.certUrl()} size="sm" variant="secondary">
                  <Icon name="download" className="size-3.5" />
                  Download .crt
                </ButtonLink>
                <Button variant="ghost" size="sm" onClick={onRecheck}>
                  <Icon name="refresh" className="size-3.5" />
                  Re-check
                </Button>
              </div>

              {error ? (
                <div className="mt-3 flex items-start gap-2 rounded-lg border border-warn/25 bg-warn/[0.07] px-2.5 py-2 text-[11px] leading-relaxed text-warn">
                  <Icon name="alert" className="mt-0.5 size-3.5 shrink-0" />
                  <span>
                    {error} Follow the manual steps below, then press Re-check.
                  </span>
                </div>
              ) : null}
            </div>
          </div>

          <div className="relative mt-5 grid grid-cols-3 gap-2">
            <FlowStep index={1} label="Certificate generated" done />
            <FlowStep index={2} label="Installed in OS store" done={trusted} />
            <FlowStep index={3} label="HTTPS inspection" done={Boolean(status?.mitm)} />
          </div>
        </Panel>

        <Panel className="p-4">
          <div className="flex items-center justify-between">
            <div className="text-[13px] font-semibold text-zinc-200">Certificate details</div>
            <Icon name="lock" className="size-4 text-zinc-600" />
          </div>
          <div className="mt-2">
            <DetailRow label="Common name">{ca?.subject ?? "AdBlock Local MITM CA"}</DetailRow>
            <DetailRow label="SHA-256 fingerprint" mono>
              {ca?.sha256 ?? "—"}
            </DetailRow>
            <DetailRow label="Expires">{formatDate(ca?.not_after)}</DetailRow>
            <DetailRow label="Private key">
              Stored locally next to the certificate. Never share it.
            </DetailRow>
            <DetailRow label="HTTPS inspection">
              <span className="flex items-center gap-1.5">
                <span className={`size-1.5 rounded-full ${status?.mitm ? "bg-accent" : "bg-warn"}`} />
                {status?.mitm ? "Active" : "Paused until trusted"}
              </span>
            </DetailRow>
          </div>
        </Panel>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
        {["windows", "darwin", "linux"].map((key) => {
          const guide = guides[key];
          const current = platform === key;
          return (
            <Panel
              key={key}
              className={`p-4 ${current ? "border-accent/20" : ""}`}
            >
              <div className="flex items-center justify-between">
                <div className="text-[13px] font-semibold text-zinc-100">{guide.label}</div>
                {current ? <Badge tone="accent">This device</Badge> : <Badge tone="muted">Guide</Badge>}
              </div>
              <div className="mt-0.5 text-[10.5px] text-zinc-500">{guide.hint}</div>
              <ol className="mt-3 flex flex-col gap-2">
                {guide.steps.map((step, index) => (
                  <li key={index} className="flex gap-2 text-[11px] leading-relaxed text-zinc-400">
                    <span className="tabular mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-white/[0.09] text-[9px] text-zinc-500">
                      {index + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="block">{step.text}</span>
                      {step.code ? (
                        <code className="mt-1 block whitespace-pre-wrap break-all rounded-md border border-white/[0.07] bg-black/30 px-2 py-1 font-mono text-[10px] text-zinc-400">
                          {step.code}
                        </code>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ol>
            </Panel>
          );
        })}
      </div>

      <Panel className="mt-4 p-4">
        <div className="flex items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.03] text-zinc-400">
            <Icon name="alert" className="size-4" />
          </div>
          <div className="min-w-0 text-[11.5px] leading-relaxed text-zinc-500">
            <div className="text-[12.5px] font-semibold text-zinc-200">Only install this on devices you control</div>
            <p className="mt-1">
              A trusted root CA can sign certificates for any site. AdBlock keeps the private key on this
              machine and never uploads it, but you should remove the certificate before handing the device
              to someone else. Remove it from the same trust store you used above and delete the AdBlock data
              directory.
            </p>
          </div>
        </div>
      </Panel>
    </div>
  );
}

function FlowStep({ index, label, done }: { index: number; label: string; done: boolean }) {
  return (
    <div
      className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 ${
        done ? "border-accent/20 bg-accent/[0.06]" : "border-white/[0.07] bg-white/[0.02]"
      }`}
    >
      <span
        className={`flex size-5 shrink-0 items-center justify-center rounded-full border text-[9px] ${
          done
            ? "border-accent/40 bg-accent/15 text-accent"
            : "border-white/[0.1] text-zinc-600"
        }`}
      >
        {done ? <Icon name="check" className="size-3" strokeWidth={2.4} /> : index}
      </span>
      <span className={`truncate text-[10.5px] ${done ? "text-zinc-200" : "text-zinc-500"}`}>
        {label}
      </span>
    </div>
  );
}
