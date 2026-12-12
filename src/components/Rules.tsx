import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type FilterList } from "../lib/api";

export default function Rules() {
  const { t } = useTranslation();
  const [lists, setLists] = useState<FilterList[]>([]);
  const [total, setTotal] = useState(0);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    const res = await api.rules();
    if (res) {
      setLists(res.lists);
      setTotal(res.total);
    }
  };

  useEffect(() => {
    load();
    const id = window.setInterval(load, 5000);
    return () => window.clearInterval(id);
  }, []);

  const toggle = async (name: string, enabled: boolean) => {
    const res = await api.toggleRule(name, enabled);
    if (res) {
      setLists(res.lists);
      setError(null);
    } else {
      setError(t("errors.list_toggle_failed"));
    }
  };

  const update = async () => {
    setUpdating(true);
    setError(null);
    const res = await api.updateRules();
    if (!res) setError(t("rules.updateFailed"));
    // rules reload in background; poll a few times
    for (let i = 0; i < 6; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      await load();
    }
    setUpdating(false);
  };

  const enabledCount = lists.filter((l) => l.enabled).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-zinc-100">{t("rules.title")}</h1>
          <p className="text-xs text-zinc-500">
            {t("rules.subtitle", {
              enabled: enabledCount,
              total: lists.length,
              count: total.toLocaleString(),
            })}
          </p>
        </div>
        <button
          onClick={update}
          disabled={updating}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-ink-950 hover:bg-emerald-400 disabled:opacity-60"
        >
          {updating ? t("rules.updating") : t("rules.updateNow")}
        </button>
      </div>

      {error ? (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-white/5 bg-ink-900/60">
        <table className="w-full text-sm">
          <thead className="border-b border-white/5 text-left text-xs uppercase tracking-wider text-zinc-500">
            <tr>
              <th className="px-4 py-3">{t("rules.colList")}</th>
              <th className="px-4 py-3">{t("rules.colRules")}</th>
              <th className="px-4 py-3">{t("rules.colSource")}</th>
              <th className="px-4 py-3 text-right">{t("rules.colEnabled")}</th>
            </tr>
          </thead>
          <tbody>
            {lists.map((l) => (
              <tr key={l.name} className="border-b border-white/5 last:border-0">
                <td className="px-4 py-3 font-medium text-zinc-200">{l.name}</td>
                <td className="px-4 py-3 text-zinc-400">{l.count.toLocaleString()}</td>
                <td className="max-w-xs truncate px-4 py-3 font-mono text-xs text-zinc-500" title={l.url}>
                  {l.url}
                </td>
                <td className="px-4 py-3 text-right">
                  <button
                    onClick={() => toggle(l.name, !l.enabled)}
                    className={`relative inline-block h-6 w-11 rounded-full transition-colors ${
                      l.enabled ? "bg-accent" : "bg-zinc-700"
                    }`}
                    aria-label={t("rules.toggle", { name: l.name })}
                    aria-pressed={l.enabled}
                  >
                    <span
                      className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
                        l.enabled ? "left-[22px]" : "left-0.5"
                      }`}
                    />
                  </button>
                </td>
              </tr>
            ))}
            {lists.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-8 text-center text-zinc-500">
                  {t("rules.loading")}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-zinc-600">{t("rules.footer")}</p>
    </div>
  );
}
