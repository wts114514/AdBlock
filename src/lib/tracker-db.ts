import type { Category } from "./types";
import type { IconName } from "../components/Icon";

export const categoryOrder: Category[] = [
  "Advertising",
  "Analytics",
  "Social",
  "Fingerprinting",
  "Cryptomining",
  "Malware",
  "Other"
];

export interface CategoryMeta {
  label: string;
  short: string;
  color: string;
  description: string;
  whatItMeans: string;
  icon: IconName;
}

export const categoryMeta: Record<Category, CategoryMeta> = {
  Advertising: {
    label: "Advertising",
    short: "Ads",
    color: "#f97066",
    description: "Ad networks and retargeting pixels",
    whatItMeans:
      "This request belongs to an advertising or retargeting service. These scripts build a profile of your interests and purchases so ads can follow you across sites.",
    icon: "megaphone"
  },
  Analytics: {
    label: "Analytics",
    short: "Analytics",
    color: "#fdb022",
    description: "Behaviour measurement and session replay",
    whatItMeans:
      "Analytics scripts record page views, clicks, scroll depth and sometimes full session replays. The data is often aggregated, but can still be linked to you and shared.",
    icon: "chart"
  },
  Social: {
    label: "Social",
    short: "Social",
    color: "#60a5fa",
    description: "Social platforms tracking you off-site",
    whatItMeans:
      "Like buttons, embeds and pixels report your browsing back to social platforms even when you are not using them. This is how off-platform ad targeting works.",
    icon: "users"
  },
  Fingerprinting: {
    label: "Fingerprinting",
    short: "Fingerprint",
    color: "#c084fc",
    description: "Device identification without cookies",
    whatItMeans:
      "Fingerprinting combines screen size, fonts, GPU and browser details into a stable identifier. Clearing cookies or using private mode does not remove it.",
    icon: "fingerprint"
  },
  Cryptomining: {
    label: "Cryptomining",
    short: "Mining",
    color: "#fb923c",
    description: "Scripts that borrow your CPU",
    whatItMeans:
      "This resource is associated with browser-based cryptomining. It consumes your CPU and battery to generate currency for someone else.",
    icon: "cpu"
  },
  Malware: {
    label: "Malware",
    short: "Malware",
    color: "#ef4444",
    description: "Known malicious or phishing infrastructure",
    whatItMeans:
      "This domain appears on threat-intelligence lists. It may distribute malware, run phishing pages or act as a command-and-control endpoint.",
    icon: "alert"
  },
  Other: {
    label: "Other",
    short: "Other",
    color: "#94a3b8",
    description: "Unwanted third-party request",
    whatItMeans:
      "A filter rule matched this request, but it does not fit one of the major tracker categories. It may be a nuisance resource, popup or redirect.",
    icon: "link"
  }
};

export function getCategoryMeta(category?: string): CategoryMeta {
  return categoryMeta[(category as Category) ?? "Other"] ?? categoryMeta.Other;
}

export type Risk = "low" | "medium" | "high" | "critical";

export interface TrackerProfile {
  name: string;
  owner: string;
  category: Category;
  description: string;
  dataCollected: string[];
  risk: Risk;
  purpose: string;
}

