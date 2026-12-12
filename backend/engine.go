package main

import (
	"bufio"
	"bytes"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// FilterList describes a subscribed blocklist.
type FilterList struct {
	Name      string `json:"name"`
	URL       string `json:"url"`
	Enabled   bool   `json:"enabled"`
	Count     int    `json:"count"`
	UpdatedAt string `json:"updated_at,omitempty"`
}

// defaultLists are the presets requested for the product. The four primary
// lists ship enabled; the last two are available but opt-in.
var defaultLists = []FilterList{
	{Name: "EasyList", URL: "https://easylist.to/easylist/easylist.txt", Enabled: true},
	{Name: "EasyPrivacy", URL: "https://easylist.to/easylist/easyprivacy.txt", Enabled: true},
	{Name: "uBlock Origin filters", URL: "https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt", Enabled: true},
	{Name: "AdGuard DNS filter", URL: "https://filters.adtidy.org/extension/ublock/filters/15.txt", Enabled: true},
	{Name: "AdGuard Base", URL: "https://filters.adtidy.org/extension/ublock/filters/2_without_easylist.txt", Enabled: false},
	{Name: "Peter Lowe's Adservers", URL: "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=0&mimetype=plaintext", Enabled: false},
}

type trieNode struct {
	children map[byte]*trieNode
	matchAll bool
	paths    []pathRule
	rule     string
}

type pathRule struct {
	prefix string
	rule   string
}

type regexRule struct {
	re   *regexp.Regexp
	text string
}

type ruleSet struct {
	trie           *trieNode
	regex          []regexRule
	exceptions     []regexRule
	cosmetic       map[string][]string
	globalCosmetic []string
}

func newRuleSet() *ruleSet {
	return &ruleSet{trie: &trieNode{children: map[byte]*trieNode{}}, cosmetic: map[string][]string{}}
}

// Engine is the ad-block matching engine. It prefers the adblock-rust sidecar
// when available and falls back to the built-in trie/regex matcher.
type Engine struct {
	dir    string
	mu     sync.RWMutex
	rs     *ruleSet
	lists  []FilterList
	client *http.Client
	remote atomic.Pointer[remoteEngine]

	updateMu    sync.Mutex
	lastUpdated time.Time
}

func NewEngine(dir string) *Engine {
	return &Engine{
		dir:   dir,
		rs:    newRuleSet(),
		lists: append([]FilterList(nil), defaultLists...),
		client: &http.Client{
			Timeout: 45 * time.Second,
			Transport: &http.Transport{
				Proxy: nil,
				DialContext: (&net.Dialer{
					Timeout:   15 * time.Second,
					KeepAlive: 30 * time.Second,
				}).DialContext,
			},
		},
	}
}

// SetRootCAs makes the filter-list fetcher trust the merged system + MITM CA
// bundle instead of relying on a possibly stale cached system pool.
func (e *Engine) SetRootCAs(pool *x509.CertPool) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.client.Transport = &http.Transport{
		Proxy: nil,
		DialContext: (&net.Dialer{
			Timeout:   15 * time.Second,
			KeepAlive: 30 * time.Second,
		}).DialContext,
		TLSClientConfig: &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12},
	}
}

func (e *Engine) SetRemote(r *remoteEngine) { e.remote.Store(r) }
func (e *Engine) getRemote() *remoteEngine  { return e.remote.Load() }

// EngineKind reports which matcher is handling requests.
func (e *Engine) EngineKind() string {
	if e.getRemote() != nil {
		return "adblock-rust"
	}
	return "builtin"
}

// Close stops the adblock-rust sidecar, if one is running.
func (e *Engine) Close() {
	if re := e.getRemote(); re != nil {
		re.Close()
	}
}

// CombinedPath is the concatenation of all enabled lists, consumed by the
// adblock-rust sidecar.
func (e *Engine) CombinedPath() string { return filepath.Join(e.dir, "combined.txt") }

