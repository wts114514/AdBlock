import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  applyLocalePreference,
  getLocalePreference,
  normalizeLocale,
  type LocalePreference,
} from "../i18n";
import { currentPlatform, getSystemLocale } from "../lib/platform";
import { API_BASE } from "../lib/api";

interface Props {
  version: string;
  rules: number;
}

const platformNames: Record<string, string> = {
  android: "Android",
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
  web: "Web",
};

export default function SettingsPage({ version, rules }: Props) {
  const { t } = useTranslation();
  const [preference, setPreference] = useState<LocalePreference>(getLocalePreference());
  const [systemLocale, setSystemLocale] = useState<"zh-CN" | "en-US">("en-US");

  useEffect(() => {
    let active = true;
    getSystemLocale().then((value) => {
      if (active) setSystemLocale(normalizeLocale(value));
    });
    return () => {
      active = false;
    };
  }, []);

  const changeLanguage = async (value: string) => {
    const next = value as LocalePreference;
    await applyLocalePreference(next);
    setPreference(next);
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-zinc-100">{t("settings.title")}</h1>
        <p className="text-xs text-zinc-500">{t("settings.subtitle")}</p>
      </div>

      <div className="rounded-xl border border-white/5 bg-ink-900/60 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-sm font-medium text-zinc-200">{t("settings.language")}</div>
            <p className="mt-0.5 text-xs text-zinc-500">{t("settings.languageDesc")}</p>
          </div>
          <select
            value={preference}
            onChange={(e) => changeLanguage(e.target.value)}
            className="rounded-lg border border-white/10 bg-ink-950 px-3 py-2 text-sm text-zinc-200 outline-none focus:border-accent/60"
          >
            <option value="system">
              {t("settings.system", {
                language: systemLocale === "zh-CN" ? t("settings.chinese") : t("settings.english"),
              })}
            </option>
            <option value="zh-CN">{t("settings.chinese")}</option>
            <option value="en-US">{t("settings.english")}</option>
          </select>
        </div>
      </div>

      <div className="rounded-xl border border-white/5 bg-ink-900/60 p-5">
        <div className="text-sm font-medium text-zinc-200">{t("settings.application")}</div>
        <dl className="mt-3 space-y-2 text-sm">
          <div className="flex items-center justify-between gap-4">
            <dt className="text-zinc-500">{t("settings.platform")}</dt>
            <dd className="text-zinc-300">{platformNames[currentPlatform] ?? currentPlatform}</dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt className="text-zinc-500">{t("settings.version")}</dt>
            <dd className="font-mono text-zinc-300">{version}</dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt className="text-zinc-500">{t("settings.rules")}</dt>
            <dd className="font-mono text-zinc-300">{rules.toLocaleString()}</dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt className="text-zinc-500">{t("settings.engine")}</dt>
            <dd className="text-zinc-300">{t("settings.engineBuiltin")}</dd>
          </div>
          <div className="flex items-center justify-between gap-4">
            <dt className="text-zinc-500">{t("settings.api")}</dt>
            <dd className="font-mono text-zinc-400">{API_BASE}</dd>
          </div>
        </dl>
      </div>

      <div className="rounded-xl border border-white/5 bg-ink-900/60 p-5">
        <div className="text-sm font-medium text-zinc-200">{t("settings.about")}</div>
        <p className="mt-1 text-xs leading-relaxed text-zinc-500">{t("settings.aboutDesc")}</p>
        <a
          href="https://github.com/wts114514/AdBlock"
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-block text-xs text-accent hover:underline"
        >
          {t("settings.source")} ↗
        </a>
      </div>
    </div>
  );
}
