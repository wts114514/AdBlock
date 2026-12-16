package main

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// CA holds the root certificate authority used to sign MITM leaf certificates.
type CA struct {
	Cert     *x509.Certificate
	Key      crypto.PrivateKey
	certPath string
	keyPath  string
}

func fileExists(p string) bool {
	_, err := os.Stat(p)
	return err == nil
}

func loadOrGenerateCA(dir string) (*CA, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	certPath := filepath.Join(dir, "ca.crt")
	keyPath := filepath.Join(dir, "ca.key")
	if fileExists(certPath) && fileExists(keyPath) {
		return loadCA(certPath, keyPath)
	}
	return generateCA(certPath, keyPath)
}

func generateCA(certPath, keyPath string) (*CA, error) {
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		return nil, fmt.Errorf("generate ca key: %w", err)
	}
	now := time.Now()
	tmpl := &x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject: pkix.Name{
			CommonName:   "AdBlock Local MITM CA",
			Organization: []string{"AdBlock"},
			Country:      []string{"US"},
		},
		NotBefore:             now.Add(-1 * time.Hour),
		NotAfter:              now.Add(10 * 365 * 24 * time.Hour),
		IsCA:                  true,
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageCRLSign,
		BasicConstraintsValid: true,
		MaxPathLen:            1,
		MaxPathLenZero:        false,
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		return nil, fmt.Errorf("create ca cert: %w", err)
	}
	certPEM := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	keyPEM := pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: x509.MarshalPKCS1PrivateKey(key)})
	if err := os.WriteFile(certPath, certPEM, 0o644); err != nil {
		return nil, err
	}
	if err := os.WriteFile(keyPath, keyPEM, 0o600); err != nil {
		return nil, err
	}
	return loadCA(certPath, keyPath)
}

func loadCA(certPath, keyPath string) (*CA, error) {
	certPEM, err := os.ReadFile(certPath)
	if err != nil {
		return nil, err
	}
	keyPEM, err := os.ReadFile(keyPath)
	if err != nil {
		return nil, err
	}
	certBlock, _ := pem.Decode(certPEM)
	if certBlock == nil {
		return nil, errors.New("invalid ca cert pem")
	}
	cert, err := x509.ParseCertificate(certBlock.Bytes)
	if err != nil {
		return nil, fmt.Errorf("parse ca cert: %w", err)
	}
	keyBlock, _ := pem.Decode(keyPEM)
	if keyBlock == nil {
		return nil, errors.New("invalid ca key pem")
	}
	var key crypto.PrivateKey
	if keyBlock.Type == "RSA PRIVATE KEY" {
		key, err = x509.ParsePKCS1PrivateKey(keyBlock.Bytes)
	} else if keyBlock.Type == "EC PRIVATE KEY" {
		key, err = x509.ParseECPrivateKey(keyBlock.Bytes)
	} else {
		key, err = x509.ParsePKCS8PrivateKey(keyBlock.Bytes)
	}
	if err != nil {
		return nil, fmt.Errorf("parse ca key: %w", err)
	}
	return &CA{Cert: cert, Key: key, certPath: certPath, keyPath: keyPath}, nil
}

// CertPEM returns the PEM-encoded CA certificate (for install / download).
func (c *CA) CertPEM() ([]byte, error) {
	return os.ReadFile(c.certPath)
}

// Signer dynamically generates and caches leaf certificates for MITM.
type Signer struct {
	ca    *CA
	mu    sync.Mutex
	cache map[string]*tls.Certificate
}

func newSigner(ca *CA) *Signer {
	return &Signer{ca: ca, cache: make(map[string]*tls.Certificate)}
}

func hostOnly(h string) string {
	h = strings.ToLower(strings.TrimSpace(h))
	if h == "" {
		return ""
	}
	if h2, _, err := net.SplitHostPort(h); err == nil {
		h = h2
	}
	return strings.TrimSuffix(h, ".")
}

func wildcardNames(host string) []string {
	host = hostOnly(host)
	if host == "" {
		return []string{"localhost"}
	}
	seen := map[string]bool{}
	out := []string{host}
	seen[host] = true
	parts := strings.Split(host, ".")
	for i := 1; i < len(parts); i++ {
		w := "*." + strings.Join(parts[i:], ".")
		if !seen[w] {
			seen[w] = true
			out = append(out, w)
		}
	}
	return out
}

