import { useEffect, useState } from "react";
import { api, type CosmeticRule, type DedupStats, type Subscription } from "../lib/api";
import { useI18n } from "../lib/i18n";

function Badge({ children, tone }: { children: React.ReactNode; tone: "builtin" | "custom" }) {
  const cls =
    tone === "builtin"
      ? "border-white/10 bg-white/5 text-zinc-400"
      : "border-accent/30 bg-accent/10 text-accent";
  return (
    <span className={`rounded border px-1.5 py-0.5 text-[10px] uppercase tracking-wider ${cls}`}>
      {children}
    </span>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-white/5 bg-ink-900/60 p-4">
      <div className="text-xs uppercase tracking-wider text-zinc-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${tone ?? "text-zinc-100"}`}>{value}</div>
    </div>
  );
}

export default function Rules() {
  const { t } = useI18n();
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [dedup, setDedup] = useState<DedupStats>({ raw: 0, unique: 0, duplicates: 0 });
  const [cosmetic, setCosmetic] = useState<CosmeticRule[]>([]);
  const [updating, setUpdating] = useState(false);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);

  const load = async () => {
    const res = await api.subscriptions();
    if (res) {
      setSubs(res.subscriptions);
      setDedup(res.dedup ?? { raw: 0, unique: 0, duplicates: 0 });
      setLoaded(true);
    }
    const rules = await api.cosmeticRules();
    if (rules) setCosmetic(rules.rules);
  };

  useEffect(() => {
    load();
    const id = window.setInterval(load, 5000);
    return () => window.clearInterval(id);
  }, []);

  const updateAll = async () => {
    setUpdating(true);
    await api.updateRules();
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      await load();
    }
    setUpdating(false);
  };

  const toggle = async (sub: Subscription) => {
    setBusyId(sub.id);
    const res = await api.updateSubscription(sub.id, { enabled: !sub.enabled });
    if (!res.ok) setRowError((prev) => ({ ...prev, [sub.id]: res.error ?? "error" }));
    else setRowError((prev) => ({ ...prev, [sub.id]: "" }));
    await load();
    setBusyId(null);
  };

  const refresh = async (sub: Subscription) => {
    setBusyId(sub.id);
    const res = await api.refreshSubscription(sub.id);
    if (!res.ok) setRowError((prev) => ({ ...prev, [sub.id]: res.error ?? "error" }));
    else setRowError((prev) => ({ ...prev, [sub.id]: "" }));
    await load();
    setBusyId(null);
  };

  const remove = async (sub: Subscription) => {
    if (!window.confirm(t("deleteConfirm"))) return;
    const res = await api.deleteSubscription(sub.id);
    if (!res.ok) setRowError((prev) => ({ ...prev, [sub.id]: res.error ?? "error" }));
    await load();
  };

  const saveTitle = async () => {
    if (!editing) return;
    const res = await api.updateSubscription(editing.id, { title: editing.title });
    if (!res.ok) setRowError((prev) => ({ ...prev, [editing.id]: res.error ?? "error" }));
    setEditing(null);
    await load();
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setAdding(true);
    const res = await api.addSubscription(title, url);
    setAdding(false);
    if (!res.ok) {
      setFormError(res.error ?? t("addFailed"));
      return;
    }
    setTitle("");
    setUrl("");
    await load();
  };

  const removeCosmetic = async (rule: CosmeticRule) => {
    await api.deleteCosmeticRule(rule.id);
    await load();
  };

  const fmtTime = (iso: string) => {
    if (!iso) return t("never");
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString();
  };

  const enabledCount = subs.filter((s) => s.enabled).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-zinc-100">{t("tabFilters")}</h1>
          <p className="text-xs text-zinc-500">
            {enabledCount}/{subs.length} · {dedup.unique.toLocaleString()} {t("rules")}
          </p>
        </div>
        <button
          onClick={updateAll}
          disabled={updating}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-ink-950 hover:bg-emerald-400 disabled:opacity-60"
        >
          {updating ? t("updating") : t("updateNow")}
        </button>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Stat label={t("rawRules")} value={dedup.raw.toLocaleString()} />
        <Stat label={t("uniqueRules")} value={dedup.unique.toLocaleString()} tone="text-accent" />
        <Stat label={t("duplicateRules")} value={dedup.duplicates.toLocaleString()} tone="text-amber-300" />
      </div>

      <section className="space-y-3">
        <div className="flex items-end justify-between">
          <div>
            <h2 className="text-sm font-semibold text-zinc-200">{t("subscriptionSources")}</h2>
            <p className="text-xs text-zinc-500">{t("subscriptionHint")}</p>
          </div>
        </div>

        <form onSubmit={add} className="rounded-xl border border-white/5 bg-ink-900/60 p-4">
          <div className="grid gap-3 md:grid-cols-[220px_1fr_auto]">
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("titleOptional")}
              className="rounded-lg border border-white/10 bg-ink-950/70 px-3 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-accent/50"
            />
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com/filters.txt"
              className="rounded-lg border border-white/10 bg-ink-950/70 px-3 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-accent/50"
            />
            <button
              type="submit"
              disabled={adding || !url.trim()}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-ink-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {adding ? t("adding") : t("addSubscription")}
            </button>
          </div>
          {formError ? <p className="mt-2 text-xs text-red-400">{t("addFailed")}: {formError}</p> : null}
        </form>

        <div className="overflow-hidden rounded-xl border border-white/5 bg-ink-900/60">
          <table className="w-full text-sm">
            <thead className="border-b border-white/5 text-left text-xs uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="px-4 py-3">{t("list")}</th>
                <th className="px-4 py-3">{t("rules")}</th>
                <th className="px-4 py-3">{t("lastUpdated")}</th>
                <th className="px-4 py-3 text-right">{t("enabled")}</th>
              </tr>
            </thead>
            <tbody>
              {subs.map((s) => (
                <tr key={s.id} className="border-b border-white/5 align-top last:border-0">
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {editing?.id === s.id ? (
                        <>
                          <input
                            value={editing.title}
                            onChange={(e) => setEditing({ id: s.id, title: e.target.value })}
                            className="rounded border border-white/10 bg-ink-950/70 px-2 py-1 text-sm text-zinc-100 outline-none focus:border-accent/50"
                          />
                          <button onClick={saveTitle} className="text-xs text-accent hover:underline">
                            {t("save")}
                          </button>
                          <button onClick={() => setEditing(null)} className="text-xs text-zinc-500 hover:underline">
                            {t("cancel")}
                          </button>
                        </>
                      ) : (
                        <>
                          <span className="font-medium text-zinc-200">{s.title}</span>
                          <Badge tone={s.isCustom ? "custom" : "builtin"}>
                            {s.isCustom ? t("custom") : t("builtin")}
                          </Badge>
                        </>
                      )}
                    </div>
                    <div className="mt-1 max-w-md truncate font-mono text-xs text-zinc-500" title={s.url}>
                      {s.url}
                    </div>
                    {rowError[s.id] ? <div className="mt-1 text-xs text-red-400">{rowError[s.id]}</div> : null}
                  </td>
                  <td className="px-4 py-3 text-zinc-400">{s.ruleCount.toLocaleString()}</td>
                  <td className="px-4 py-3 text-xs text-zinc-500">{fmtTime(s.lastUpdated)}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => refresh(s)}
                        disabled={busyId === s.id}
                        className="rounded border border-white/10 px-2 py-1 text-xs text-zinc-300 hover:bg-white/5 disabled:opacity-50"
                      >
                        {t("refresh")}
                      </button>
                      {!s.isCustom ? (
                        <button
                          onClick={() => setEditing({ id: s.id, title: s.title })}
                          className="rounded border border-white/10 px-2 py-1 text-xs text-zinc-300 hover:bg-white/5"
                        >
                          {t("edit")}
                        </button>
                      ) : null}
                      {s.isCustom ? (
                        <button
                          onClick={() => remove(s)}
                          className="rounded border border-red-500/30 px-2 py-1 text-xs text-red-300 hover:bg-red-500/10"
                        >
                          {t("delete")}
                        </button>
                      ) : null}
                      <button
                        onClick={() => toggle(s)}
                        disabled={busyId === s.id}
                        className={`relative inline-block h-6 w-11 rounded-full transition-colors ${
                          s.enabled ? "bg-accent" : "bg-zinc-700"
                        }`}
                        aria-label={`toggle ${s.title}`}
                      >
                        <span
                          className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
                            s.enabled ? "left-[22px]" : "left-0.5"
                          }`}
                        />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {subs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-zinc-500">
                    {loaded ? t("noSubscriptions") : t("loading")}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-200">{t("customCosmetic")}</h2>
          <p className="text-xs text-zinc-500">{t("cosmeticHint")}</p>
        </div>
        <div className="overflow-hidden rounded-xl border border-white/5 bg-ink-900/60">
          <table className="w-full text-sm">
            <thead className="border-b border-white/5 text-left text-xs uppercase tracking-wider text-zinc-500">
              <tr>
                <th className="px-4 py-3">{t("domain")}</th>
                <th className="px-4 py-3">{t("selector")}</th>
                <th className="px-4 py-3">{t("created")}</th>
                <th className="px-4 py-3 text-right" />
              </tr>
            </thead>
            <tbody>
              {cosmetic.map((rule) => (
                <tr key={rule.id} className="border-b border-white/5 last:border-0">
                  <td className="px-4 py-3 text-zinc-300">{rule.domain}</td>
                  <td className="px-4 py-3 font-mono text-xs text-accent">{rule.selector}</td>
                  <td className="px-4 py-3 text-xs text-zinc-500">{fmtTime(rule.createdAt)}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => removeCosmetic(rule)}
                      className="rounded border border-red-500/30 px-2 py-1 text-xs text-red-300 hover:bg-red-500/10"
                    >
                      {t("delete")}
                    </button>
                  </td>
                </tr>
              ))}
              {cosmetic.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-zinc-500">
                    {t("noCosmeticRules")}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
