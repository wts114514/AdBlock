export type Category =
  | "Advertising"
  | "Analytics"
  | "Social"
  | "Fingerprinting"
  | "Cryptomining"
  | "Malware"
  | "Other";

export interface LogEntry {
  id: number;
  ts: number;
  time: string;
  method: string;
  host: string;
  path: string;
  url: string;
  scheme: string;
  status: number;
  blocked: boolean;
  bytes: number;
  rule?: string;
  category: Category;
  resource_type: string;
  source?: string;
}

export interface Stats {
  blocked: number;
  allowed: number;
  bytes: number;
  rules: number;
}

export interface Status {
  enabled: boolean;
  mitm: boolean;
  version: string;
  rules: number;
  engine: "adblock-rust" | "builtin";
  lists_updated?: string;
  updating: boolean;
}

export interface FilterList {
  name: string;
  url: string;
  enabled: boolean;
  count: number;
  updated_at?: string;
}

export interface LogsResponse {
  last_id: number;
  entries: LogEntry[];
}

export interface DomainStat {
  domain: string;
  count: number;
  category: Category;
  last_seen: number;
  sample_url: string;
  rule: string;
  resource_type: string;
}

export interface TimelinePoint {
  t: number;
  blocked: number;
  allowed: number;
}

export interface Analysis {
  total_blocked: number;
  total_allowed: number;
  unique_domains: number;
  by_category: Partial<Record<Category, number>>;
  top_domains: DomainStat[];
  timeline: TimelinePoint[];
  window_minutes: number;
}

export interface CAStatus {
  trusted: boolean;
  mitm: boolean;
  subject: string;
  sha256: string;
  not_after: string;
  cert_path: string;
  platform: string;
}

export interface RulesResponse {
  lists: FilterList[];
  total: number;
  last_updated?: string;
}