// reverseLabels converts "a.example.com" to "com.example.a" for suffix trie lookups.
func reverseLabels(host string) string {
	host = strings.ToLower(strings.TrimSuffix(host, "."))
	if host == "" {
		return ""
	}
	parts := strings.Split(host, ".")
	for i, j := 0, len(parts)-1; i < j; i, j = i+1, j-1 {
		parts[i], parts[j] = parts[j], parts[i]
	}
	return strings.Join(parts, ".")
}

func (n *trieNode) insert(s string) *trieNode {
	cur := n
	for i := 0; i < len(s); i++ {
		c := s[i]
		next, ok := cur.children[c]
		if !ok {
			next = &trieNode{children: map[byte]*trieNode{}}
			cur.children[c] = next
		}
		cur = next
	}
	return cur
}

// boundaryNodes returns trie nodes reached at label boundaries ('.' or end) while
// walking the reversed host. A matched node means the host ends with that domain.
func (rs *ruleSet) boundaryNodes(host string) []*trieNode {
	rev := reverseLabels(host)
	if rev == "" {
		return nil
	}
	cur := rs.trie
	var nodes []*trieNode
	for i := 0; i < len(rev); i++ {
		next, ok := cur.children[rev[i]]
		if !ok {
			break
		}
		cur = next
		if i == len(rev)-1 || rev[i+1] == '.' {
			nodes = append(nodes, cur)
		}
	}
	return nodes
}

// MatchHost matches host-only rules (trie), used by DNS and CONNECT.
func (rs *ruleSet) MatchHost(host string) bool {
	for _, n := range rs.boundaryNodes(host) {
		if n.matchAll {
			return true
		}
	}
	return false
}

// Match returns true if rawURL should be blocked.
func (rs *ruleSet) Match(rawURL string) (bool, string) {
	u, err := url.Parse(rawURL)
	if err != nil {
		return false, ""
	}
	host := u.Hostname()
	p := u.Path
	if host == "" {
		host = u.Host
	}
	for _, r := range rs.exceptions {
		if r.re.MatchString(rawURL) {
			return false, ""
		}
	}
	for _, n := range rs.boundaryNodes(host) {
		if n.matchAll {
			return true, n.rule
		}
		for _, pr := range n.paths {
			if strings.HasPrefix(p, pr.prefix) {
				return true, pr.rule
			}
		}
	}
	for _, r := range rs.regex {
		if r.re.MatchString(rawURL) {
			return true, r.text
		}
	}
	return false, ""
}

// ShouldMITM decides whether to perform TLS interception for a host.
func (e *Engine) ShouldMITM(_ string) bool { return true }

// MatchDetailed checks a request, preferring the adblock-rust sidecar.
func (e *Engine) MatchDetailed(rawURL, sourceURL, resourceType string) (bool, string) {
	if re := e.getRemote(); re != nil {
		if blocked, rule, err := re.Match(rawURL, sourceURL, resourceType); err == nil {
			return blocked, rule
		}
	}
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.rs.Match(rawURL)
}

// Match reports whether the URL is blocked (engine-level convenience).
func (e *Engine) Match(rawURL string) bool {
	blocked, _ := e.MatchDetailed(rawURL, "", "other")
	return blocked
}

// MatchedRule returns the rule text that matched, for logging.
func (e *Engine) MatchedRule(rawURL string) string {
	_, rule := e.MatchDetailed(rawURL, "", "other")
	return rule
}

// MatchHost matches host-only rules.
func (e *Engine) MatchHost(host string) bool {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.rs.MatchHost(host)
}

func selectorsToCSS(selectors []string) string {
	if len(selectors) == 0 {
		return ""
	}
	var b strings.Builder
	for _, s := range selectors {
		s = strings.TrimSpace(s)
		if s == "" {
			continue
		}
		b.WriteString(s)
		b.WriteString("{display:none!important}\n")
	}
	return b.String()
}

