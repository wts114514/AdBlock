package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Subscription is a filter list the user can enable, refresh and (when it is
// not one of the built-in sources) remove.
type Subscription struct {
	ID          string `json:"id"`
	Title       string `json:"title"`
	URL         string `json:"url"`
	Enabled     bool   `json:"enabled"`
	LastUpdated string `json:"lastUpdated"`
	RuleCount   int    `json:"ruleCount"`
	IsCustom    bool   `json:"isCustom"`
}

// DedupStats describes how many rule lines were merged away.
type DedupStats struct {
	Raw        int `json:"raw"`
	Unique     int `json:"unique"`
	Duplicates int `json:"duplicates"`
}

// defaultSubscriptions are installed on first run (16 public lists).
func defaultSubscriptions() []Subscription {
	defs := []struct {
		ID    string
		Title string
		URL   string
	}{
		{"easylist", "EasyList", "https://easylist.to/easylist/easylist.txt"},
		{"easyprivacy", "EasyPrivacy", "https://easylist.to/easylist/easyprivacy.txt"},
		{"adguard-base", "AdGuard Base", "https://filters.adtidy.org/extension/ublock/filters/2_without_easylist.txt"},
		{"adguard-dns", "AdGuard DNS Filter", "https://filters.adtidy.org/extension/ublock/filters/15.txt"},
		{"adguard-mobile-ads", "AdGuard Mobile Ads", "https://filters.adtidy.org/extension/ublock/filters/11.txt"},
		{"adguard-tracking", "AdGuard Tracking Protection", "https://filters.adtidy.org/extension/ublock/filters/3.txt"},
		{"adguard-annoyances", "AdGuard Annoyances", "https://filters.adtidy.org/extension/ublock/filters/14.txt"},
		{"adguard-url-tracking", "AdGuard URL Tracking Protection", "https://filters.adtidy.org/extension/ublock/filters/17.txt"},
		{"peter-lowe", "Peter Lowe's Ad and tracking server list", "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=0&mimetype=plaintext"},
		{"adaway-hosts", "AdAway (hosts)", "https://adaway.org/hosts.txt"},
		{"fanboy-annoyance", "Fanboy's Annoyance", "https://secure.fanboy.co.nz/fanboy-annoyance.txt"},
		{"fanboy-social", "Fanboy's Social Blocking", "https://secure.fanboy.co.nz/fanboy-social.txt"},
		{"easylist-cookie", "EasyList Cookie", "https://secure.fanboy.co.nz/fanboy-cookiemonster.txt"},
		{"malware-domains", "Malware Domains (KADhosts)", "https://raw.githubusercontent.com/PolishFiltersTeam/KADhosts/master/KADhosts.txt"},
		{"urlhaus", "URLhaus Malware URLs", "https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-online.txt"},
		{"nocoin", "NoCoin (cryptominers)", "https://raw.githubusercontent.com/hoshsadiq/adblock-nocoin-list/master/nocoin.txt"},
	}
	out := make([]Subscription, 0, len(defs))
	for _, d := range defs {
		out = append(out, Subscription{ID: d.ID, Title: d.Title, URL: d.URL, Enabled: true})
	}
	return out
}

var nonSlug = regexp.MustCompile(`[^a-z0-9]+`)

func slugify(title string) string {
	s := nonSlug.ReplaceAllString(strings.ToLower(strings.TrimSpace(title)), "-")
	s = strings.Trim(s, "-")
	if s == "" {
		s = "list"
	}
	if len(s) > 40 {
		s = s[:40]
	}
	return s
}

func (e *Engine) subscriptionFile() string {
	return filepath.Join(e.dir, "lists.json")
}

func (e *Engine) cosmeticFile() string {
	return filepath.Join(e.dir, "cosmetic.json")
}

func (e *Engine) cacheFile(id string) string {
	return filepath.Join(e.dir, "filters", slugify(id)+".txt")
}

type subscriptionFileModel struct {
	Subscriptions []Subscription `json:"subscriptions"`
}

// loadSubscriptions reads lists.json, merging newly shipped built-in lists into
// an existing file so upgrades pick up the extra sources.
func loadSubscriptions(dir string) []Subscription {
	defaults := defaultSubscriptions()
	data, err := os.ReadFile(filepath.Join(dir, "lists.json"))
	if err != nil {
		return defaults
	}
	var model subscriptionFileModel
	if err := json.Unmarshal(data, &model); err != nil || len(model.Subscriptions) == 0 {
		return defaults
	}
	known := map[string]bool{}
	for _, s := range model.Subscriptions {
		known[s.ID] = true
	}
	for _, d := range defaults {
		if !known[d.ID] {
			model.Subscriptions = append(model.Subscriptions, d)
		}
	}
	return model.Subscriptions
}

func (e *Engine) saveSubscriptionsLocked() error {
	if err := os.MkdirAll(e.dir, 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(subscriptionFileModel{Subscriptions: e.subs}, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(e.subscriptionFile(), data, 0o644)
}

// Subscriptions returns a copy of the configured subscriptions.
func (e *Engine) Subscriptions() []Subscription {
	e.mu.RLock()
	defer e.mu.RUnlock()
	out := make([]Subscription, len(e.subs))
	copy(out, e.subs)
	return out
}

// Dedup returns the merge statistics of the last reload.
func (e *Engine) Dedup() DedupStats {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.dedup
}

// normalizeRuleLine trims a raw list line and reports whether it is a rule
// (comments, blank lines, section headers and hosts-file comments are skipped).
func normalizeRuleLine(line string) (string, bool) {
	l := strings.TrimSpace(strings.TrimPrefix(line, "\ufeff"))
	if l == "" || strings.HasPrefix(l, "!") || strings.HasPrefix(l, "[") || strings.HasPrefix(l, "#") {
		return "", false
	}
	return l, true
}

// buildRuleSetLocked merges every enabled list, removes duplicate lines and
// parses the unique set into a fresh rule set. The caller must hold e.mu.
func (e *Engine) buildRuleSetLocked() *ruleSet {
	rs := newRuleSet()
	seen := make(map[uint64]struct{}, 1<<19)
	unique := make([]string, 0, 1<<19)
	raw := 0
	counts := make(map[string]int, len(e.subs))

	for _, sub := range e.subs {
		counts[sub.ID] = 0
		if !sub.Enabled {
			continue
		}
		data, err := os.ReadFile(e.cacheFile(sub.ID))
		if err != nil {
			continue
		}
		for _, line := range strings.Split(string(data), "\n") {
			l, ok := normalizeRuleLine(line)
			if !ok {
				continue
			}
			raw++
			counts[sub.ID]++
			h := fnv64(l)
			if _, dup := seen[h]; dup {
				continue
			}
			seen[h] = struct{}{}
			unique = append(unique, l)
		}
	}

	for _, l := range unique {
		rs.parseLine(l)
	}
	for i := range e.subs {
		if c, ok := counts[e.subs[i].ID]; ok {
			e.subs[i].RuleCount = c
		}
	}
	e.dedup = DedupStats{Raw: raw, Unique: len(unique), Duplicates: raw - len(unique)}
	e.rs = rs

	// Custom cosmetic rules are stored separately; re-apply them on top.
	for _, c := range e.custom {
		rs.addCosmetic(c.Domain, c.Selector)
	}
	return rs
}

func fnv64(s string) uint64 {
	const (
		offset = 14695981039346656037
		prime  = 1099511628211
	)
	h := uint64(offset)
	for i := 0; i < len(s); i++ {
		h ^= uint64(s[i])
		h *= prime
	}
	return h
}

// Reload rebuilds the engine from the on-disk cache (no network access).
func (e *Engine) Reload() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.buildRuleSetLocked()
	return e.saveSubscriptionsLocked()
}

// Load restores subscriptions, cached lists and custom cosmetic rules.
func (e *Engine) Load() error {
	if err := os.MkdirAll(filepath.Join(e.dir, "filters"), 0o755); err != nil {
		return err
	}
	e.mu.Lock()
	e.custom = loadCosmeticRules(e.cosmeticFile())
	e.buildRuleSetLocked()
	err := e.saveSubscriptionsLocked()
	e.mu.Unlock()
	return err
}

// Update downloads every enabled subscription. A failing list only keeps its
// cached copy and never aborts the others; downloads run concurrently.
func (e *Engine) Update() error {
	if err := os.MkdirAll(filepath.Join(e.dir, "filters"), 0o755); err != nil {
		return err
	}
	subs := e.Subscriptions()
	type result struct {
		id string
		ts string
	}
	results := make(chan result, len(subs))
	var wg sync.WaitGroup
	sem := make(chan struct{}, 4)
	for _, sub := range subs {
		if !sub.Enabled {
			continue
		}
		wg.Add(1)
		go func(sub Subscription) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			content, err := e.fetch(sub.URL)
			if err != nil {
				log.Printf("fetch %s failed: %v", sub.Title, err)
				return
			}
			if err := os.WriteFile(e.cacheFile(sub.ID), []byte(content), 0o644); err != nil {
				log.Printf("cache %s failed: %v", sub.Title, err)
				return
			}
			results <- result{id: sub.ID, ts: time.Now().Format(time.RFC3339)}
		}(sub)
	}
	wg.Wait()
	close(results)

	e.mu.Lock()
	defer e.mu.Unlock()
	for r := range results {
		for i := range e.subs {
			if e.subs[i].ID == r.id {
				e.subs[i].LastUpdated = r.ts
			}
		}
	}
	e.buildRuleSetLocked()
	return e.saveSubscriptionsLocked()
}

var errInvalidURL = errors.New("url must start with http:// or https://")

func validateSubscriptionURL(raw string) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return fmt.Errorf("invalid url: %w", err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return errInvalidURL
	}
	if u.Host == "" {
		return errors.New("url has no host")
	}
	return nil
}

