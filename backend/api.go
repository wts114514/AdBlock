package main

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
)

// Version is the backend/API version reported to the UI.
const Version = "1.0.11"

// API exposes control and telemetry endpoints for the desktop UI.
type API struct {
	proxy    *Proxy
	dataDir  string
	mux      *http.ServeMux
	updating atomic.Bool
	picker   *pickerState
	tun      *TunController
	settings *Settings
}

func newAPI(p *Proxy, dataDir string, tun *TunController) *API {
	settings := loadSettings(dataDir)
	a := &API{
		proxy:    p,
		dataDir:  dataDir,
		mux:      http.NewServeMux(),
		picker:   newPickerState(p.mitm),
		tun:      tun,
		settings: settings,
	}
	if p.picker == nil {
		p.picker = a.picker
	}
	a.routes()
	return a
}

func (a *API) routes() {
	a.mux.HandleFunc("/api/status", a.cors(a.handleStatus))
	a.mux.HandleFunc("/api/stats", a.cors(a.handleStats))
	a.mux.HandleFunc("/api/logs", a.cors(a.handleLogs))
	a.mux.HandleFunc("/api/toggle", a.cors(a.handleToggle))
	a.mux.HandleFunc("/api/rules", a.cors(a.handleRules))
	a.mux.HandleFunc("/api/subscriptions", a.cors(a.handleSubscriptions))
	a.mux.HandleFunc("/api/subscriptions/", a.cors(a.handleSubscription))
	a.mux.HandleFunc("/api/cosmetic-rules", a.cors(a.handleCosmeticRules))
	a.mux.HandleFunc("/api/cosmetic-rules/", a.cors(a.handleCosmeticRule))
	a.mux.HandleFunc("/api/picker", a.cors(a.handlePicker))
	a.mux.HandleFunc("/api/tun", a.cors(a.handleTun))
	a.mux.HandleFunc("/api/update", a.cors(a.handleUpdate))
	a.mux.HandleFunc("/api/cert", a.cors(a.handleCert))
	a.mux.HandleFunc("/api/install-ca", a.cors(a.handleInstallCA))
	a.mux.HandleFunc("/api/sysproxy", a.cors(a.handleSysProxy))
	a.mux.HandleFunc("/api/autostart", a.cors(a.handleAutoStart))
	a.mux.HandleFunc("/api/element.css", a.cors(a.handleCSS))
}

func (a *API) cors(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
		// Chromium's Private Network Access preflight: the desktop webview and
		// preview servers live in different address spaces.
		w.Header().Set("Access-Control-Allow-Private-Network", "true")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next(w, r)
	}
}

func writeJSON(w http.ResponseWriter, v interface{}) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	_ = json.NewEncoder(w).Encode(v)
}

func writeJSONStatus(w http.ResponseWriter, status int, v interface{}) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// caInstalled reports whether the MITM root CA was installed by the user.
func (a *API) caInstalled() bool {
	_, err := os.Stat(filepath.Join(a.dataDir, "ca-installed"))
	return err == nil
}

func (a *API) handleStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, map[string]interface{}{
		"enabled":      a.proxy.enable.Load(),
		"version":      Version,
		"rules":        a.proxy.engine.TotalRules(),
		"mitm":         a.proxy.mitm,
		"caTrusted":    a.caInstalled(),
		"mode":         a.settings.Mode,
		"tunSupported": a.tun.Supported(),
		"tunRunning":   a.tun.Running(),
		"isAdmin":      a.tun.IsAdmin(),
		"pickerArmed":  a.picker.armed(),
	})
}

func (a *API) handleStats(w http.ResponseWriter, r *http.Request) {
	s := a.proxy.stats.Snapshot()
	s["rules"] = int64(a.proxy.engine.TotalRules())
	writeJSON(w, s)
}

func (a *API) handleLogs(w http.ResponseWriter, r *http.Request) {
	after := int64(0)
	if v := r.URL.Query().Get("after"); v != "" {
		after, _ = strconv.ParseInt(v, 10, 64)
	}
	entries := a.proxy.logs.Since(after)
	writeJSON(w, map[string]interface{}{
		"last_id": a.proxy.logs.LastID(),
		"entries": entries,
	})
}

