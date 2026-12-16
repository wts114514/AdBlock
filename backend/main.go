package main

import (
	"context"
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

func main() {
	proxyAddr := flag.String("proxy", ":8080", "HTTP/HTTPS (MITM) proxy listen address")
	apiAddr := flag.String("api", ":8081", "HTTP API listen address")
	dataDir := flag.String("datadir", defaultDataDir(), "data directory for CA cert and filter lists")
	dnsAddr := flag.String("dns", "127.0.0.1:5353", "DNS interception server listen address (empty = disabled)")
	systemProxy := flag.Bool("sysproxy", false, "enable system proxy on startup")
	mitmEnabled := flag.Bool("mitm", true, "enable HTTPS MITM interception (false = plain CONNECT tunnel)")
	flag.Parse()

	if err := os.MkdirAll(*dataDir, 0o755); err != nil {
		log.Fatalf("create data dir: %v", err)
	}

	ca, err := loadOrGenerateCA(*dataDir)
	if err != nil {
		log.Fatalf("load/generate CA: %v", err)
	}
	log.Printf("CA certificate ready at %s", ca.certPath)

	stats := newStats()
	logs := newLogBuffer(3000)

	engine := NewEngine(filepath.Join(*dataDir, "filters"))
	if err := engine.Load(); err != nil {
		log.Printf("engine load (will fetch defaults): %v", err)
	}
	go func() {
		if err := engine.Update(); err != nil {
			log.Printf("rule update: %v", err)
		} else {
			log.Printf("rule update complete: %s", engine.Summary())
		}
	}()

	enabled := &atomic.Bool{}
	enabled.Store(true)

	proxy := &Proxy{
		ca:     ca,
		signer: newSigner(ca),
		engine: engine,
		stats:  stats,
		logs:   logs,
		enable: enabled,
		mitm:   *mitmEnabled,
		transport: &http.Transport{
			Proxy: nil,
			DialContext: (&net.Dialer{
				Timeout:   15 * time.Second,
				KeepAlive: 30 * time.Second,
			}).DialContext,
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

	tun := newTunController(engine, stats, logs, *dataDir)
	// Remove routes/adapters left behind by a previous crash before doing
	// anything else, otherwise a stale default route would black-hole traffic.
	tun.CleanupStale()

	api := newAPI(proxy, *dataDir, tun)

	if api.settings.Mode == "tun" {
		if err := tun.Start(); err != nil {
			log.Printf("TUN start failed (%v); falling back to system proxy", err)
			api.settings.Mode = "system"
			_ = api.settings.save(*dataDir)
			_ = SetSystemProxy(true, "127.0.0.1"+*proxyAddr)
		} else {
			_ = SetSystemProxy(false, "")
		}
	}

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
			if err := startDNSServer(*dnsAddr, engine, stats, logs); err != nil {
				log.Printf("dns server: %v", err)
			}
		}()
	}

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
	log.Printf("shutting down gracefully")

	// Restore networking first: drop TUN routes, then disable the system proxy.
	tun.Stop()
	// Best-effort: disable system proxy on exit if we enabled it.
	_ = SetSystemProxy(false, "")

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_ = proxySrv.Shutdown(ctx)
	_ = apiSrv.Shutdown(ctx)
}
