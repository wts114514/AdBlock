package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
)

// remoteEngine drives the adblock-rust sidecar over a newline-delimited JSON
// protocol on stdin/stdout. The sidecar is a thin Rust program linked against
// Brave's `adblock` crate; running it out of process keeps the Go proxy a
// CGO-free static binary while still using the real engine.
type remoteEngine struct {
	mu        sync.Mutex
	cmd       *exec.Cmd
	stdin     io.WriteCloser
	reader    *bufio.Reader
	dead      bool
	bin       string
	listsPath string
}

type remoteResponse struct {
	OK          bool     `json:"ok"`
	Error       string   `json:"error"`
	Blocked     bool     `json:"blocked"`
	Rule        string   `json:"rule"`
	Important   bool     `json:"important"`
	Exception   bool     `json:"exception"`
	Selectors   []string `json:"selectors"`
	Generichide bool     `json:"generichide"`
	Rules       int      `json:"rules"`
	Version     string   `json:"version"`
}

func tripleForPlatform() string {
	switch runtime.GOOS + "/" + runtime.GOARCH {
	case "windows/amd64":
		return "x86_64-pc-windows-msvc"
	case "windows/arm64":
		return "aarch64-pc-windows-msvc"
	case "darwin/arm64":
		return "aarch64-apple-darwin"
	case "darwin/amd64":
		return "x86_64-apple-darwin"
	case "linux/amd64":
		return "x86_64-unknown-linux-gnu"
	case "linux/arm64":
		return "aarch64-unknown-linux-gnu"
	}
	return ""
}

func engineBinaryNames() []string {
	ext := ""
	if runtime.GOOS == "windows" {
		ext = ".exe"
	}
	names := []string{"adblock-engine" + ext}
	if triple := tripleForPlatform(); triple != "" {
		names = append(names, "adblock-engine-"+triple+ext)
	}
	return names
}

// findEngineBinary locates the adblock-rust sidecar next to the Go executable,
// in the working directory, or in a local cargo target directory.
func findEngineBinary(explicit string) string {
	if explicit != "" {
		if fileExists(explicit) {
			return explicit
		}
		return ""
	}
	if env := os.Getenv("ADBLOCK_ENGINE_BIN"); env != "" {
		if fileExists(env) {
			return env
		}
	}
	exe, _ := os.Executable()
	exeDir := filepath.Dir(exe)
	cwd, _ := os.Getwd()

	var dirs []string
	if exeDir != "" {
		dirs = append(dirs,
			exeDir,
			filepath.Join(exeDir, "binaries"),
			filepath.Join(exeDir, "..", "Resources"),
			filepath.Join(exeDir, "..", "Resources", "binaries"),
		)
	}
	if cwd != "" {
		dirs = append(dirs, cwd,
			filepath.Join(cwd, "engine", "target", "release"),
			filepath.Join(cwd, "..", "engine", "target", "release"),
		)
	}
	for _, dir := range dirs {
		for _, name := range engineBinaryNames() {
			p := filepath.Join(dir, name)
			if fileExists(p) {
				return p
			}
		}
	}
	return ""
}

func startRemoteEngine(bin, listsPath string) (*remoteEngine, error) {
	cmd := exec.Command(bin, "-lists", listsPath)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		return nil, err
	}

	r := &remoteEngine{
		cmd:       cmd,
		stdin:     stdin,
		reader:    bufio.NewReaderSize(stdout, 1<<20),
		bin:       bin,
		listsPath: listsPath,
	}
	go func() {
		_ = cmd.Wait()
		r.markDead()
	}()

	resp, err := r.call(map[string]any{"cmd": "status"})
	if err != nil || !resp.OK {
		r.Close()
		if err == nil {
			err = fmt.Errorf("engine status failed: %s", resp.Error)
		}
		return nil, err
	}
	return r, nil
}

func (r *remoteEngine) markDeadLocked() {
	if r.dead {
		return
	}
	r.dead = true
	if r.stdin != nil {
		_ = r.stdin.Close()
	}
	if r.cmd != nil && r.cmd.Process != nil {
		_ = r.cmd.Process.Kill()
	}
}

func (r *remoteEngine) markDead() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.markDeadLocked()
}

func (r *remoteEngine) call(req map[string]any) (*remoteResponse, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.dead {
		return nil, fmt.Errorf("adblock-rust sidecar is not running")
	}
	data, err := json.Marshal(req)
	if err != nil {
		return nil, err
	}
	data = append(data, '\n')
	if _, err := r.stdin.Write(data); err != nil {
		r.markDeadLocked()
		return nil, err
	}
	line, err := r.reader.ReadBytes('\n')
	if err != nil {
		r.markDeadLocked()
		return nil, err
	}
	var resp remoteResponse
	if err := json.Unmarshal(line, &resp); err != nil {
		return nil, fmt.Errorf("bad engine response: %w", err)
	}
	if !resp.OK {
		return &resp, fmt.Errorf("engine: %s", strings.TrimSpace(resp.Error))
	}
	return &resp, nil
}

func (r *remoteEngine) Match(rawURL, sourceURL, resourceType string) (bool, string, error) {
	if resourceType == "" {
		resourceType = "other"
	}
	resp, err := r.call(map[string]any{
		"cmd":        "match",
		"url":        rawURL,
		"source_url": sourceURL,
		"type":       resourceType,
	})
	if err != nil {
		return false, "", err
	}
	return resp.Blocked, resp.Rule, nil
}

func (r *remoteEngine) Cosmetic(rawURL string) ([]string, error) {
	resp, err := r.call(map[string]any{"cmd": "cosmetic", "url": rawURL})
	if err != nil {
		return nil, err
	}
	return resp.Selectors, nil
}

func (r *remoteEngine) Reload() error {
	_, err := r.call(map[string]any{"cmd": "reload"})
	return err
}

func (r *remoteEngine) Status() (*remoteResponse, error) {
	return r.call(map[string]any{"cmd": "status"})
}

func (r *remoteEngine) Close() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.markDeadLocked()
}
