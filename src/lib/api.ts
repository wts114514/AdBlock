import type {
  Analysis,
  CAStatus,
  LogsResponse,
  RulesResponse,
  Stats,
  Status
} from "./types";

export const API_BASE = import.meta.env.DEV ? "" : "http://127.0.0.1:8081";

async function req<T>(path: string, init?: RequestInit): Promise<T | null> {
  try {
    const res = await fetch(`${API_BASE}${path}`, init);
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function postJSON<T>(path: string, body?: unknown): Promise<T | null> {
  return req<T>(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

export const api = {
  status: () => req<Status>("/api/status"),
  stats: () => req<Stats>("/api/stats"),
  logs: (after: number) => req<LogsResponse>(`/api/logs?after=${after}`),
  analysis: (minutes = 30) => req<Analysis>(`/api/analysis?minutes=${minutes}`),
  toggle: (enabled: boolean, addr = "127.0.0.1:8080") =>
    postJSON<{ enabled: boolean; error?: string }>("/api/toggle", { enabled, addr }),
  rules: () => req<RulesResponse>("/api/rules"),
  toggleRule: (name: string, enabled: boolean) =>
    postJSON<RulesResponse>("/api/rules", { name, enabled }),
  updateRules: () => postJSON<{ updating: boolean }>("/api/update"),
  caStatus: () => req<CAStatus>("/api/ca-status"),
  installCA: () => postJSON<{ ok: boolean; trusted?: boolean; error?: string }>("/api/install-ca"),
  setSysProxy: (enabled: boolean, addr = "127.0.0.1:8080") =>
    postJSON<{ ok: boolean; error?: string }>("/api/sysproxy", { enabled, addr }),
  setAutoStart: (enabled: boolean) =>
    postJSON<{ ok: boolean; error?: string }>("/api/autostart", { enabled }),
  certUrl: () => `${API_BASE}/api/cert`
};

export type { Analysis, CAStatus, FilterList, LogEntry, RulesResponse, Stats, Status } from "./types";
