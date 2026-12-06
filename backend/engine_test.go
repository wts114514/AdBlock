package main

import "testing"

func TestEngineMatchDomainRules(t *testing.T) {
	rs := newRuleSet()
	rs.parse("||example.com^\n||ads.example.org^\n", "test")

	cases := map[string]bool{
		"http://example.com/":                    true,
		"https://example.com:38090/index.html":   true,
		"http://www.example.com/foo":             true,
		"http://sub.www.example.com/x":           true,
		"http://example.org/":                    false,
		"http://notexample.com/":                 false,
		"http://example.com.evil.com/":           false,
		"http://ads.example.org/track.js":        true,
	}
	for u, want := range cases {
		if got, _ := rs.Match(u); got != want {
			t.Errorf("Match(%q) = %v, want %v", u, got, want)
		}
	}
}

func TestEngineMatchRegexAndException(t *testing.T) {
	rs := newRuleSet()
	rs.parse("/banner\\.js$/\n||ads.example.com^\n@@||allow.example.com^\n", "test")

	if got, _ := rs.Match("http://x.com/banner.js"); !got {
		t.Errorf("expected regex rule to match banner.js")
	}
	// regex with trailing $options must still match (options ignored).
	rs2 := newRuleSet()
	rs2.parse("/\\.gif$/$image\n", "test")
	if got, _ := rs2.Match("http://x.com/pixel.gif"); !got {
		t.Errorf("expected regex-with-options to match pixel.gif")
	}
	if got, _ := rs.Match("http://ads.example.com/x"); !got {
		t.Errorf("expected domain rule to match ads.example.com")
	}
	if got, _ := rs.Match("http://allow.example.com/ad"); got {
		t.Errorf("expected exception to unblock allow.example.com")
	}
}

func TestEngineReverseLabels(t *testing.T) {
	if got := reverseLabels("a.b.example.com"); got != "com.example.b.a" {
		t.Errorf("reverseLabels = %q", got)
	}
}