// CSSFor returns injected CSS for element hiding on the given host.
func (e *Engine) CSSFor(host string) string {
	if re := e.getRemote(); re != nil {
		if selectors, err := re.Cosmetic("https://" + host + "/"); err == nil {
			return selectorsToCSS(selectors)
		}
	}
	e.mu.RLock()
	defer e.mu.RUnlock()
	var sels []string
	sels = append(sels, e.rs.globalCosmetic...)
	parts := strings.Split(strings.ToLower(host), ".")
	for i := 0; i < len(parts); i++ {
		d := strings.Join(parts[i:], ".")
		if v, ok := e.rs.cosmetic[d]; ok {
			sels = append(sels, v...)
		}
	}
	return selectorsToCSS(sels)
}

// Lists returns a snapshot of subscribed filter lists.
func (e *Engine) Lists() []FilterList {
	e.mu.RLock()
	defer e.mu.RUnlock()
	out := make([]FilterList, len(e.lists))
	copy(out, e.lists)
	return out
}

// Summary returns a short human-readable summary of loaded rules.
func (e *Engine) Summary() string {
	lists := e.Lists()
	total := 0
	enabled := 0
	for _, l := range lists {
		if l.Enabled {
			enabled++
		}
		total += l.Count
	}
	return fmt.Sprintf("%d/%d lists enabled, %d rules", enabled, len(lists), total)
}

// SetListEnabled toggles a list by name and persists the choice. It shares the
// update mutex so a concurrent refresh cannot overwrite the new state.
func (e *Engine) SetListEnabled(name string, enabled bool) {
	e.updateMu.Lock()
	defer e.updateMu.Unlock()
	e.mu.Lock()
	for i := range e.lists {
		if e.lists[i].Name == name {
			e.lists[i].Enabled = enabled
		}
	}
	e.mu.Unlock()
	e.saveState()
}

// TotalRules returns total rule count.
func (e *Engine) TotalRules() int {
	e.mu.RLock()
	defer e.mu.RUnlock()
	t := 0
	for _, l := range e.lists {
		if l.Enabled {
			t += l.Count
		}
	}
	return t
}

func (e *Engine) LastUpdated() time.Time {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.lastUpdated
}

// StartAutoUpdate refreshes lists on a fixed interval (24h by default).
func (e *Engine) StartAutoUpdate(interval time.Duration) {
	if interval <= 0 {
		return
	}
	go func() {
		t := time.NewTicker(interval)
		defer t.Stop()
		for range t.C {
			if err := e.Update(); err != nil {
				log.Printf("filter auto-update failed: %v", err)
			} else {
				log.Printf("filter auto-update complete: %s", e.Summary())
			}
		}
	}()
}

// ---------- parsing ----------

var sepClass = "[\\x00-\\x2f\\x3a-\\x40\\x5b-\\x60\\x7b-\\x7f]"

// abpToRegex converts an Adblock Plus pattern (non-||) into a Go regexp.
func abpToRegex(pattern string) (*regexp.Regexp, error) {
	pattern = strings.TrimSpace(pattern)
	if pattern == "" {
		return nil, fmt.Errorf("empty")
	}
	var inner string
	if strings.HasPrefix(pattern, "/") {
		if closeIdx := strings.LastIndex(pattern, "/"); closeIdx > 0 {
			after := pattern[closeIdx+1:]
			if after == "" || strings.HasPrefix(after, "$") {
				inner = pattern[1:closeIdx]
			}
		}
	}
	if inner == "" {
		anchorStart := false
		anchorEnd := false
		if strings.HasPrefix(pattern, "||") {
			pattern = pattern[2:]
		}
		if strings.HasPrefix(pattern, "|") {
			anchorStart = true
			pattern = pattern[1:]
		}
		if strings.HasSuffix(pattern, "|") {
			anchorEnd = true
			pattern = pattern[:len(pattern)-1]
		}
		var b strings.Builder
		if anchorStart {
			b.WriteString("^")
		}
		for _, r := range pattern {
			switch r {
			case '*':
				b.WriteString(".*")
			case '^':
				b.WriteString(sepClass)
			default:
				b.WriteString(regexp.QuoteMeta(string(r)))
			}
		}
		if anchorEnd {
			b.WriteString("$")
		}
		inner = b.String()
	}
	if inner == "" {
		inner = ".*"
	}
	return regexp.Compile(inner)
}

