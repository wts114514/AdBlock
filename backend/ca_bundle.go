package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// systemBundlePaths lists the well-known PEM bundles that contain the OS
// root store on Linux and macOS. Windows does not use a PEM bundle (Go reads
// the registry stores instead), so this list is empty there.
func systemBundlePaths() []string {
	switch runtime.GOOS {
	case "linux":
		return []string{
			"/etc/ssl/certs/ca-certificates.crt",
			"/etc/pki/tls/certs/ca-bundle.crt",
			"/etc/ssl/ca-bundle.pem",
			"/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem",
			"/etc/ssl/cert.pem",
		}
	case "darwin":
		return []string{
			"/etc/ssl/cert.pem",
			"/usr/local/etc/openssl/cert.pem",
			"/opt/homebrew/etc/openssl@3/cert.pem",
		}
	default:
		return nil
	}
}

// buildMergedCABundle writes a PEM bundle that contains the system roots plus
// the locally generated MITM CA. When a system PEM bundle is available it is
// copied verbatim (so no root is lost) and SSL_CERT_FILE is pointed at the
// merged file. This makes every Go TLS client in this process trust the MITM
// CA without having to wait for an OS trust-store reload.
//
// Note: SSL_CERT_FILE only affects certificate verification performed by this
// Go process. Browsers still need the CA installed in the OS/browser trust
// store; that is handled separately by the Certificate page.
func buildMergedCABundle(dir string, ca *CA) (string, error) {
	caPEM, err := ca.CertPEM()
	if err != nil {
		return "", err
	}

	var buf bytes.Buffer
	copiedSystem := false
	for _, p := range systemBundlePaths() {
		data, err := os.ReadFile(p)
		if err == nil && len(data) > 0 {
			buf.Write(data)
			if data[len(data)-1] != '\n' {
				buf.WriteByte('\n')
			}
			copiedSystem = true
			break
		}
	}
	buf.Write(caPEM)
	if len(caPEM) > 0 && caPEM[len(caPEM)-1] != '\n' {
		buf.WriteByte('\n')
	}

	path := filepath.Join(dir, "ca-bundle.pem")
	if err := os.WriteFile(path, buf.Bytes(), 0o644); err != nil {
		return "", err
	}
	if copiedSystem {
		// Only set SSL_CERT_FILE when the bundle actually contains the system
		// roots; otherwise we would accidentally restrict trust to our own CA.
		_ = os.Setenv("SSL_CERT_FILE", path)
	}
	_ = os.Setenv("ADBLOCK_CA_BUNDLE", path)
	return path, nil
}

// mergedRootPool returns the system root pool with the MITM CA appended. It is
// used explicitly on outbound transports so behaviour does not depend on the
// platform's SSL_CERT_FILE support.
func mergedRootPool(ca *CA) *x509.CertPool {
	pool, err := x509.SystemCertPool()
	if err != nil || pool == nil {
		pool = x509.NewCertPool()
	}
	pool.AddCert(ca.Cert)
	return pool
}

// cleanTrustEnv removes variables that would make a child process trust the
// merged bundle instead of the real OS trust store.
func cleanTrustEnv() []string {
	env := os.Environ()
	out := make([]string, 0, len(env))
	for _, kv := range env {
		key := kv
		if i := strings.IndexByte(kv, '='); i >= 0 {
			key = kv[:i]
		}
		switch key {
		case "SSL_CERT_FILE", "SSL_CERT_DIR", "ADBLOCK_CA_BUNDLE":
			continue
		}
		out = append(out, kv)
	}
	return out
}

// systemTrustsCA reports whether the real OS trust store accepts a certificate
// signed by our CA. It runs a self-test in a child process whose environment is
// scrubbed of SSL_CERT_FILE, because this process intentionally trusts the CA
// for its own outbound connections and that would otherwise mask the answer.
func systemTrustsCA(dataDir string) bool {
	exe, err := os.Executable()
	if err != nil {
		return false
	}
	ctx, cancel := context.WithTimeout(context.Background(), 8*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, exe, "-trust-selftest", dataDir)
	cmd.Env = cleanTrustEnv()
	cmd.Stdout = io.Discard
	cmd.Stderr = io.Discard
	return cmd.Run() == nil
}

// caSelfTest performs a real TLS handshake against a loopback server whose
// leaf certificate is signed by ca, using the default (system) root pool.
func caSelfTest(ca *CA) bool {
	const host = "adblock-trust-check.adblock.local"
	signer := newSigner(ca)
	cert, err := signer.GetCertificate(host)
	if err != nil {
		return false
	}

	ln, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{
		Certificates: []tls.Certificate{*cert},
		MinVersion:   tls.VersionTLS12,
	})
	if err != nil {
		return false
	}
	defer ln.Close()

	serverDone := make(chan struct{})
	go func() {
		defer close(serverDone)
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		if tc, ok := conn.(*tls.Conn); ok {
			_ = tc.SetDeadline(time.Now().Add(3 * time.Second))
			_ = tc.Handshake()
		}
	}()

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	dialer := &tls.Dialer{Config: &tls.Config{ServerName: host, MinVersion: tls.VersionTLS12}}
	conn, err := dialer.DialContext(ctx, "tcp", ln.Addr().String())
	if err != nil {
		<-serverDone
		return false
	}
	_ = conn.Close()
	<-serverDone
	return true
}

func fingerprintSHA256(der []byte) string {
	sum := sha256.Sum256(der)
	parts := make([]string, len(sum))
	for i, b := range sum {
		parts[i] = fmt.Sprintf("%02X", b)
	}
	return strings.Join(parts, ":")
}
