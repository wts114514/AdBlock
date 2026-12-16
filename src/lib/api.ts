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

export interface Subscription {
  id: string;
  title: string;
  url: string;
  enabled: boolean;
  lastUpdated: string;
  ruleCount: number;
  isCustom: boolean;
}

export interface DedupStats {
  raw: number;
  unique: number;
  duplicates: number;
}

export interface SubscriptionsResponse {
  subscriptions: Subscription[];
  dedup: DedupStats;
  total: number;
}

export interface CosmeticRule {
  id: string;
  domain: string;
  selector: string;
  createdAt: string;
}

export interface Status {
  enabled: boolean;
  version: string;
  rules: number;
  mitm: boolean;
  caTrusted: boolean;
  mode: "system" | "tun";
  tunSupported: boolean;
  tunRunning: boolean;
  isAdmin: boolean;
  pickerArmed: boolean;
}

export interface PickerState {
  armed: boolean;
  mitm: boolean;
  caTrusted: boolean;
}

export interface TunState {
  supported: boolean;
  running: boolean;
  isAdmin: boolean;
  mode: string;
  error?: string;
}

export interface LogsResponse {
  last_id: number;
  entries: LogEntry[];
}

export interface Result<T> {
  ok: boolean;
  data?: T;
  error?: string;
  status: number;
}

async function call<T>(path: string, init?: RequestInit): Promise<Result<T>> {
  try {
    const res = await fetch(`${API_BASE}${path}`, init);
    const text = await res.text();
    const body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
    if (!res.ok) {
      const error = body && typeof body.error === "string" ? body.error : `HTTP ${res.status}`;
      return { ok: false, error, status: res.status, data: body as T };
    }
    return { ok: true, data: body as T, status: res.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), status: 0 };
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T | null> {
  const res = await call<T>(path, init);
  return res.ok ? (res.data ?? null) : null;
}

const json = (body: unknown, method = "POST"): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body)
});

export const api = {
  status: () => req<Status>("/api/status"),
  stats: () => req<Stats>("/api/stats"),
  logs: (after: number) => req<LogsResponse>(`/api/logs?after=${after}`),
  toggle: (enabled: boolean, addr = "127.0.0.1:8080") =>
    req<{ enabled: boolean }>("/api/toggle", json({ enabled, addr })),
  updateRules: () => req<{ updating: boolean }>("/api/update", { method: "POST" }),

  subscriptions: () => req<SubscriptionsResponse>("/api/subscriptions"),
  addSubscription: (title: string, url: string) =>
    call<{ ok: boolean; subscription?: Subscription }>("/api/subscriptions", json({ title, url })),
  updateSubscription: (id: string, patch: { enabled?: boolean; title?: string }) =>
    call<{ ok: boolean; subscription?: Subscription }>(
      `/api/subscriptions/${encodeURIComponent(id)}`,
      json(patch, "PUT")
    ),
  deleteSubscription: (id: string) =>
    call<{ ok: boolean }>(`/api/subscriptions/${encodeURIComponent(id)}`, { method: "DELETE" }),
  refreshSubscription: (id: string) =>
    call<{ ok: boolean; subscription?: Subscription }>(
      `/api/subscriptions/${encodeURIComponent(id)}/refresh`,
      { method: "POST" }
    ),

  cosmeticRules: () =>
    req<{ rules: CosmeticRule[]; mitm: boolean; caTrusted: boolean }>("/api/cosmetic-rules"),
  deleteCosmeticRule: (id: string) =>
    call<{ ok: boolean }>(`/api/cosmetic-rules/${encodeURIComponent(id)}`, { method: "DELETE" }),

  picker: (enabled: boolean) => call<PickerState>("/api/picker", json({ enabled })),
  pickerState: () => req<PickerState>("/api/picker"),
  tun: (enabled: boolean) => call<TunState>("/api/tun", json({ enabled })),
  tunState: () => req<TunState>("/api/tun"),

  installCA: () => call<{ ok: boolean; error?: string }>("/api/install-ca", { method: "POST" }),
  setSysProxy: (enabled: boolean, addr = "127.0.0.1:8080") =>
    req<{ ok: boolean; error?: string }>("/api/sysproxy", json({ enabled, addr })),
  setAutoStart: (enabled: boolean) =>
    req<{ ok: boolean; error?: string }>("/api/autostart", json({ enabled }))
};