func stripOptions(s string) string {
	if i := strings.IndexByte(s, '$'); i >= 0 {
		return s[:i]
	}
	return s
}

func (rs *ruleSet) addCosmetic(domains, selector string) {
	selector = strings.TrimSpace(selector)
	if selector == "" {
		return
	}
	if domains == "" {
		rs.globalCosmetic = append(rs.globalCosmetic, selector)
		return
	}
	for _, d := range strings.Split(domains, ",") {
		d = strings.TrimSpace(d)
		d = strings.TrimPrefix(d, "~")
		if d == "" {
			continue
		}
		d = strings.ToLower(d)
		rs.cosmetic[d] = append(rs.cosmetic[d], selector)
	}
}

// parse parses filter list content into rs and returns the number of rules added.
func (rs *ruleSet) parse(content, ruleTag string) int {
	count := 0
	scanner := bufio.NewScanner(strings.NewReader(content))
	scanner.Buffer(make([]byte, 1024*1024), 4*1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "!") || strings.HasPrefix(line, "[") {
			continue
		}
		if strings.HasPrefix(line, "0.0.0.0 ") || strings.HasPrefix(line, "127.0.0.1 ") {
			fields := strings.Fields(line)
			if len(fields) >= 2 && !strings.HasPrefix(fields[1], "#") {
				rs.insertDomain(fields[1], "", line)
				count++
			}
			continue
		}
		if strings.HasPrefix(line, "||") {
			body := stripOptions(line[2:])
			body = strings.TrimSuffix(body, "^")
			domain := body
			path := ""
			if i := strings.IndexByte(body, '/'); i >= 0 {
				domain = body[:i]
				path = body[i:]
			}
			if i := strings.IndexAny(domain, "^:*"); i >= 0 {
				domain = domain[:i]
			}
			domain = strings.ToLower(strings.TrimSpace(domain))
			if domain != "" {
				rs.insertDomain(domain, path, line)
				count++
			}
			continue
		}
		if strings.HasPrefix(line, "@@") {
			if re, err := abpToRegex(line[2:]); err == nil {
				rs.exceptions = append(rs.exceptions, regexRule{re: re, text: line})
				count++
			}
			continue
		}
		if idx := strings.Index(line, "##"); idx >= 0 {
			rs.addCosmetic(line[:idx], line[idx+2:])
			count++
			continue
		}
		if re, err := abpToRegex(line); err == nil {
			rs.regex = append(rs.regex, regexRule{re: re, text: line})
			count++
		}
	}
	return count
}

func (rs *ruleSet) insertDomain(domain, path, ruleText string) {
	rev := reverseLabels(domain)
	if rev == "" {
		return
	}
	node := rs.trie.insert(rev)
	node.rule = ruleText
	if path == "" {
		node.matchAll = true
	} else {
		node.paths = append(node.paths, pathRule{prefix: path, rule: ruleText})
	}
}

// ---------- persistence / update ----------

func listFile(dir, name string) string {
	safe := strings.Map(func(r rune) rune {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			return r
		}
		return '_'
	}, name)
	return filepath.Join(dir, safe+".txt")
}

func stateFile(dir string) string { return filepath.Join(dir, "lists.json") }

type listState struct {
	Lists       []FilterList `json:"lists"`
	LastUpdated string       `json:"last_updated,omitempty"`
}

func (e *Engine) loadState() {
	data, err := os.ReadFile(stateFile(e.dir))
	if err != nil {
		return
	}
	var st listState
	if err := json.Unmarshal(data, &st); err != nil {
		return
	}
	byName := make(map[string]FilterList, len(st.Lists))
	for _, l := range st.Lists {
		byName[l.Name] = l
	}
	seen := map[string]bool{}
	for i := range e.lists {
		seen[e.lists[i].Name] = true
		if s, ok := byName[e.lists[i].Name]; ok {
			e.lists[i].Enabled = s.Enabled
			e.lists[i].UpdatedAt = s.UpdatedAt
			e.lists[i].Count = s.Count
		}
	}
	// Keep user-added lists that are not part of the defaults.
	for _, l := range st.Lists {
		if !seen[l.Name] {
			e.lists = append(e.lists, l)
		}
	}
	if st.LastUpdated != "" {
		if ts, err := time.Parse(time.RFC3339, st.LastUpdated); err == nil {
			e.lastUpdated = ts
		}
	}
}

