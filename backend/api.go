package main

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"runtime"
	"strconv"
	"sync/atomic"
	"time"
)

// API exposes control and telemetry endpoints for the desktop UI.
type API struct {
	proxy    *Proxy
	dataDir  string
	mux      *http.ServeMux
	updating atomic.Bool
}

func newAPI(p *Proxy, dataDir string) *API {
	a := &API{proxy: p, dataDir: dataDir, mux: http.NewServeMux()}
	a.routes()
	return a
}

func (a *API) routes() {
	a.mux.HandleFunc("/api/status", a.cors(a.handleStatus))
	a.mux.HandleFunc("/api/stats", a.cors(a.handleStats))
	a.mux.HandleFunc("/api/logs", a.cors(a.handleLogs))
	a.mux.HandleFunc("/api/analysis", a.cors(a.handleAnalysis))
	a.mux.HandleFunc("/api/toggle", a.cors(a.handleToggle))
	a.mux.HandleFunc("/api/rules", a.cors(a.handleRules))
	a.mux.HandleFunc("/api/update", a.cors(a.handleUpdate))
	a.mux.HandleFunc("/api/cert", a.cors(a.handleCert))
	a.mux.HandleFunc("/api/ca-status", a.cors(a.handleCAStatus))
	a.mux.HandleFunc("/api/install-ca", a.cors(a.handleInstallCA))
	a.mux.HandleFunc("/api/sysproxy", a.cors(a.handleSysProxy))
	a.mux.HandleFunc("/api/autostart", a.cors(a.handleAutoStart))
	a.mux.HandleFunc("/api/element.css", a.cors(a.handleCSS))
}

func (a *API) cors(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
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

func (a *API) handleStatus(w http.ResponseWriter, r *http.Request) {
	updated := ""
	if t := a.proxy.engine.LastUpdated(); !t.IsZero() {
		updated = t.UTC().Format(time.RFC3339)
	}
	writeJSON(w, map[string]interface{}{
		"enabled":       a.proxy.enable.Load(),
		"mitm":          a.proxy.mitm.Load(),
		"version":       "1.0.0",
		"rules":         a.proxy.engine.TotalRules(),
		"engine":        a.proxy.engine.EngineKind(),
		"lists_updated": updated,
		"updating":      a.updating.Load(),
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

func (a *API) handleAnalysis(w http.ResponseWriter, r *http.Request) {
	window := 30 * time.Minute
	if v := r.URL.Query().Get("minutes"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 1440 {
			window = time.Duration(n) * time.Minute
		}
	}
	writeJSON(w, a.proxy.logs.Analyze(window))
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
			Name    string `json:"name"`
			Enabled bool   `json:"enabled"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err == nil && body.Name != "" {
			a.proxy.engine.SetListEnabled(body.Name, body.Enabled)
			go func() { _ = a.proxy.engine.Update() }()
		}
	}
	updated := ""
	if t := a.proxy.engine.LastUpdated(); !t.IsZero() {
		updated = t.UTC().Format(time.RFC3339)
	}
	writeJSON(w, map[string]interface{}{
		"lists":        a.proxy.engine.Lists(),
		"total":        a.proxy.engine.TotalRules(),
		"last_updated": updated,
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

func (a *API) handleCAStatus(w http.ResponseWriter, r *http.Request) {
	trusted := systemTrustsCA(a.dataDir)
	a.proxy.mitm.Store(trusted)
	ca := a.proxy.ca
	writeJSON(w, map[string]interface{}{
		"trusted":   trusted,
		"mitm":      trusted,
		"subject":   ca.Cert.Subject.CommonName,
		"sha256":    fingerprintSHA256(ca.Cert.Raw),
		"not_after": ca.Cert.NotAfter.UTC().Format(time.RFC3339),
		"cert_path": ca.certPath,
		"platform":  runtime.GOOS,
	})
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
	trusted := systemTrustsCA(a.dataDir)
	a.proxy.mitm.Store(trusted)
	writeJSON(w, map[string]interface{}{"ok": true, "trusted": trusted})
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