func (s *Signer) GetCertificate(host string) (*tls.Certificate, error) {
	host = hostOnly(host)
	if host == "" {
		host = "localhost"
	}
	s.mu.Lock()
	if c, ok := s.cache[host]; ok {
		s.mu.Unlock()
		return c, nil
	}
	s.mu.Unlock()

	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return nil, err
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 128))
	if err != nil {
		return nil, err
	}
	now := time.Now()
	tmpl := &x509.Certificate{
		SerialNumber: serial,
		Subject:      pkix.Name{CommonName: host, Organization: []string{"AdBlock MITM"}},
		NotBefore:    now.Add(-1 * time.Hour),
		NotAfter:     now.Add(24 * 365 * time.Hour),
		KeyUsage:     x509.KeyUsageDigitalSignature | x509.KeyUsageKeyEncipherment,
		ExtKeyUsage:  []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		DNSNames:     wildcardNames(host),
	}
	if ip := net.ParseIP(host); ip != nil {
		tmpl.IPAddresses = []net.IP{ip}
		tmpl.DNSNames = []string{host}
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, s.ca.Cert, &key.PublicKey, s.ca.Key)
	if err != nil {
		return nil, fmt.Errorf("sign leaf: %w", err)
	}
	leaf, err := x509.ParseCertificate(der)
	if err != nil {
		return nil, err
	}
	cert := &tls.Certificate{
		Certificate: [][]byte{der, s.ca.Cert.Raw},
		PrivateKey:  key,
		Leaf:        leaf,
	}
	s.mu.Lock()
	s.cache[host] = cert
	s.mu.Unlock()
	return cert, nil
}

// Proxy is the MITM-capable HTTP forward proxy.
type Proxy struct {
	ca        *CA
	signer    *Signer
	engine    *Engine
	stats     *Stats
	logs      *LogBuffer
	enable    *atomic.Bool
	mitm      bool
	picker    *pickerState
	transport *http.Transport
}

type singleListener struct {
	conn net.Conn
	once sync.Once
}

func (l *singleListener) Accept() (net.Conn, error) {
	var c net.Conn
	l.once.Do(func() { c = l.conn })
	if c != nil {
		return c, nil
	}
	return nil, io.EOF
}
func (l *singleListener) Close() error   { return nil }
func (l *singleListener) Addr() net.Addr { return l.conn.LocalAddr() }

func (p *Proxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodConnect {
		p.handleConnect(w, r)
		return
	}
	p.handleHTTP(w, r, r.URL.Scheme)
}

func (p *Proxy) handleConnect(w http.ResponseWriter, r *http.Request) {
	hijacker, ok := w.(http.Hijacker)
	if !ok {
		http.Error(w, "hijack not supported", http.StatusInternalServerError)
		return
	}
	clientConn, _, err := hijacker.Hijack()
	if err != nil {
		return
	}
	defer clientConn.Close()

	host := r.URL.Hostname()
	hostForCert := host

	// Without MITM enabled, just tunnel raw bytes (still can block by host).
	if !p.mitm || !p.enable.Load() || !p.engine.ShouldMITM(host) {
		if _, err := clientConn.Write([]byte("HTTP/1.1 200 Connection Established\r\n\r\n")); err != nil {
			return
		}
		if p.engine.MatchHost(host) {
			p.stats.AddBlocked()
			p.logs.Append(LogEntry{Method: "CONNECT", Host: host, Path: "", Scheme: "https", Status: 0, Blocked: true})
			return
		}
		upstream, err := net.DialTimeout("tcp", r.URL.Host, 15*time.Second)
		if err != nil {
			return
		}
		defer upstream.Close()
		go io.Copy(upstream, clientConn)
		io.Copy(clientConn, upstream)
		return
	}

	if _, err := clientConn.Write([]byte("HTTP/1.1 200 Connection Established\r\n\r\n")); err != nil {
		return
	}

	tlsConfig := &tls.Config{
		GetCertificate: func(hello *tls.ClientHelloInfo) (*tls.Certificate, error) {
			h := hello.ServerName
			if h == "" {
				h = hostForCert
			}
			return p.signer.GetCertificate(h)
		},
		NextProtos: []string{"http/1.1"},
		MinVersion: tls.VersionTLS12,
	}
	tlsConn := tls.Server(clientConn, tlsConfig)
	if err := tlsConn.Handshake(); err != nil {
		return
	}
	defer tlsConn.Close()

	srv := &http.Server{
		Handler:           http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) { p.handleHTTP(w, req, "https") }),
		ReadHeaderTimeout: 30 * time.Second,
	}
	_ = srv.Serve(&singleListener{conn: tlsConn})
}

// countingWriter counts bytes written through it.
type countingWriter struct {
	w io.Writer
	n int64
}

func (c *countingWriter) Write(p []byte) (int, error) {
	n, err := c.w.Write(p)
	c.n += int64(n)
	return n, err
}

func copyHeader(dst, src http.Header) {
	for k, vv := range src {
		for _, v := range vv {
			dst.Add(k, v)
		}
	}
}

