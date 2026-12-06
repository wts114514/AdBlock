package main

import (
	"sync"
	"sync/atomic"
	"time"
)

// LogEntry represents a single proxied request recorded for the UI.
type LogEntry struct {
	ID      int64  `json:"id"`
	Time    string `json:"time"`
	Method  string `json:"method"`
	Host    string `json:"host"`
	Path    string `json:"path"`
	Scheme  string `json:"scheme"`
	Status  int    `json:"status"`
	Blocked bool   `json:"blocked"`
	Bytes   int64  `json:"bytes"`
	Rule    string `json:"rule,omitempty"`
}

// Stats holds global counters of blocked/allowed requests.
type Stats struct {
	Blocked atomic.Int64
	Allowed atomic.Int64
	Bytes   atomic.Int64
}

func newStats() *Stats { return &Stats{} }

func (s *Stats) AddBlocked()  { s.Blocked.Add(1) }
func (s *Stats) AddAllowed()  { s.Allowed.Add(1) }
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
	if e.Time == "" {
		e.Time = time.Now().Format("15:04:05.000")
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
