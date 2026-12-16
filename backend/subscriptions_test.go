package main

import (
	"os"
	"path/filepath"
	"testing"
)

func TestDedupeAcrossLists(t *testing.T) {
	dir := t.TempDir()
	e := NewEngine(dir)
	if err := os.MkdirAll(filepath.Join(dir, "filters"), 0o755); err != nil {
		t.Fatal(err)
	}
	write := func(id, content string) {
		if err := os.WriteFile(e.cacheFile(id), []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("list-a", "||ads.example.com^\n||same.example^\n! a comment\n\n")
	write("list-b", "||same.example^\n||tracker.example^\n")

	e.subs = []Subscription{
		{ID: "list-a", Title: "A", Enabled: true},
		{ID: "list-b", Title: "B", Enabled: true},
	}
	if err := e.Reload(); err != nil {
		t.Fatalf("reload: %v", err)
	}

	d := e.Dedup()
	if d.Raw != 4 {
		t.Errorf("raw = %d, want 4", d.Raw)
	}
	if d.Unique != 3 {
		t.Errorf("unique = %d, want 3", d.Unique)
	}
	if d.Duplicates != 1 {
		t.Errorf("duplicates = %d, want 1", d.Duplicates)
	}
	if !e.MatchHost("same.example") || !e.MatchHost("tracker.example") {
		t.Errorf("merged rules are not matching")
	}
	if got := e.TotalRules(); got != 3 {
		t.Errorf("TotalRules = %d, want 3", got)
	}

	// Disabling a list must drop its unique rules from the merged set.
	if _, err := e.UpdateSubscription("list-b", boolPtr(false), nil); err != nil {
		t.Fatal(err)
	}
	if e.MatchHost("tracker.example") {
		t.Errorf("disabled list still matches")
	}
	if d := e.Dedup(); d.Unique != 2 || d.Duplicates != 0 {
		t.Errorf("dedup after disable = %+v", d)
	}
}

func TestSubscriptionURLDeduplication(t *testing.T) {
	dir := t.TempDir()
	e := NewEngine(dir)
	e.subs = []Subscription{}
	if err := e.Reload(); err != nil {
		t.Fatal(err)
	}
	if err := validateSubscriptionURL("ftp://example.com/list.txt"); err == nil {
		t.Errorf("expected ftp url to be rejected")
	}
	if err := validateSubscriptionURL("https://example.com/list.txt"); err != nil {
		t.Errorf("unexpected error: %v", err)
	}
}

func TestCosmeticRuleLifecycle(t *testing.T) {
	dir := t.TempDir()
	e := NewEngine(dir)
	if err := e.Load(); err != nil {
		t.Fatal(err)
	}
	rule, err := e.AddCosmeticRule("example.com", ".ad-box")
	if err != nil {
		t.Fatalf("add: %v", err)
	}
	if css := e.CSSFor("www.example.com"); css == "" {
		t.Errorf("custom rule not applied to subdomain")
	}
	if err := e.DeleteCosmeticRule(rule.ID); err != nil {
		t.Fatalf("delete: %v", err)
	}
	if css := e.CSSFor("example.com"); css != "" {
		t.Errorf("rule still applied after delete: %q", css)
	}
	if _, err := e.AddCosmeticRule("example.com", "div{x:y}"); err == nil {
		t.Errorf("expected invalid selector to be rejected")
	}
}

func boolPtr(v bool) *bool { return &v }
