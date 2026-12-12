package main

import (
	"context"
	"crypto/tls"
	"flag"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"sync/atomic"
	"syscall"
	"time"
)

func defaultDataDir() string {
	if dir, err := os.UserConfigDir(); err == nil && dir != "" {
		return filepath.Join(dir, "AdBlock")
	}
	if home, err := os.UserHomeDir(); err == nil {
		return filepath.Join(home, ".adblock")
	}
	return "./adblock-data"
}

// runTrustSelfTest is executed in a child process with a scrubbed environment
// so it uses the real OS trust store rather than the merged bundle.
func runTrustSelfTest(dataDir string) int {
	ca, err := loadCA(filepath.Join(dataDir, "ca.crt"), filepath.Join(dataDir, "ca.key"))
	if err != nil {
		return 2
	}
	if caSelfTest(ca) {
		return 0
	}
	return 1
}

func monitorTrust(dataDir string, proxy *Proxy) {
	ticker := time.NewTicker(60 * time.Second)
	defer ticker.Stop()
	for range ticker.C {
		trusted := systemTrustsCA(dataDir)
		was := proxy.mitm.Swap(trusted)
		if was != trusted {
			if trusted {
				log.Printf("root CA is now trusted; HTTPS inspection enabled")
			} else {
				log.Printf("root CA is no longer trusted; HTTPS inspection paused (pages keep working via tunneling)")
			}
		}
	}
}

func main() {
	// Child mode used by systemTrustsCA.
	if len(os.Args) >= 3 && os.Args[1] == "-trust-selftest" {
		os.Exit(runTrustSelfTest(os.Args[2]))
	}

	proxyAddr := flag.String("proxy", ":8080", "HTTP/HTTPS (MITM) proxy listen address")
	apiAddr := flag.String("api", ":8081", "HTTP API listen address")
	dataDir := flag.String("datadir", defaultDataDir(), "data directory for CA cert and filter lists")
	dnsAddr := flag.String("dns", "", "optional DNS interception server listen address (e.g. :5353)")
	systemProxy := flag.Bool("sysproxy", false, "enable system proxy on startup")
	engineBin := flag.String("engine-bin", "", "path to the adblock-rust sidecar (auto-detected when empty)")
	flag.Parse()

	if err := os.MkdirAll(*dataDir, 0o755); err != nil {
		log.Fatalf("create data dir: %v", err)
	}

	ca, err := loadOrGenerateCA(*dataDir)
	if err != nil {
		log.Fatalf("load/generate CA: %v", err)
	}
	log.Printf("CA certificate ready at %s", ca.certPath)

	// Detect OS trust BEFORE pointing SSL_CERT_FILE at the merged bundle;
	// otherwise Go would trust its own CA and the check would be meaningless.
	trusted := systemTrustsCA(*dataDir)
	if trusted {
		log.Printf("root CA is trusted by the OS; HTTPS inspection enabled")
	} else {
		log.Printf("root CA is NOT trusted yet; HTTPS inspection is paused so normal pages still load")
	}

	bundlePath, err := buildMergedCABundle(*dataDir, ca)
	if err != nil {
		log.Printf("build merged CA bundle: %v", err)
	} else {
		log.Printf("merged CA bundle ready at %s", bundlePath)
	}
	roots := mergedRootPool(ca)

	stats := newStats()
	logs := newLogBuffer(4000)

	engine := NewEngine(filepath.Join(*dataDir, "filters"))
	engine.SetRootCAs(roots)
	if err := engine.Load(); err != nil {
		log.Printf("engine load (will fetch defaults): %v", err)
	}
	engine.StartAutoUpdate(24 * time.Hour)
	go func() {
		if err := engine.Update(); err != nil {
			log.Printf("rule update: %v", err)
		} else {
			log.Printf("rule update complete: %s", engine.Summary())
		}
	}()

	// Start the adblock-rust sidecar (if bundled) once the combined list exists.
	if bin := findEngineBinary(*engineBin); bin != "" {
		go func() {
			re, err := startRemoteEngine(bin, engine.CombinedPath())
			if err != nil {
				log.Printf("adblock-rust sidecar unavailable, using built-in engine: %v", err)
				return
			}
			engine.SetRemote(re)
			// Close the race where an update finished before the sidecar was
			// registered: always reload the combined file once it is attached.
			if err := re.Reload(); err != nil {
				log.Printf("adblock-rust initial reload failed: %v", err)
			}
			log.Printf("adblock-rust engine active (%s)", bin)
		}()
	} else {
		log.Printf("adblock-rust sidecar not found; using built-in engine")
	}

	enabled := &atomic.Bool{}
	enabled.Store(true)
	mitm := &atomic.Bool{}
	mitm.Store(trusted)

	proxy := &Proxy{
		ca:     ca,
		signer: newSigner(ca),
		engine: engine,
		stats:  stats,
		logs:   logs,
		enable: enabled,
		mitm:   mitm,
		transport: &http.Transport{
			Proxy: nil,
			DialContext: (&net.Dialer{
				Timeout:   15 * time.Second,
				KeepAlive: 30 * time.Second,
			}).DialContext,
			TLSClientConfig:       &tls.Config{RootCAs: roots, MinVersion: tls.VersionTLS12},
			MaxIdleConns:          300,
			MaxIdleConnsPerHost:   25,
			IdleConnTimeout:       90 * time.Second,
			TLSHandshakeTimeout:   15 * time.Second,
			ExpectContinueTimeout: 1 * time.Second,
		},
	}

	if *systemProxy {
		_ = SetSystemProxy(true, "127.0.0.1"+*proxyAddr)
	}

	api := newAPI(proxy, *dataDir)

	proxySrv := &http.Server{Addr: *proxyAddr, Handler: proxy, ReadHeaderTimeout: 60 * time.Second}
	apiSrv := &http.Server{Addr: *apiAddr, Handler: api.mux, ReadHeaderTimeout: 10 * time.Second}

	go func() {
		log.Printf("proxy listening on %s", *proxyAddr)
		if err := proxySrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("proxy server: %v", err)
		}
	}()
	go func() {
		log.Printf("api listening on %s", *apiAddr)
		if err := apiSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("api server: %v", err)
		}
	}()

	if *dnsAddr != "" {
		go func() {
			log.Printf("dns server listening on %s", *dnsAddr)
			if err := startDNSServer(*dnsAddr, engine); err != nil {
				log.Printf("dns server: %v", err)
			}
		}()
	}

	go monitorTrust(*dataDir, proxy)

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
	log.Printf("shutting down gracefully")

	engine.Close()
	_ = SetSystemProxy(false, "")

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = proxySrv.Shutdown(ctx)
	_ = apiSrv.Shutdown(ctx)
}
