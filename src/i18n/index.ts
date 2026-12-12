import i18n from "i18next";
import LanguageDetector from "i18next-browser-languagedetector";
import { initReactI18next } from "react-i18next";

import enUS from "./locales/en-US.json";
import zhCN from "./locales/zh-CN.json";
import { getSystemLocale } from "../lib/platform";

export const SUPPORTED_LOCALES = ["zh-CN", "en-US"] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export type LocalePreference = "system" | SupportedLocale;

const STORAGE_KEY = "adblock.locale";

export function normalizeLocale(value?: string | null): SupportedLocale {
  if (!value) return "en-US";
  return value.toLowerCase().startsWith("zh") ? "zh-CN" : "en-US";
}

/** The raw preference: "system" unless the user picked a language. */
export function getLocalePreference(): LocalePreference {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === "zh-CN" || saved === "en-US" || saved === "system") {
    return saved;
  }
  return "system";
}

function detectBrowserLocale(): string {
  const detector = new LanguageDetector();
  detector.init({ order: ["navigator", "htmlTag"], caches: [] });
  const detected = detector.detect();
  const first = Array.isArray(detected) ? detected[0] : detected;
  return first || (typeof navigator !== "undefined" ? navigator.language : "en-US");
}

/**
 * Initializes i18next. Called before the first render so the UI never flashes
 * the wrong language. Detection order: manual choice → OS locale → browser.
 */
export async function bootstrapI18n(): Promise<void> {
  const preference = getLocalePreference();
  const systemLocale = await getSystemLocale();
  const detected = normalizeLocale(
    preference === "system" ? systemLocale || detectBrowserLocale() : preference
  );

  await i18n.use(initReactI18next).init({
    resources: {
      "en-US": { translation: enUS },
      "zh-CN": { translation: zhCN },
    },
    lng: detected,
    fallbackLng: "en-US",
    supportedLngs: [...SUPPORTED_LOCALES],
    interpolation: { escapeValue: false },
    returnNull: false,
  });

  document.documentElement.lang = detected;
  i18n.on("languageChanged", (lng) => {
    document.documentElement.lang = lng;
  });
}

/** Applies a language preference and persists manual choices. */
export async function applyLocalePreference(
  preference: LocalePreference
): Promise<SupportedLocale> {
  let next: SupportedLocale;
  if (preference === "system") {
    localStorage.removeItem(STORAGE_KEY);
    next = normalizeLocale(await getSystemLocale());
  } else {
    localStorage.setItem(STORAGE_KEY, preference);
    next = preference;
  }
  await i18n.changeLanguage(next);
  return next;
}

/** Locale the app is currently rendering in. */
export function activeLocale(): SupportedLocale {
  return normalizeLocale(i18n.resolvedLanguage || i18n.language);
}

export default i18n;