func (p *Proxy) handleHTTP(w http.ResponseWriter, r *http.Request, scheme string) {
	// The element picker talks to the proxy through same-origin URLs so the
	// browser never has to cross from https:// to the http API port.
	if strings.HasPrefix(r.URL.Path, "/__adblock/") {
		p.handleLocal(w, r)
		return
	}
	host := r.Host
	if host == "" {
		host = r.URL.Host
	}
	host = hostOnly(host)
	if scheme == "" {
		scheme = "http"
	}
	if r.URL.Scheme == "" {
		r.URL.Scheme = scheme
		r.URL.Host = host
	}
	r.RequestURI = ""
	r.URL.Opaque = ""

	rawURL := r.URL.String()
	blocked := p.enable.Load() && p.engine.Match(rawURL)

	if blocked {
		p.stats.AddBlocked()
		p.logs.Append(LogEntry{Method: r.Method, Host: host, Path: r.URL.Path, Scheme: scheme, Status: 204, Blocked: true, Rule: p.engine.MatchedRule(rawURL)})
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.WriteHeader(http.StatusNoContent)
		return
	}

	resp, err := p.transport.RoundTrip(r)
	if err != nil {
		p.logs.Append(LogEntry{Method: r.Method, Host: host, Path: r.URL.Path, Scheme: scheme, Status: 502, Blocked: false})
		http.Error(w, "bad gateway", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	// Element hiding: inject CSS and, while armed, the element picker.
	body := resp.Body
	contentType := resp.Header.Get("Content-Type")
	encoded := strings.TrimSpace(resp.Header.Get("Content-Encoding"))
	if strings.Contains(contentType, "text/html") && (encoded == "" || encoded == "identity") {
		css := p.engine.CSSFor(host)
		picker := p.picker != nil && p.picker.armed()
		if css != "" || picker {
			if data, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20)); err == nil {
				html := string(data)
				if css != "" {
					html = injectStyle(html, css)
				}
				if picker {
					html = injectPicker(html)
				}
				body = io.NopCloser(strings.NewReader(html))
				resp.Header.Del("Content-Length")
			}
		}
	}

	copyHeader(w.Header(), resp.Header)
	w.WriteHeader(resp.StatusCode)
	cw := &countingWriter{w: w}
	_, _ = io.Copy(cw, body)

	p.stats.AddAllowed()
	p.stats.AddBytes(cw.n)
	p.logs.Append(LogEntry{Method: r.Method, Host: host, Path: r.URL.Path, Scheme: scheme, Status: resp.StatusCode, Blocked: false, Bytes: cw.n})
}

// handleLocal serves the element picker's same-origin callbacks. Requests for
// /__adblock/* are answered here instead of being forwarded upstream.
func (p *Proxy) handleLocal(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	switch r.URL.Path {
	case "/__adblock/cosmetic":
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			_, _ = w.Write([]byte(`{"ok":false,"error":"POST required"}`))
			return
		}
		var body struct {
			Domain   string `json:"domain"`
			Selector string `json:"selector"`
		}
		if err := json.NewDecoder(io.LimitReader(r.Body, 8<<10)).Decode(&body); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"ok":false,"error":"invalid json"}`))
			return
		}
		if body.Domain == "" {
			body.Domain = hostOnly(r.Host)
		}
		rule, err := p.engine.AddCosmeticRule(body.Domain, body.Selector)
		if err != nil {
			w.WriteHeader(http.StatusBadRequest)
			_ = json.NewEncoder(w).Encode(map[string]interface{}{"ok": false, "error": err.Error()})
			return
		}
		p.logs.Append(LogEntry{
			Scheme:  "cosmetic",
			Host:    rule.Domain,
			Blocked: true,
			Rule:    rule.Domain + "##" + rule.Selector,
		})
		_ = json.NewEncoder(w).Encode(map[string]interface{}{"ok": true, "id": rule.ID, "rule": rule})
	case "/__adblock/picker/off":
		if p.picker != nil {
			p.picker.arm(false)
		}
		_, _ = w.Write([]byte(`{"ok":true}`))
	default:
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte(`{"ok":false,"error":"not found"}`))
	}
}

func injectStyle(html, css string) string {
	style := "<style>\n" + css + "\n</style>"
	lower := strings.ToLower(html)
	if idx := strings.Index(lower, "</head>"); idx >= 0 {
		return html[:idx] + style + html[idx:]
	}
	if idx := strings.Index(lower, "<body"); idx >= 0 {
		gt := strings.Index(html[idx:], ">")
		if gt >= 0 {
			pos := idx + gt + 1
			return html[:pos] + style + html[pos:]
		}
	}
	return style + html
}
