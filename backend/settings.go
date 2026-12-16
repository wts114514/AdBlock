package main

import (
	"encoding/json"
	"os"
	"path/filepath"
)

// Settings holds persistent user choices (currently the interception mode).
type Settings struct {
	Mode string `json:"mode"` // "system" (HTTP proxy) or "tun"
}

func loadSettings(dir string) *Settings {
	s := &Settings{Mode: "system"}
	if data, err := os.ReadFile(filepath.Join(dir, "settings.json")); err == nil {
		_ = json.Unmarshal(data, s)
	}
	if s.Mode != "tun" {
		s.Mode = "system"
	}
	return s
}

func (s *Settings) save(dir string) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	data, err := json.MarshalIndent(s, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, "settings.json"), data, 0o644)
}
