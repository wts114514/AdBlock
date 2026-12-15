package main

import (
	"bufio"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"
)

// FilterList describes a subscribed blocklist.
type FilterList struct {
	Name    string `json:"name"`
	URL     string `json:"url"`
	Enabled bool   `json:"enabled"`
	Count   int    `json:"count"`
}

// defaultLists are subscribed automatically on first run.
var defaultLists = []FilterList{
	{Name: "EasyList", URL: "https://easylist.to/easylist/easylist.txt", Enabled: true},
	{Name: "EasyPrivacy", URL: "https://easylist.to/easylist/easyprivacy.txt", Enabled: true},
	{Name: "AdGuard Base", URL: "https://filters.adtidy.org/extension/ublock/filters/2_without_easylist.txt", Enabled: true},
	{Name: "AdGuard DNS Filter", URL: "https://filters.adtidy.org/extension/ublock/filters/15.txt", Enabled: true},
	{Name: "Peter Lowe's Adservers", URL: "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=adblockplus&showintro=0&mimetype=plaintext", Enabled: true},
	{Name: "AdAway (hosts)", URL: "https://adaway.org/hosts.txt", Enabled: true},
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

// Engine is the ad-block matching engine.
type Engine struct {
	dir    string
	mu     sync.RWMutex
	rs     *ruleSet
	lists  []FilterList
	client *http.Client
}

func NewEngine(dir string) *Engine {
	return &Engine{
		dir:   dir,
		rs:    newRuleSet(),
		lists: append([]FilterList{}, defaultLists...),
		client: &http.Client{
			Timeout: 45 * time.Second,
			Transport: &http.Transport{Proxy: nil},
		},
	}
}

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
		// A label is complete when we just consumed its last byte: either the
		// end of the string or the next byte is the '.' separator. Recording
		// here (before probing the next child) ensures a rule node is captured
		// even when nothing is inserted deeper (e.g. ||example.com^ matching
		// www.example.com).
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
	path := u.Path
	if host == "" {
		host = u.Host
	}
	// Exceptions win.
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
			if strings.HasPrefix(path, pr.prefix) {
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

// Match reports whether the URL is blocked (engine-level convenience).
func (e *Engine) Match(rawURL string) bool {
	e.mu.RLock()
	defer e.mu.RUnlock()
	blocked, _ := e.rs.Match(rawURL)
	return blocked
}

// MatchedRule returns the rule text that matched, for logging.
func (e *Engine) MatchedRule(rawURL string) string {
	e.mu.RLock()
	defer e.mu.RUnlock()
	_, r := e.rs.Match(rawURL)
	return r
}

// MatchHost matches host-only rules.
func (e *Engine) MatchHost(host string) bool {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.rs.MatchHost(host)
}

// CSSFor returns injected CSS for element hiding on the given host.
func (e *Engine) CSSFor(host string) string {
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
	if len(sels) == 0 {
		return ""
	}
	var b strings.Builder
	for _, s := range sels {
		b.WriteString(s)
		b.WriteString("{display:none!important}\n")
	}
	return b.String()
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
	e.mu.RLock()
	defer e.mu.RUnlock()
	total := 0
	for _, l := range e.lists {
		total += l.Count
	}
	return fmt.Sprintf("%d lists, %d rules", len(e.lists), total)
}

// SetListEnabled toggles a list by name.
func (e *Engine) SetListEnabled(name string, enabled bool) {
	e.mu.Lock()
	for i := range e.lists {
		if e.lists[i].Name == name {
			e.lists[i].Enabled = enabled
		}
	}
	e.mu.Unlock()
}

// TotalRules returns total rule count.
func (e *Engine) TotalRules() int {
	e.mu.RLock()
	defer e.mu.RUnlock()
	t := 0
	for _, l := range e.lists {
		t += l.Count
	}
	return t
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
		// ABP/uBO regex filters are enclosed in '/'. They may carry $options
		// after the closing slash (e.g. /banner\.js$/$script); this engine
		// ignores options. The closing slash is the last '/' at end-of-string
		// or immediately followed by '$'.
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
			// should not reach here; treat as domain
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

// splitFilter separates an ABP pattern from its $options while keeping the
// '$' inside regex filters (e.g. /foo$/ ) intact.
func splitFilter(line string) (string, string) {
	if strings.HasPrefix(line, "/") {
		if closeIdx := strings.LastIndex(line, "/"); closeIdx > 0 {
			after := line[closeIdx+1:]
			if after == "" || strings.HasPrefix(after, "$") {
				return line[:closeIdx+1], strings.TrimPrefix(after, "$")
			}
		}
	}
	if i := strings.IndexByte(line, '$'); i >= 0 {
		return line[:i], line[i+1:]
	}
	return line, ""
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
		// hosts format
		if strings.HasPrefix(line, "0.0.0.0 ") || strings.HasPrefix(line, "127.0.0.1 ") {
			fields := strings.Fields(line)
			if len(fields) >= 2 && !strings.HasPrefix(fields[1], "#") {
				rs.insertDomain(fields[1], "", line)
				count++
			}
			continue
		}
		if strings.HasPrefix(line, "||") {
			pattern, options := splitFilter(line)
			if strings.Contains(options, "domain=") {
				// Site-scoped rule; ignoring the scope would block the domain
				// globally, so drop it.
				continue
			}
			body := pattern[2:]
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
			pattern, options := splitFilter(line[2:])
			if strings.Contains(options, "domain=") {
				continue
			}
			switch strings.TrimSpace(pattern) {
			case "", "*", ".", "/":
				continue
			}
			if re, err := abpToRegex(pattern); err == nil {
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
		// Generic filters with a $domain= scope must be skipped: dropping the
		// option suffix would make them match unrelated URLs (that was blocking
		// every '.com/' URL, including example.com).
		pattern, options := splitFilter(line)
		if strings.Contains(options, "domain=") {
			continue
		}
		// Rules like `*$ping,third-party` match everything once the option
		// (which we cannot evaluate) is removed.
		switch strings.TrimSpace(pattern) {
		case "", "*", ".", "/":
			continue
		}
		// generic pattern
		if re, err := abpToRegex(pattern); err == nil {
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

// Load parses previously saved filter lists from disk.
func (e *Engine) Load() error {
	if err := os.MkdirAll(e.dir, 0o755); err != nil {
		return err
	}
	rs := newRuleSet()
	counts := map[string]int{}
	for _, l := range e.lists {
		data, err := os.ReadFile(listFile(e.dir, l.Name))
		if err != nil {
			continue
		}
		counts[l.Name] = rs.parse(string(data), l.Name)
	}
	e.mu.Lock()
	e.rs = rs
	for i := range e.lists {
		if c, ok := counts[e.lists[i].Name]; ok {
			e.lists[i].Count = c
		}
	}
	e.mu.Unlock()
	return nil
}

// Update downloads enabled filter lists, caches them to disk, and reloads rules.
func (e *Engine) Update() error {
	if err := os.MkdirAll(e.dir, 0o755); err != nil {
		return err
	}
	lists := e.Lists()
	counts := map[string]int{}
	for _, l := range lists {
		content, err := e.fetch(l.URL)
		if err != nil {
			log.Printf("fetch %s failed: %v", l.Name, err)
			// fall back to cached copy
			if data, rerr := os.ReadFile(listFile(e.dir, l.Name)); rerr == nil {
				content = string(data)
			} else {
				continue
			}
		} else {
			_ = os.WriteFile(listFile(e.dir, l.Name), []byte(content), 0o644)
		}
		rs := newRuleSet()
		counts[l.Name] = rs.parse(content, l.Name)
	}

	// Rebuild a combined rule set from all cached lists.
	rs := newRuleSet()
	totalCounts := map[string]int{}
	for _, l := range lists {
		if !l.Enabled {
			continue
		}
		data, err := os.ReadFile(listFile(e.dir, l.Name))
		if err != nil {
			continue
		}
		totalCounts[l.Name] = rs.parse(string(data), l.Name)
	}

	e.mu.Lock()
	e.rs = rs
	for i := range e.lists {
		if c, ok := totalCounts[e.lists[i].Name]; ok {
			e.lists[i].Count = c
		}
	}
	e.mu.Unlock()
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