func (a *API) handleToggle(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, map[string]bool{"enabled": a.proxy.enable.Load()})
		return
	}
	var body struct {
		Enabled bool   `json:"enabled"`
		Addr    string `json:"addr"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	a.proxy.enable.Store(body.Enabled)
	addr := body.Addr
	if addr == "" {
		addr = "127.0.0.1:8080"
	}
	if err := SetSystemProxy(body.Enabled, addr); err != nil {
		writeJSON(w, map[string]interface{}{"enabled": body.Enabled, "error": err.Error()})
		return
	}
	writeJSON(w, map[string]bool{"enabled": body.Enabled})
}

func (a *API) handleRules(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		var body struct {
			ID      string `json:"id"`
			Name    string `json:"name"`
			Enabled bool   `json:"enabled"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err == nil {
			id := body.ID
			if id == "" {
				// Backwards compatible lookup by title.
				for _, s := range a.proxy.engine.Subscriptions() {
					if s.Title == body.Name {
						id = s.ID
					}
				}
			}
			if id != "" {
				if _, err := a.proxy.engine.UpdateSubscription(id, &body.Enabled, nil); err != nil {
					writeJSON(w, map[string]interface{}{"error": err.Error()})
					return
				}
			}
		}
	}
	writeJSON(w, map[string]interface{}{
		"subscriptions": a.proxy.engine.Subscriptions(),
		"lists":         a.proxy.engine.Subscriptions(),
		"total":         a.proxy.engine.TotalRules(),
		"dedup":         a.proxy.engine.Dedup(),
	})
}

func (a *API) handleSubscriptions(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet:
		writeJSON(w, map[string]interface{}{
			"subscriptions": a.proxy.engine.Subscriptions(),
			"total":         a.proxy.engine.TotalRules(),
			"dedup":         a.proxy.engine.Dedup(),
		})
	case http.MethodPost:
		var body struct {
			Title string `json:"title"`
			URL   string `json:"url"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeJSONStatus(w, http.StatusBadRequest, map[string]interface{}{"ok": false, "error": "invalid json"})
			return
		}
		sub, err := a.proxy.engine.AddSubscription(body.Title, body.URL)
		if err != nil {
			writeJSONStatus(w, http.StatusBadRequest, map[string]interface{}{"ok": false, "error": err.Error()})
			return
		}
		writeJSON(w, map[string]interface{}{"ok": true, "subscription": sub})
	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
	}
}

// subscriptionID extracts the :id (and optional trailing action) from the path.
func subscriptionID(path, action string) (string, bool) {
	rest := strings.TrimPrefix(path, "/api/subscriptions/")
	if action != "" {
		suffix := "/" + action
		if !strings.HasSuffix(rest, suffix) {
			return "", false
		}
		rest = strings.TrimSuffix(rest, suffix)
	}
	rest = strings.Trim(rest, "/")
	if rest == "" || strings.Contains(rest, "/") {
		return "", false
	}
	return rest, true
}

func (a *API) handleSubscription(w http.ResponseWriter, r *http.Request) {
	if id, ok := subscriptionID(r.URL.Path, "refresh"); ok && r.Method == http.MethodPost {
		sub, err := a.proxy.engine.RefreshSubscription(id)
		if err != nil {
			writeJSONStatus(w, http.StatusBadGateway, map[string]interface{}{"ok": false, "error": err.Error()})
			return
		}
		writeJSON(w, map[string]interface{}{"ok": true, "subscription": sub})
		return
	}

	id, ok := subscriptionID(r.URL.Path, "")
	if !ok {
		writeJSONStatus(w, http.StatusNotFound, map[string]interface{}{"ok": false, "error": "unknown subscription"})
		return
	}

	switch r.Method {
	case http.MethodPut, http.MethodPatch:
		var body struct {
			Enabled *bool   `json:"enabled"`
			Title   *string `json:"title"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeJSONStatus(w, http.StatusBadRequest, map[string]interface{}{"ok": false, "error": "invalid json"})
			return
		}
		sub, err := a.proxy.engine.UpdateSubscription(id, body.Enabled, body.Title)
		if err != nil {
			writeJSONStatus(w, http.StatusNotFound, map[string]interface{}{"ok": false, "error": err.Error()})
			return
		}
		writeJSON(w, map[string]interface{}{"ok": true, "subscription": sub})
	case http.MethodDelete:
		if err := a.proxy.engine.DeleteSubscription(id); err != nil {
			writeJSONStatus(w, http.StatusBadRequest, map[string]interface{}{"ok": false, "error": err.Error()})
			return
		}
		writeJSON(w, map[string]bool{"ok": true})
	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
	}
}

