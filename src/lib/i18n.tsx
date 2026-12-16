import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

export type Lang = "en" | "zh";

const en = {
  appSubtitle: "Local MITM ad & tracker blocker",
  backendOnline: "Backend online",
  connecting: "Connecting…",
  tabDashboard: "Dashboard",
  tabFilters: "Filter Lists",
  blocked: "Blocked",
  allowed: "Allowed",
  blockRate: "Block rate",
  ofAllRequests: "of all requests",
  dataSaved: "Data saved",
  rules: "rules",
  requestActivity: "Request activity (last 60s)",
  liveRequests: "Live requests",
  shown: "shown",
  autoScroll: "auto-scroll",
  noTraffic: "No traffic yet. Enable the system proxy to start capturing requests.",
  systemIntegration: "Interception mode",
  systemIntegrationHint: "Choose how system traffic reaches AdBlock.",
  modeProxy: "System proxy",
  modeProxyHint: "Works without administrator rights. Browsers and apps that follow the system proxy are filtered.",
  modeTun: "TUN mode",
  modeTunHint: "Requires administrator rights, filters games and client traffic.",
  tunUnavailable: "TUN mode is only available on Windows.",
  tunNoAdmin: "Restart AdBlock as administrator to use TUN mode.",
  tunRunning: "TUN active",
  enableSystemProxy: "Enable system proxy",
  disableSystemProxy: "Disable system proxy",
  startAtLogin: "Start at login",
  httpsInspection: "HTTPS inspection (MITM)",
  httpsHint:
    "AdBlock generates a local Root CA. Installing it allows deep HTTPS filtering and the element picker. Only install on machines you control.",
  installRootCA: "Install Root CA certificate",
  elementPicker: "Element picker",
  pickerHint: "Pick an ad element in your browser and save a hiding rule for that site.",
  pickerRequiresMITM: "Unavailable: AdBlock runs in tunnel mode (MITM disabled).",
  pickerRequiresCA: "Unavailable: install the Root CA certificate first.",
  pickerArmed: "Picker armed — open a page in your browser and click an element.",
  pickerDisarm: "Stop picking",
  pickerEnable: "Select an element",
  pickerBlockedHint: "The picker needs HTTPS interception. Enable MITM and trust the Root CA.",
  caInstalled: "Root CA installed. Restart your browser for HTTPS filtering to take effect.",
  caInstallFailed: "CA install failed",
  installManually: "Install it manually from Settings.",
  dismiss: "dismiss",
  subscriptionSources: "Subscription sources",
  subscriptionHint: "Enabled lists are merged and deduplicated before loading.",
  rawRules: "Raw rules",
  uniqueRules: "Unique rules",
  duplicateRules: "Duplicates removed",
  addSubscription: "Add subscription",
  titleOptional: "Title (optional)",
  urlLabel: "List URL",
  add: "Add",
  adding: "Adding…",
  cancel: "Cancel",
  refresh: "Refresh",
  edit: "Edit",
  delete: "Delete",
  save: "Save",
  builtin: "Built-in",
  custom: "Custom",
  lastUpdated: "Updated",
  never: "never",
  enabled: "Enabled",
  list: "List",
  source: "Source",
  updateNow: "Update all now",
  updating: "Updating…",
  addFailed: "Could not add subscription",
  deleteConfirm: "Remove this subscription and its rules?",
  customCosmetic: "Custom element hiding rules",
  cosmeticHint: "Rules created with the element picker. They apply immediately to matching sites.",
  selector: "Selector",
  domain: "Domain",
  created: "Created",
  noCosmeticRules: "No custom rules yet. Use the element picker on a page to create one.",
  modeChangeFailed: "Could not change mode",
  tunStartFailed: "TUN mode failed to start",
  fallbackNotice: "TUN mode failed; AdBlock fell back to the system proxy so you stay online.",
  loading: "Loading…",
  noSubscriptions: "No subscriptions yet. Add one above."
};

type Dict = Record<keyof typeof en, string>;

