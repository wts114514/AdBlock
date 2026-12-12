package main

import (
	"sort"
	"sync"
	"sync/atomic"
	"time"
)

// LogEntry represents a single proxied request recorded for the UI.
type LogEntry struct {
	ID           int64  `json:"id"`
	Ts           int64  `json:"ts"`
	Time         string `json:"time"`
	Method       string `json:"method"`
	Host         string `json:"host"`
	Path         string `json:"path"`
	URL          string `json:"url"`
	Scheme       string `json:"scheme"`
	Status       int    `json:"status"`
	Blocked      bool   `json:"blocked"`
	Bytes        int64  `json:"bytes"`
	Rule         string `json:"rule,omitempty"`
	Category     string `json:"category"`
	ResourceType string `json:"resource_type"`
	Source       string `json:"source,omitempty"`
}

// Stats holds global counters of blocked/allowed requests.
type Stats struct {
	Blocked atomic.Int64
	Allowed atomic.Int64
	Bytes   atomic.Int64
}

func newStats() *Stats { return &Stats{} }

func (s *Stats) AddBlocked() { s.Blocked.Add(1) }
func (s *Stats) AddAllowed() { s.Allowed.Add(1) }
func (s *Stats) AddBytes(n int64) {
	if n > 0 {
		s.Bytes.Add(n)
	}
}

func (s *Stats) Snapshot() map[string]int64 {
	return map[string]int64{
		"blocked": s.Blocked.Load(),
		"allowed": s.Allowed.Load(),
		"bytes":   s.Bytes.Load(),
	}
}

// LogBuffer is a fixed-capacity ring buffer of log entries.
type LogBuffer struct {
	mu      sync.Mutex
	entries []LogEntry
	cap     int
	nextID  int64
}

func newLogBuffer(capacity int) *LogBuffer {
	if capacity <= 0 {
		capacity = 1000
	}
	return &LogBuffer{cap: capacity, entries: make([]LogEntry, 0, capacity)}
}

func (b *LogBuffer) Append(e LogEntry) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.nextID++
	e.ID = b.nextID
	now := time.Now()
	if e.Ts == 0 {
		e.Ts = now.UnixMilli()
	}
	if e.Time == "" {
		e.Time = now.Format("15:04:05.000")
	}
	if len(b.entries) >= b.cap {
		copy(b.entries, b.entries[1:])
		b.entries = b.entries[:len(b.entries)-1]
	}
	b.entries = append(b.entries, e)
}

// Since returns entries whose ID is greater than after. If after is 0 returns all.
func (b *LogBuffer) Since(after int64) []LogEntry {
	b.mu.Lock()
	defer b.mu.Unlock()
	out := make([]LogEntry, 0, len(b.entries))
	for _, e := range b.entries {
		if e.ID > after {
			out = append(out, e)
		}
	}
	return out
}

func (b *LogBuffer) LastID() int64 {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.nextID
}

// DomainStat aggregates blocked requests for a single domain.
type DomainStat struct {
	Domain       string `json:"domain"`
	Count        int    `json:"count"`
	Category     string `json:"category"`
	LastSeen     int64  `json:"last_seen"`
	SampleURL    string `json:"sample_url"`
	Rule         string `json:"rule"`
	ResourceType string `json:"resource_type"`
}

// TimelinePoint is a one-minute aggregation bucket.
type TimelinePoint struct {
	T       int64 `json:"t"`
	Blocked int   `json:"blocked"`
	Allowed int   `json:"allowed"`
}

// Analysis is the payload for the deep-analysis page.
type Analysis struct {
	TotalBlocked  int             `json:"total_blocked"`
	TotalAllowed  int             `json:"total_allowed"`
	UniqueDomains int             `json:"unique_domains"`
	ByCategory    map[string]int  `json:"by_category"`
	TopDomains    []DomainStat    `json:"top_domains"`
	Timeline      []TimelinePoint `json:"timeline"`
	WindowMinutes int             `json:"window_minutes"`
}

// Analyze aggregates the ring buffer for the deep-analysis dashboard.
func (b *LogBuffer) Analyze(window time.Duration) Analysis {
	if window <= 0 {
		window = 30 * time.Minute
	}
	const bucket = time.Minute
	buckets := int(window / bucket)
	if buckets < 1 {
		buckets = 1
	}

	now := time.Now()
	start := now.Truncate(bucket).Add(-time.Duration(buckets-1) * bucket)

	result := Analysis{
		ByCategory:    map[string]int{},
		TopDomains:    []DomainStat{},
		WindowMinutes: buckets,
	}
	timeline := make([]TimelinePoint, buckets)
	for i := range timeline {
		timeline[i].T = start.Add(time.Duration(i) * bucket).UnixMilli()
	}

	type domAgg struct {
		stat DomainStat
	}
	domains := map[string]*domAgg{}

	b.mu.Lock()
	startMs := start.UnixMilli()
	for _, e := range b.entries {
		if e.Ts < startMs {
			continue
		}
		if e.Blocked {
			result.TotalBlocked++
			if e.Category == "" {
				result.ByCategory[CategoryOther]++
			} else {
				result.ByCategory[e.Category]++
			}
			if e.Host != "" {
				d, ok := domains[e.Host]
				if !ok {
					d = &domAgg{stat: DomainStat{
						Domain:       e.Host,
						Category:     e.Category,
						SampleURL:    e.URL,
						Rule:         e.Rule,
						ResourceType: e.ResourceType,
					}}
					domains[e.Host] = d
				}
				d.stat.Count++
				if e.Ts >= d.stat.LastSeen {
					d.stat.LastSeen = e.Ts
					d.stat.SampleURL = e.URL
					d.stat.Rule = e.Rule
					d.stat.ResourceType = e.ResourceType
				}
			}
		} else {
			result.TotalAllowed++
		}

		idx := int(time.UnixMilli(e.Ts).Sub(start) / bucket)
		if idx < 0 || idx >= len(timeline) {
			continue
		}
		if e.Blocked {
			timeline[idx].Blocked++
		} else {
			timeline[idx].Allowed++
		}
	}
	b.mu.Unlock()

	result.UniqueDomains = len(domains)
	for _, d := range domains {
		result.TopDomains = append(result.TopDomains, d.stat)
	}
	sort.Slice(result.TopDomains, func(i, j int) bool {
		if result.TopDomains[i].Count == result.TopDomains[j].Count {
			return result.TopDomains[i].Domain < result.TopDomains[j].Domain
		}
		return result.TopDomains[i].Count > result.TopDomains[j].Count
	})
	if len(result.TopDomains) > 30 {
		result.TopDomains = result.TopDomains[:30]
	}
	result.Timeline = timeline
	return result
}