func titleFromURL(raw string) string {
	if u, err := url.Parse(raw); err == nil && u.Hostname() != "" {
		return u.Hostname()
	}
	return raw
}

// AddSubscription validates, downloads and stores a custom subscription.
func (e *Engine) AddSubscription(title, rawURL string) (Subscription, error) {
	rawURL = strings.TrimSpace(rawURL)
	if err := validateSubscriptionURL(rawURL); err != nil {
		return Subscription{}, err
	}
	title = strings.TrimSpace(title)
	if title == "" {
		title = titleFromURL(rawURL)
	}

	// Reject duplicates before spending time on the download.
	e.mu.RLock()
	for _, s := range e.subs {
		if strings.EqualFold(strings.TrimSpace(s.URL), rawURL) {
			e.mu.RUnlock()
			return Subscription{}, errors.New("this subscription url is already added")
		}
	}
	e.mu.RUnlock()

	content, err := e.fetch(rawURL)
	if err != nil {
		return Subscription{}, fmt.Errorf("download failed: %w", err)
	}
	if strings.TrimSpace(content) == "" {
		return Subscription{}, errors.New("list is empty")
	}
	probe := newRuleSet()
	parsed := 0
	for _, line := range strings.Split(content, "\n") {
		l, ok := normalizeRuleLine(line)
		if !ok {
			continue
		}
		if probe.parseLine(l) {
			parsed++
		}
	}
	if parsed == 0 {
		return Subscription{}, errors.New("no usable rules found in list")
	}

	e.mu.Lock()
	defer e.mu.Unlock()
	for _, s := range e.subs {
		if strings.EqualFold(strings.TrimSpace(s.URL), rawURL) {
			return Subscription{}, errors.New("this subscription url is already added")
		}
	}
	id := slugify(title)
	for _, s := range e.subs {
		if s.ID == id {
			id = fmt.Sprintf("%s-%d", id, time.Now().UnixNano()%100000)
			break
		}
	}
	sub := Subscription{
		ID:          id,
		Title:       title,
		URL:         rawURL,
		Enabled:     true,
		LastUpdated: time.Now().Format(time.RFC3339),
		RuleCount:   parsed,
		IsCustom:    true,
	}
	e.subs = append(e.subs, sub)
	if err := os.MkdirAll(filepath.Join(e.dir, "filters"), 0o755); err == nil {
		_ = os.WriteFile(e.cacheFile(id), []byte(content), 0o644)
	}
	if err := e.buildRuleSetLocked(); err != nil {
		_ = err
	}
	_ = e.saveSubscriptionsLocked()
	return sub, nil
}

