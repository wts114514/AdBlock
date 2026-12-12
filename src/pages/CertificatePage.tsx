import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { API_BASE, api, type CAInfo } from "../lib/api";
import { currentPlatform, isAndroid, type Platform } from "../lib/platform";

interface Props {
  onNotice: (message: string) => void;
}

export default function CertificatePage({ onNotice }: Props) {
  const { t } = useTranslation();
  const [info, setInfo] = useState<CAInfo | null>(null);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    let active = true;
    api.caInfo().then((res) => {
      if (active) setInfo(res);
    });
    return () => {
      active = false;
    };
  }, []);

  const install = async () => {
    setInstalling(true);
    const res = await api.installCA();
    setInstalling(false);
    if (res?.ok) {
      onNotice(t("notices.caInstalled"));
      return;
    }
    if (res) {
      onNotice(
        t(`errors.${res.code ?? "ca_install_failed"}`, { error: res.error ?? "" })
      );
      return;
    }
    onNotice(t("notices.caInstallFailed", { error: t("app.connecting") }));
  };

  const guides: { key: Platform; title: string; steps: string[] }[] = [
    {
      key: "windows",
      title: t("certificate.windows.title"),
      steps: t("certificate.windows.steps", { returnObjects: true }) as unknown as string[],
    },
    {
      key: "macos",
      title: t("certificate.macos.title"),
      steps: t("certificate.macos.steps", { returnObjects: true }) as unknown as string[],
    },
    {
      key: "linux",
      title: t("certificate.linux.title"),
      steps: t("certificate.linux.steps", { returnObjects: true }) as unknown as string[],
    },
    {
      key: "android",
      title: t("certificate.android.title"),
      steps: t("certificate.android.steps", { returnObjects: true }) as unknown as string[],
    },
  ];

  const ordered = isAndroid
    ? [...guides.filter((g) => g.key === "android"), ...guides.filter((g) => g.key !== "android")]
    : guides;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-zinc-100">{t("certificate.title")}</h1>
        <p className="text-xs text-zinc-500">{t("certificate.subtitle")}</p>
      </div>

      <div className="rounded-xl border border-white/5 bg-ink-900/60 p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-base font-semibold text-zinc-100">{t("certificate.cardTitle")}</div>
            <p className="mt-1 max-w-xl text-xs text-zinc-500">{t("certificate.cardDesc")}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a
              href={`${API_BASE}/api/cert`}
              className="rounded-lg bg-accent px-3 py-2 text-sm font-medium text-ink-950 hover:bg-emerald-400"
            >
              {t("certificate.download")}
            </a>
            {!isAndroid ? (
              <button
                onClick={install}
                disabled={installing}
                className="rounded-lg border border-white/10 px-3 py-2 text-sm text-zinc-300 hover:bg-white/5 disabled:opacity-60"
              >
                {installing ? t("certificate.installing") : t("certificate.install")}
              </button>
            ) : null}
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-3 border-t border-white/5 pt-4 text-sm md:grid-cols-2">
          <div>
            <div className="text-xs uppercase tracking-wider text-zinc-500">
              {t("certificate.subject")}
            </div>
            <div className="mt-1 font-mono text-xs text-zinc-300">
              {info?.subject ?? t("common.notAvailable")}
            </div>
          </div>
          <div>
            <div className="text-xs uppercase tracking-wider text-zinc-500">
              {t("certificate.expires")}
            </div>
            <div className="mt-1 font-mono text-xs text-zinc-300">
              {info?.not_after
                ? new Date(info.not_after).toLocaleDateString()
                : t("common.notAvailable")}
            </div>
          </div>
          <div className="md:col-span-2">
            <div className="text-xs uppercase tracking-wider text-zinc-500">
              {t("certificate.fingerprint")}
            </div>
            <div className="mt-1 break-all font-mono text-xs text-zinc-400">
              {info?.sha256 ?? t("common.notAvailable")}
            </div>
          </div>
          <div className="md:col-span-2">
            <div className="text-xs uppercase tracking-wider text-zinc-500">
              {t("certificate.location")}
            </div>
            <div className="mt-1 break-all font-mono text-xs text-zinc-500">
              {info?.cert_path ?? t("common.notAvailable")}
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-5">
        <div className="text-sm font-semibold text-amber-200">
          {t("certificate.android.warningTitle")}
        </div>
        <p className="mt-1 text-xs leading-relaxed text-zinc-400">
          {t("certificate.android.warning")}
        </p>
      </div>

      <div>
        <div className="mb-2 text-sm font-medium text-zinc-300">{t("certificate.steps")}</div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {ordered.map((guide) => (
            <div
              key={guide.key}
              className={`rounded-xl border p-4 ${
                currentPlatform === guide.key
                  ? "border-accent/40 bg-accent/5"
                  : "border-white/5 bg-ink-900/60"
              }`}
            >
              <div className="text-sm font-semibold text-zinc-200">{guide.title}</div>
              <ol className="mt-2 list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-zinc-400">
                {guide.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-red-500/20 bg-red-500/5 p-4">
        <div className="text-sm font-medium text-red-300">{t("certificate.securityTitle")}</div>
        <p className="mt-1 text-xs leading-relaxed text-zinc-400">{t("certificate.securityBody")}</p>
      </div>
    </div>
  );
}
