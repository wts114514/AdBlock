package main

import (
	"encoding/json"
	"errors"
	"os"
	"strings"
	"time"
)

// CosmeticRule hides a CSS selector on a domain; created by the element picker.
type CosmeticRule struct {
	ID        string `json:"id"`
	Domain    string `json:"domain"`
	Selector  string `json:"selector"`
	CreatedAt string `json:"createdAt"`
}

type cosmeticFileModel struct {
	Rules []CosmeticRule `json:"rules"`
}

func loadCosmeticRules(path string) []CosmeticRule {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var model cosmeticFileModel
	if err := json.Unmarshal(data, &model); err != nil {
		return nil
	}
	return model.Rules
}

func (e *Engine) saveCosmeticRulesLocked() error {
	if err := os.MkdirAll(e.dir, 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(cosmeticFileModel{Rules: e.custom}, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(e.cosmeticFile(), data, 0o644)
}

// CosmeticRules returns the user defined element-hiding rules.
func (e *Engine) CosmeticRules() []CosmeticRule {
	e.mu.RLock()
	defer e.mu.RUnlock()
	out := make([]CosmeticRule, len(e.custom))
	copy(out, e.custom)
	return out
}

func validSelector(sel string) bool {
	sel = strings.TrimSpace(sel)
	if sel == "" || len(sel) > 512 {
		return false
	}
	if strings.ContainsAny(sel, "\n\r{}<>") {
		return false
	}
	return true
}

// AddCosmeticRule stores a rule and applies it to the live rule set, so the
// current page can hide the element without a reload.
func (e *Engine) AddCosmeticRule(domain, selector string) (CosmeticRule, error) {
	domain = strings.ToLower(strings.TrimSpace(domain))
	selector = strings.TrimSpace(selector)
	if domain == "" {
		return CosmeticRule{}, errors.New("domain is required")
	}
	if !validSelector(selector) {
		return CosmeticRule{}, errors.New("invalid css selector")
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	for _, r := range e.custom {
		if r.Domain == domain && r.Selector == selector {
			return r, nil
		}
	}
	rule := CosmeticRule{
		ID:        newRuleID(domain, selector),
		Domain:    domain,
		Selector:  selector,
		CreatedAt: time.Now().Format(time.RFC3339),
	}
	e.custom = append(e.custom, rule)
	e.rs.addCosmetic(domain, selector)
	_ = e.saveCosmeticRulesLocked()
	return rule, nil
}

// DeleteCosmeticRule removes a rule and rebuilds the CSS index.
func (e *Engine) DeleteCosmeticRule(id string) error {
	e.mu.Lock()
	defer e.mu.Unlock()
	for i := range e.custom {
		if e.custom[i].ID != id {
			continue
		}
		e.custom = append(e.custom[:i], e.custom[i+1:]...)
		e.buildRuleSetLocked()
		_ = e.saveCosmeticRulesLocked()
		return nil
	}
	return errors.New("rule not found")
}

func newRuleID(domain, selector string) string {
	sum := fnv64(domain + "##" + selector)
	const digits = "0123456789abcdefghijklmnopqrstuvwxyz"
	var b strings.Builder
	for i := 0; i < 8; i++ {
		b.WriteByte(digits[sum%36])
		sum /= 36
	}
	return b.String()
}