func (e *Engine) saveState() {
	lists := e.Lists()
	e.mu.RLock()
	last := e.lastUpdated
	e.mu.RUnlock()
	st := listState{Lists: lists}
	if !last.IsZero() {
		st.LastUpdated = last.Format(time.RFC3339)
	}
	data, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return
	}
	_ = os.WriteFile(stateFile(e.dir), data, 0o644)
}

// Load parses previously saved filter lists from disk.
func (e *Engine) Load() error {
	if err := os.MkdirAll(e.dir, 0o755); err != nil {
		return err
	}
	e.loadState()
	lists := e.Lists()

	rs := newRuleSet()
	var combined bytes.Buffer
	for i := range lists {
		data, err := os.ReadFile(listFile(e.dir, lists[i].Name))
		if err != nil {
			continue
		}
		if lists[i].Enabled {
			lists[i].Count = rs.parse(string(data), lists[i].Name)
			combined.Write(data)
			combined.WriteByte('\n')
		} else {
			scratch := newRuleSet()
			lists[i].Count = scratch.parse(string(data), lists[i].Name)
		}
	}
	_ = os.WriteFile(e.CombinedPath(), combined.Bytes(), 0o644)

	e.mu.Lock()
	e.rs = rs
	e.lists = lists
	e.mu.Unlock()
	return nil
}

// Update downloads enabled filter lists, caches them to disk, rebuilds the
// active rule set and the combined file used by the adblock-rust sidecar.
func (e *Engine) Update() error {
	e.updateMu.Lock()
	defer e.updateMu.Unlock()

	if err := os.MkdirAll(e.dir, 0o755); err != nil {
		return err
	}
	lists := e.Lists()
	now := time.Now()

	for i := range lists {
		if !lists[i].Enabled {
			if data, err := os.ReadFile(listFile(e.dir, lists[i].Name)); err == nil {
				scratch := newRuleSet()
				lists[i].Count = scratch.parse(string(data), lists[i].Name)
			}
			continue
		}
		content, err := e.fetch(lists[i].URL)
		if err == nil {
			_ = os.WriteFile(listFile(e.dir, lists[i].Name), []byte(content), 0o644)
			lists[i].UpdatedAt = now.Format(time.RFC3339)
		} else if data, rerr := os.ReadFile(listFile(e.dir, lists[i].Name)); rerr == nil {
			content = string(data)
		} else {
			log.Printf("filter list %s unavailable: %v", lists[i].Name, err)
			continue
		}
		scratch := newRuleSet()
		lists[i].Count = scratch.parse(content, lists[i].Name)
	}

	rs := newRuleSet()
	var combined bytes.Buffer
	for i := range lists {
		if !lists[i].Enabled {
			continue
		}
		data, err := os.ReadFile(listFile(e.dir, lists[i].Name))
		if err != nil {
			continue
		}
		lists[i].Count = rs.parse(string(data), lists[i].Name)
		combined.Write(data)
		combined.WriteByte('\n')
	}
	_ = os.WriteFile(e.CombinedPath(), combined.Bytes(), 0o644)

	e.mu.Lock()
	e.rs = rs
	e.lists = lists
	e.lastUpdated = now
	e.mu.Unlock()

	if re := e.getRemote(); re != nil {
		if err := re.Reload(); err != nil {
			log.Printf("adblock-rust reload failed: %v", err)
		}
	}
	e.saveState()
	return nil
}

func (e *Engine) fetch(rawURL string) (string, error) {
	req, err := http.NewRequest(http.MethodGet, rawURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "AdBlock/1.0 (+https://github.com/wts114514/AdBlock)")
	resp, err := e.client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("status %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 50<<20))
	if err != nil {
		return "", err
	}
	return string(data), nil
}
