package main

import (
	"net/http"
	"net/url"
	"path"
	"strings"
)

// Tracker categories shown in the UI. Kept in sync with src/lib/tracker-db.ts.
const (
	CategoryAdvertising  = "Advertising"
	CategoryAnalytics    = "Analytics"
	CategorySocial       = "Social"
	CategoryFingerprint  = "Fingerprinting"
	CategoryCryptomining = "Cryptomining"
	CategoryMalware      = "Malware"
	CategoryOther        = "Other"
)

var categoryPatterns = []struct {
	category string
	needles  []string
}{
	{CategoryAdvertising, []string{
		"doubleclick.net", "googlesyndication.com", "googleadservices.com",
		"adnxs.com", "adsrvr.org", "adform.net", "criteo.com", "criteo.net",
		"taboola.com", "outbrain.com", "amazon-adsystem.com", "moatads.com",
		"serving-sys.com", "bidswitch.net", "casalemedia.com", "openx.net",
		"pubmatic.com", "rubiconproject.com", "smartadserver.com", "media.net",
		"adcolony.com", "applovin.com", "mopub.com", "smaato.com", "inmobi.com",
		"ad.", "ads.", "adserver.", "adservice.", "adsystem.", "adtrack.",
		"advertising.", "doubleclick", "adsrvr", "adnxs", "googletag",
	}},
	{CategoryAnalytics, []string{
		"google-analytics.com", "googletagmanager.com", "segment.io", "segment.com",
		"mixpanel.com", "hotjar.com", "fullstory.com", "mouseflow.com",
		"heapanalytics.com", "amplitude.com", "optimizely.com", "crazyegg.com",
		"clicktale.net", "newrelic.com", "nr-data.net", "pingdom.net",
		"chartbeat.com", "scorecardresearch.com", "quantserve.com", "comscore.com",
		"omtrdc.net", "demdex.net", "2o7.net", "matomo.", "piwik.",
		"plausible.io", "clarity.ms", "microsoftclarity",
	}},
	{CategorySocial, []string{
		"facebook.net", "facebook.com/tr", "fbcdn.net", "connect.facebook",
		"pixel.facebook", "twitter.com/i/", "t.co", "platform.twitter",
		"linkedin.com/li/", "snap.licdn.com", "tiktok.com/i/", "analytics.tiktok",
		"pinterest.com/ct", "pinimg.com", "instagram.com/logging", "reddit.com/pixel",
	}},
	{CategoryFingerprint, []string{
		"fingerprintjs", "fingerprint.", "device.api", "deviceinfo",
		"browserleaks", "panopticlick", "iovation.com", "threatmetrix.com",
		"distil.net", "perimeterx.com", "datadome.co", "kasada.io",
	}},
	{CategoryCryptomining, []string{
		"coinhive.", "cryptoloot.", "coin-hive.", "minero.cc", "crypto-loot.", "webmine.",
	}},
	{CategoryMalware, []string{
		"malware", "phishing", "cryptojacking", "ransomware",
	}},
}

// categorizeDomain assigns a tracker category using domain heuristics derived
// from the privacy-browser reference implementation.
func categorizeDomain(host string) string {
	d := strings.ToLower(host)
	for _, rule := range categoryPatterns {
		for _, needle := range rule.needles {
			if strings.Contains(d, needle) {
				return rule.category
			}
		}
	}
	return CategoryOther
}

// inferResourceType derives a resource type from Fetch Metadata headers,
// falling back to the URL extension and Accept header.
func inferResourceType(method, rawURL string, header http.Header) string {
	if dest := header.Get("Sec-Fetch-Dest"); dest != "" {
		switch dest {
		case "script":
			return "script"
		case "image":
			return "image"
		case "style":
			return "stylesheet"
		case "iframe", "frame":
			return "subdocument"
		case "document":
			return "document"
		case "font":
			return "font"
		case "audio", "video", "track":
			return "media"
		case "empty":
			return "xmlhttprequest"
		}
	}
	if mode := header.Get("Sec-Fetch-Mode"); mode == "navigate" {
		return "document"
	}
	if strings.EqualFold(method, http.MethodConnect) {
		return "document"
	}

	ext := ""
	if u, err := url.Parse(rawURL); err == nil {
		ext = strings.ToLower(path.Ext(u.Path))
	}
	switch ext {
	case ".js", ".mjs":
		return "script"
	case ".css":
		return "stylesheet"
	case ".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".avif", ".ico":
		return "image"
	case ".woff", ".woff2", ".ttf", ".otf", ".eot":
		return "font"
	case ".mp4", ".webm", ".mp3", ".ogg", ".m4a", ".m3u8":
		return "media"
	case ".json", ".xml":
		return "xmlhttprequest"
	case ".html", ".htm":
		return "document"
	}

	accept := header.Get("Accept")
	switch {
	case strings.Contains(accept, "text/css"):
		return "stylesheet"
	case strings.Contains(accept, "image/"):
		return "image"
	case strings.Contains(accept, "text/html"):
		return "document"
	case strings.Contains(accept, "application/javascript"), strings.Contains(accept, "text/javascript"):
		return "script"
	}
	return "other"
}

// sourceHost extracts the referring/origin host for third-party context.
func sourceHost(r *http.Request) string {
	for _, key := range []string{"Referer", "Origin"} {
		if v := r.Header.Get(key); v != "" {
			if u, err := url.Parse(v); err == nil && u.Host != "" {
				return hostOnly(u.Host)
			}
		}
	}
	return ""
}