const zh: Dict = {
  appSubtitle: "本地 MITM 广告与追踪拦截器",
  backendOnline: "后端在线",
  connecting: "连接中…",
  tabDashboard: "仪表盘",
  tabFilters: "过滤器",
  blocked: "已拦截",
  allowed: "已放行",
  blockRate: "拦截率",
  ofAllRequests: "占全部请求",
  dataSaved: "节省流量",
  rules: "条规则",
  requestActivity: "请求活动（最近 60 秒）",
  liveRequests: "实时请求",
  shown: "条显示",
  autoScroll: "自动滚动",
  noTraffic: "暂无流量。启用系统代理后开始记录请求。",
  systemIntegration: "拦截模式",
  systemIntegrationHint: "选择系统流量进入 AdBlock 的方式。",
  modeProxy: "系统代理",
  modeProxyHint: "无需管理员权限，遵循系统代理的浏览器和应用会被过滤。",
  modeTun: "TUN 模式",
  modeTunHint: "需要管理员权限，支持游戏和客户端流量。",
  tunUnavailable: "TUN 模式仅支持 Windows。",
  tunNoAdmin: "请以管理员身份重启 AdBlock 后再使用 TUN 模式。",
  tunRunning: "TUN 运行中",
  enableSystemProxy: "启用系统代理",
  disableSystemProxy: "关闭系统代理",
  startAtLogin: "开机启动",
  httpsInspection: "HTTPS 解密（MITM）",
  httpsHint: "AdBlock 会生成本地根证书。安装后可深度过滤 HTTPS 并使用元素选择器，请仅在自己的设备上安装。",
  installRootCA: "安装根证书",
  elementPicker: "元素选择器",
  pickerHint: "在浏览器中点击广告元素，为该站点保存一条隐藏规则。",
  pickerRequiresMITM: "不可用：AdBlock 当前为隧道模式（未启用 MITM）。",
  pickerRequiresCA: "不可用：请先安装根证书。",
  pickerArmed: "选择模式已开启，请在浏览器页面中点击要隐藏的元素。",
  pickerDisarm: "结束选择",
  pickerEnable: "选择元素",
  pickerBlockedHint: "元素选择器需要 HTTPS 解密：请启用 MITM 并信任根证书。",
  caInstalled: "根证书已安装。重启浏览器后 HTTPS 过滤生效。",
  caInstallFailed: "根证书安装失败",
  installManually: "请在系统设置中手动安装。",
  dismiss: "关闭",
  subscriptionSources: "订阅源管理",
  subscriptionHint: "启用的列表会在加载前合并并去重。",
  rawRules: "原始规则",
  uniqueRules: "去重后规则",
  duplicateRules: "重复条数",
  addSubscription: "添加订阅",
  titleOptional: "标题（可选）",
  urlLabel: "订阅 URL",
  add: "添加",
  adding: "添加中…",
  cancel: "取消",
  refresh: "刷新",
  edit: "编辑",
  delete: "删除",
  save: "保存",
  builtin: "内置",
  custom: "自定义",
  lastUpdated: "更新于",
  never: "从未",
  enabled: "启用",
  list: "列表",
  source: "来源",
  updateNow: "立即全部更新",
  updating: "更新中…",
  addFailed: "添加订阅失败",
  deleteConfirm: "确定删除该订阅及其规则？",
  customCosmetic: "自定义元素隐藏规则",
  cosmeticHint: "由元素选择器创建的规则，对匹配站点立即生效。",
  selector: "选择器",
  domain: "域名",
  created: "创建于",
  noCosmeticRules: "暂无自定义规则。在页面中使用元素选择器即可创建。",
  modeChangeFailed: "切换模式失败",
  tunStartFailed: "TUN 模式启动失败",
  fallbackNotice: "TUN 模式启动失败，已自动回退到系统代理，网络保持可用。",
  loading: "加载中…",
  noSubscriptions: "暂无订阅，请在上方添加。"
};

const dicts: Record<Lang, Dict> = { en, zh };

export type TKey = keyof Dict;

interface I18nValue {
  lang: Lang;
  setLang: (l: Lang) => void;
  t: (key: TKey, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nValue>({
  lang: "en",
  setLang: () => undefined,
  t: (key) => en[key]
});

function detectLang(): Lang {
  const stored = localStorage.getItem("adblock.lang");
  if (stored === "en" || stored === "zh") return stored;
  return navigator.language.toLowerCase().startsWith("zh") ? "zh" : "en";
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => detectLang());

  useEffect(() => {
    localStorage.setItem("adblock.lang", lang);
    document.documentElement.lang = lang;
  }, [lang]);

  const setLang = useCallback((l: Lang) => setLangState(l), []);

  const t = useCallback(
    (key: TKey, vars?: Record<string, string | number>) => {
      let text: string = dicts[lang][key] ?? en[key] ?? key;
      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          text = text.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
        }
      }
      return text;
    },
    [lang]
  );

  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  return useContext(I18nContext);
}
