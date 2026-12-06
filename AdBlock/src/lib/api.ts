export const API_BASE = "http://127.0.0.1:8081";

export interface LogEntry {
  id: number;
  time: string;
  method: string;
  host: string;
  path: string;
  scheme: string;
  status: number;
  blocked: boolean;
  bytes: number;
  rule?: string;
}

export interface Stats {
  blocked: number;
  allowed: number;
  bytes: number;
  rules: number;
}

export interface FilterList {
  name: string;
  url: string;
  enabled: boolean;
  count: number;
}

export interface LogsResponse {
  last_id: number;
  entries: LogEntry[];
}

async function req<T>(path: string, init?: RequestInit): Promise<T | null> {
  try {
    const res = await fetch(`${API_BASE}${path}`, init);
    if (!res.ok) {
      return null;
    }
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export const api = {
  status: () => req<{ enabled: boolean; version: string; rules: number }>("/api/status"),
  stats: () => req<Stats>("/api/stats"),
  logs: (after: number) => req<LogsResponse>(`/api/logs?after=${after}`),
  toggle: (enabled: boolean, addr = "127.0.0.1:8080") =>
    req<{ enabled: boolean }>("/api/toggle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled, addr })
    }),
  rules: () => req<{ lists: FilterList[]; total: number }>("/api/rules"),
  toggleRule: (name: string, enabled: boolean) =>
    req<{ lists: FilterList[] }>("/api/rules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, enabled })
    }),
  updateRules: () => req<{ updating: boolean }>("/api/update", { method: "POST" }),
  installCA: () =>
    req<{ ok: boolean; error?: string }>("/api/install-ca", { method: "POST" }),
  setSysProxy: (enabled: boolean, addr = "127.0.0.1:8080") =>
    req<{ ok: boolean; error?: string }>("/api/sysproxy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled, addr })
    }),
  setAutoStart: (enabled: boolean) =>
    req<{ ok: boolean; error?: string }>("/api/autostart", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled })
    })
};