const profiles: Record<string, TrackerProfile> = {
  "doubleclick.net": {
    name: "Google DoubleClick",
    owner: "Google (Alphabet)",
    category: "Advertising",
    description:
      "One of the largest ad-serving and retargeting networks. It correlates activity across millions of publisher sites to run real-time ad auctions.",
    dataCollected: ["Pages visited", "Ads clicked", "Purchase signals", "Search history", "Approximate location", "Device identifiers"],
    risk: "high",
    purpose: "Targeted advertising and real-time bidding"
  },
  "googlesyndication.com": {
    name: "Google AdSense",
    owner: "Google (Alphabet)",
    category: "Advertising",
    description:
      "Serves display ads on publisher sites and matches inventory against the browsing profile Google has already built.",
    dataCollected: ["Browsing history", "Ad interactions", "Demographics", "Device data"],
    risk: "high",
    purpose: "Ad serving and publisher monetisation"
  },
  "googleadservices.com": {
    name: "Google Ads Conversion",
    owner: "Google (Alphabet)",
    category: "Advertising",
    description: "Measures what you do after clicking an ad, including purchases and sign-ups.",
    dataCollected: ["Conversion events", "Order values", "Form submissions", "App installs"],
    risk: "medium",
    purpose: "Attribution and ad effectiveness measurement"
  },
  "googletagmanager.com": {
    name: "Google Tag Manager",
    owner: "Google (Alphabet)",
    category: "Analytics",
    description:
      "A tag loader that injects other analytics and marketing scripts. It acts as a gateway for multiple trackers on a page.",
    dataCollected: ["Configured tags", "Page views", "Clicks", "Form interactions"],
    risk: "medium",
    purpose: "Loading and orchestrating third-party tags"
  },
  "google-analytics.com": {
    name: "Google Analytics",
    owner: "Google (Alphabet)",
    category: "Analytics",
    description: "The most widely deployed web analytics service, recording detailed on-site behaviour.",
    dataCollected: ["Pages visited", "Session duration", "Click paths", "Referrers", "Device and browser"],
    risk: "medium",
    purpose: "Audience measurement and behaviour reporting"
  },
  "facebook.net": {
    name: "Meta Pixel",
    owner: "Meta Platforms",
    category: "Social",
    description:
      "The Facebook pixel reports conversions and page views to Meta, even for visitors who are not logged in.",
    dataCollected: ["Pages visited", "Purchases", "Form submissions", "Device identifiers", "Hashed email matches"],
    risk: "critical",
    purpose: "Cross-site ad targeting and conversion attribution"
  },
  "fbcdn.net": {
    name: "Meta CDN",
    owner: "Meta Platforms",
    category: "Social",
    description: "Delivers static assets and tracking pixels for Facebook and Instagram properties.",
    dataCollected: ["IP address", "Device identifiers", "Referrer"],
    risk: "medium",
    purpose: "Content delivery and tracking"
  },
  "criteo.com": {
    name: "Criteo",
    owner: "Criteo SA",
    category: "Advertising",
    description: "A retargeting network that shows you products you viewed but did not buy.",
    dataCollected: ["Viewed products", "Cart activity", "Purchase history", "Browsing history"],
    risk: "high",
    purpose: "Dynamic retargeting ads"
  },
  "adnxs.com": {
    name: "AppNexus / Xandr",
    owner: "Microsoft",
    category: "Advertising",
    description: "A programmatic ad exchange running real-time auctions for audience impressions.",
    dataCollected: ["Bid requests", "Audience segments", "Device identifiers", "Location"],
    risk: "high",
    purpose: "Programmatic ad buying and audience profiling"
  },
  "taboola.com": {
    name: "Taboola",
    owner: "Taboola",
    category: "Advertising",
    description: "Native advertising and sponsored content recommendations at the bottom of articles.",
    dataCollected: ["Reading behaviour", "Clicks", "Device identifiers"],
    risk: "medium",
    purpose: "Sponsored content distribution"
  },
  "outbrain.com": {
    name: "Outbrain",
    owner: "Outbrain",
    category: "Advertising",
    description: "Content recommendation widgets used for native advertising and audience building.",
    dataCollected: ["Reading behaviour", "Clicks", "Referrers"],
    risk: "medium",
    purpose: "Native ad distribution"
  },
  "amazon-adsystem.com": {
    name: "Amazon Advertising",
    owner: "Amazon",
    category: "Advertising",
    description: "Targets ads using shopping and browsing behaviour across Amazon and publisher sites.",
    dataCollected: ["Shopping history", "Product views", "Search terms", "Device data"],
    risk: "high",
    purpose: "Commerce-based ad targeting"
  },
  "hotjar.com": {
    name: "Hotjar",
    owner: "Contentsquare",
    category: "Analytics",
    description: "Heatmaps and session replay tools that record how visitors move through pages.",
    dataCollected: ["Mouse movement", "Scroll depth", "Clicks", "Session recordings"],
    risk: "high",
    purpose: "Behaviour analytics and session replay"
  },
  "fullstory.com": {
    name: "FullStory",
    owner: "FullStory",
    category: "Analytics",
    description: "Records visitor sessions for product analytics, including form interactions.",
    dataCollected: ["Session replay", "Clicks", "Keystrokes (masked)", "Navigation paths"],
    risk: "critical",
    purpose: "Session replay and product analytics"
  },
  "clarity.ms": {
    name: "Microsoft Clarity",
    owner: "Microsoft",
    category: "Analytics",
    description: "Free heatmap and session replay service feeding behaviour data to Microsoft.",
    dataCollected: ["Session replay", "Heatmaps", "Clicks", "Device data"],
    risk: "high",
    purpose: "Behaviour analytics"
  },
  "mixpanel.com": {
    name: "Mixpanel",
    owner: "Mixpanel",
    category: "Analytics",
    description: "Product analytics that tracks user-level events across web and mobile.",
    dataCollected: ["Events", "User profiles", "Device data", "Referrers"],
    risk: "medium",
    purpose: "Product analytics"
  },
  "segment.com": {
    name: "Segment",
    owner: "Twilio",
    category: "Analytics",
    description: "A customer data hub that forwards events to many downstream analytics and marketing tools.",
    dataCollected: ["Event streams", "User identities", "Device data"],
    risk: "critical",
    purpose: "Data collection and fan-out to third parties"
  },
  "scorecardresearch.com": {
    name: "Comscore",
    owner: "Comscore",
    category: "Analytics",
    description: "Audience measurement panel used to estimate reach and demographics.",
    dataCollected: ["Browsing behaviour", "Demographics", "Device data"],
    risk: "high",
    purpose: "Audience measurement"
  },
  "platform.twitter.com": {
    name: "X / Twitter embeds",
    owner: "X Corp.",
    category: "Social",
    description: "Embedded tweets and follow buttons that report page visits back to X.",
    dataCollected: ["Pages visited", "Referrer", "Device identifiers"],
    risk: "medium",
    purpose: "Social embeds and ad targeting"
  },
  "analytics.tiktok.com": {
    name: "TikTok Pixel",
    owner: "ByteDance",
    category: "Social",
    description: "Reports conversions and events from advertiser sites back to TikTok Ads.",
    dataCollected: ["Page views", "Conversions", "Device identifiers", "Hashed identifiers"],
    risk: "critical",
    purpose: "Cross-site ad targeting"
  },
  "fingerprintjs.com": {
    name: "FingerprintJS",
    owner: "Fingerprint (FP Technologies)",
    category: "Fingerprinting",
    description: "Generates a stable device identifier from browser and hardware signals.",
    dataCollected: ["Canvas hash", "WebGL renderer", "Fonts", "Screen metrics", "Timezone"],
    risk: "critical",
    purpose: "Device identification without cookies"
  },
  "demdex.net": {
    name: "Adobe Audience Manager",
    owner: "Adobe",
    category: "Analytics",
    description: "Merges online and offline data into audience segments for advertising.",
    dataCollected: ["Browsing behaviour", "Audience segments", "CRM matches"],
    risk: "critical",
    purpose: "Audience segmentation"
  },
  "pubmatic.com": {
    name: "PubMatic",
    owner: "PubMatic",
    category: "Advertising",
    description: "Sell-side ad platform running real-time auctions for publisher inventory.",
    dataCollected: ["Bid requests", "Audience data", "Device identifiers"],
    risk: "high",
    purpose: "Programmatic ad auctions"
  },
  "rubiconproject.com": {
    name: "Magnite",
    owner: "Magnite",
    category: "Advertising",
    description: "Ad exchange connecting publishers and demand-side platforms.",
    dataCollected: ["Bid requests", "Audience segments", "Device data"],
    risk: "high",
    purpose: "Programmatic ad exchange"
  }
};