// UpdateSubscription changes the enabled flag and/or the title of a list.
func (e *Engine) UpdateSubscription(id string, enabled *bool, title *string) (Subscription, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	for i := range e.subs {
		if e.subs[i].ID != id {
			continue
		}
		if title != nil {
			if t := strings.TrimSpace(*title); t != "" {
				e.subs[i].Title = t
			}
		}
		if enabled != nil {
			e.subs[i].Enabled = *enabled
		}
		sub := e.subs[i]
		e.buildRuleSetLocked()
		_ = e.saveSubscriptionsLocked()
		return sub, nil
	}
	return Subscription{}, errors.New("subscription not found")
}

// DeleteSubscription removes a custom subscription and its cached rules.
func (e *Engine) DeleteSubscription(id string) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	for i := range e.subs {
		if e.subs[i].ID != id {
			continue
		}
		if !e.subs[i].IsCustom {
			return errors.New("built-in subscriptions cannot be removed")
		}
		e.subs = append(e.subs[:i], e.subs[i+1:]...)
		_ = os.Remove(e.cacheFile(id))
		e.buildRuleSetLocked()
		_ = e.saveSubscriptionsLocked()
		return nil
	}
	return errors.New("subscription not found")
}

// RefreshSubscription re-downloads a single list.
func (e *Engine) RefreshSubscription(id string) (Subscription, error) {
	e.mu.RLock()
	var target Subscription
	found := false
	for _, s := range e.subs {
		if s.ID == id {
			target = s
			found = true
			break
		}
	}
	e.mu.RUnlock()
	if !found {
		return Subscription{}, errors.New("subscription not found")
	}

	content, err := e.fetch(target.URL)
	if err != nil {
		return Subscription{}, fmt.Errorf("download failed: %w", err)
	}
	if err := os.WriteFile(e.cacheFile(id), []byte(content), 0o644); err != nil {
		return Subscription{}, err
	}

	e.mu.Lock()
	defer e.mu.Unlock()
	for i := range e.subs {
		if e.subs[i].ID == id {
			e.subs[i].LastUpdated = time.Now().Format(time.RFC3339)
			e.buildRuleSetLocked()
			_ = e.saveSubscriptionsLocked()
			return e.subs[i], nil
		}
	}
	return Subscription{}, errors.New("subscription not found")
}