func (a *API) handleCosmeticRules(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		var body struct {
			Domain   string `json:"domain"`
			Selector string `json:"selector"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			writeJSONStatus(w, http.StatusBadRequest, map[string]interface{}{"ok": false, "error": "invalid json"})
			return
		}
		rule, err := a.proxy.engine.AddCosmeticRule(body.Domain, body.Selector)
		if err != nil {
			writeJSONStatus(w, http.StatusBadRequest, map[string]interface{}{"ok": false, "error": err.Error()})
			return
		}
		writeJSON(w, map[string]interface{}{"ok": true, "rule": rule})
		return
	}
	writeJSON(w, map[string]interface{}{
		"rules":     a.proxy.engine.CosmeticRules(),
		"mitm":      a.proxy.mitm,
		"caTrusted": a.caInstalled(),
	})
}

func (a *API) handleCosmeticRule(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	id := strings.TrimPrefix(r.URL.Path, "/api/cosmetic-rules/")
	if id == "" {
		writeJSONStatus(w, http.StatusNotFound, map[string]interface{}{"ok": false, "error": "rule not found"})
		return
	}
	if err := a.proxy.engine.DeleteCosmeticRule(id); err != nil {
		writeJSONStatus(w, http.StatusNotFound, map[string]interface{}{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (a *API) handlePicker(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		var body struct {
			Enabled bool `json:"enabled"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body.Enabled && !a.proxy.mitm {
			writeJSONStatus(w, http.StatusBadRequest, map[string]interface{}{
				"ok":    false,
				"error": "element picker requires HTTPS interception (MITM)",
			})
			return
		}
		a.picker.arm(body.Enabled)
	}
	writeJSON(w, map[string]interface{}{
		"armed":     a.picker.armed(),
		"mitm":      a.proxy.mitm,
		"caTrusted": a.caInstalled(),
	})
}

func (a *API) handleTun(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		var body struct {
			Enabled bool `json:"enabled"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body.Enabled {
			if err := a.tun.Start(); err != nil {
				a.settings.Mode = "system"
				a.settings.save(a.dataDir)
				// Never leave the user offline: fall back to the system proxy.
				_ = SetSystemProxy(true, "127.0.0.1:8080")
				writeJSONStatus(w, http.StatusBadRequest, map[string]interface{}{
					"ok":      false,
					"error":   err.Error(),
					"running": a.tun.Running(),
					"mode":    "system",
				})
				return
			}
			a.settings.Mode = "tun"
			_ = SetSystemProxy(false, "")
		} else {
			a.tun.Stop()
			a.settings.Mode = "system"
			_ = SetSystemProxy(true, "127.0.0.1:8080")
		}
		a.settings.save(a.dataDir)
	}
	writeJSON(w, map[string]interface{}{
		"supported": a.tun.Supported(),
		"running":   a.tun.Running(),
		"isAdmin":   a.tun.IsAdmin(),
		"mode":      a.settings.Mode,
		"error":     a.tun.LastError(),
	})
}

func (a *API) handleUpdate(w http.ResponseWriter, r *http.Request) {
	if a.updating.CompareAndSwap(false, true) {
		go func() {
			defer a.updating.Store(false)
			_ = a.proxy.engine.Update()
		}()
	}
	writeJSON(w, map[string]bool{"updating": true})
}

func (a *API) handleCert(w http.ResponseWriter, r *http.Request) {
	pem, err := a.proxy.ca.CertPEM()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/x-x509-ca-cert")
	w.Header().Set("Content-Disposition", `attachment; filename="AdBlock-CA.crt"`)
	_, _ = w.Write(pem)
}

func (a *API) handleInstallCA(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	certPath := filepath.Join(a.dataDir, "ca.crt")
	if err := InstallCACert(certPath); err != nil {
		writeJSON(w, map[string]interface{}{"ok": false, "error": err.Error()})
		return
	}
	_ = os.WriteFile(filepath.Join(a.dataDir, "ca-installed"), []byte(Version), 0o644)
	writeJSON(w, map[string]bool{"ok": true})
}

func (a *API) handleSysProxy(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		Enabled bool   `json:"enabled"`
		Addr    string `json:"addr"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	addr := body.Addr
	if addr == "" {
		addr = "127.0.0.1:8080"
	}
	if err := SetSystemProxy(body.Enabled, addr); err != nil {
		writeJSON(w, map[string]interface{}{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (a *API) handleAutoStart(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		Enabled bool `json:"enabled"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	if err := SetAutoStart(body.Enabled); err != nil {
		writeJSON(w, map[string]interface{}{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, map[string]bool{"ok": true})
}

func (a *API) handleCSS(w http.ResponseWriter, r *http.Request) {
	host := r.URL.Query().Get("host")
	w.Header().Set("Content-Type", "text/css; charset=utf-8")
	_, _ = w.Write([]byte(a.proxy.engine.CSSFor(host)))
}