const profileKeys = Object.keys(profiles).sort((a, b) => b.length - a.length);

export function getTrackerProfile(host: string): TrackerProfile | null {
  const d = host.toLowerCase();
  for (const key of profileKeys) {
    if (d.includes(key)) return profiles[key];
  }
  return null;
}

export const riskColor: Record<Risk, string> = {
  low: "#34d399",
  medium: "#fdb022",
  high: "#f97066",
  critical: "#ef4444"
};

export const riskLabel: Record<Risk, string> = {
  low: "Low risk",
  medium: "Medium risk",
  high: "High risk",
  critical: "Critical risk"
};

export interface FilterListMeta {
  description: string;
  homepage: string;
  preset: boolean;
}

export const filterListMeta: Record<string, FilterListMeta> = {
  EasyList: {
    description: "The community-maintained baseline for banner, video and pop-up ads.",
    homepage: "https://easylist.to",
    preset: true
  },
  EasyPrivacy: {
    description: "Tracking scripts, analytics beacons and privacy-invasive pixels.",
    homepage: "https://easylist.to",
    preset: true
  },
  "uBlock Origin filters": {
    description: "uBO's own optimised rule set, including strict privacy and annoyance rules.",
    homepage: "https://github.com/uBlockOrigin/uAssets",
    preset: true
  },
  "AdGuard DNS filter": {
    description: "DNS-level rules for ads, trackers and malicious domains.",
    homepage: "https://adguard.com",
    preset: true
  },
  "AdGuard Base": {
    description: "AdGuard's general-purpose ad blocking list without EasyList overlap.",
    homepage: "https://adguard.com",
    preset: false
  },
  "Peter Lowe's Adservers": {
    description: "A compact hosts-style list of known advertising and tracking servers.",
    homepage: "https://pgl.yoyo.org/adservers/",
    preset: false
  }
};

export function getListMeta(name: string): FilterListMeta {
  return (
    filterListMeta[name] ?? {
      description: "Custom filter subscription.",
      homepage: "",
      preset: false
    }
  );
}
