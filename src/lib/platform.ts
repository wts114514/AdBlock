import { invoke } from "@tauri-apps/api/core";

/** True when running inside the Tauri webview (desktop or mobile). */
export const isTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export type Platform = "android" | "windows" | "macos" | "linux" | "web";

export function detectPlatform(): Platform {
  if (typeof navigator === "undefined") return "web";
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) return "android";
  if (/Windows/i.test(ua)) return "windows";
  if (/Macintosh|Mac OS X/i.test(ua)) return "macos";
  if (/Linux|X11/i.test(ua)) return "linux";
  return "web";
}

export const currentPlatform: Platform = detectPlatform();
export const isAndroid = currentPlatform === "android";

/**
 * Returns the operating system locale, preferring the Tauri command so the
 * detected language matches the OS rather than the webview's setting.
 */
export async function getSystemLocale(): Promise<string> {
  if (isTauri) {
    try {
      return await invoke<string>("system_locale");
    } catch {
      // Fall through to the browser value when the command is unavailable.
    }
  }
  if (typeof navigator !== "undefined" && navigator.language) {
    return navigator.language;
  }
  return "en-US";
}
