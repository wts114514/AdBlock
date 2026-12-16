//go:build windows

package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"log"
	"math/rand"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
	"golang.zx2c4.com/wintun"
)

const (
	tunAdapterName = "AdBlock TUN"
	tunTunnelType  = "AdBlock"
	tunAddress     = "10.8.0.1"
	tunMask        = "255.255.255.0"
	tunDNSAddress  = "10.8.0.2"
	tunDNSUpstream = "127.0.0.1:5353"

	tcpFIN = 0x01
	tcpSYN = 0x02
	tcpRST = 0x04
	tcpPSH = 0x08
	tcpACK = 0x10
)

var tunGUID = &windows.GUID{
	Data1: 0x8a4f2c71, Data2: 0x2d3e, Data3: 0x4b8f,
	Data4: [8]byte{0x9c, 0x11, 0x7a, 0x0d, 0x5e, 0x33, 0x21, 0x44},
}

// TunController owns the WinTun adapter, its routes and a watchdog that falls
// back to the system proxy whenever the tunnel stops working.
type TunController struct {
	engine  *Engine
	stats   *Stats
	logs    *LogBuffer
	dataDir string

	mu         sync.Mutex
	running    atomic.Bool
	lastErr    atomic.Value
	stopCh     chan struct{}
	adapter    *wintun.Adapter
	session    wintun.Session
	sessionOn  bool
	sendMu     sync.Mutex
	ifIndex    int
	physicalIP net.IP
	savedRoutes []savedRoute
	flows      map[string]*tcpFlow
	flowsMu    sync.Mutex
	udpConns   sync.Map
	readErrs   int
}

type savedRoute struct {
	Gateway   string
	Interface string
	Metric    int
}

func newTunController(engine *Engine, stats *Stats, logs *LogBuffer, dataDir string) *TunController {
	t := &TunController{
		engine:  engine,
		stats:   stats,
		logs:    logs,
		dataDir: dataDir,
		flows:   map[string]*tcpFlow{},
	}
	t.lastErr.Store("")
	return t
}

func (t *TunController) Supported() bool { return true }
func (t *TunController) Running() bool   { return t.running.Load() }

func (t *TunController) LastError() string {
	if v, ok := t.lastErr.Load().(string); ok {
		return v
	}
	return ""
}

func (t *TunController) setErr(msg string) { t.lastErr.Store(msg) }

var (
	modShell32        = windows.NewLazySystemDLL("shell32.dll")
	procIsUserAnAdmin = modShell32.NewProc("IsUserAnAdmin")
)

// IsAdmin reports whether the process runs elevated (required by WinTun).
func (t *TunController) IsAdmin() bool {
	r, _, _ := procIsUserAnAdmin.Call()
	return r != 0
}

func runCmd(name string, args ...string) (string, error) {
	cmd := exec.Command(name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	out, err := cmd.CombinedOutput()
	return string(out), err
}

func runPS(script string) (string, error) {
	return runCmd("powershell", "-NoProfile", "-NonInteractive", "-Command", script)
}

// loadWintunDLL pre-loads wintun.dll from the app directories so the lazy
// loader inside golang.zx2c4.com/wintun can bind to it.
func (t *TunController) loadWintunDLL() error {
	candidates := []string{}
	if exe, err := os.Executable(); err == nil {
		dir := filepath.Dir(exe)
		candidates = append(candidates,
			filepath.Join(dir, "wintun.dll"),
			filepath.Join(dir, "resources", "wintun.dll"),
		)
	}
	candidates = append(candidates,
		filepath.Join(t.dataDir, "wintun.dll"),
		"wintun.dll",
	)
	for _, c := range candidates {
		if c != "wintun.dll" {
			if _, err := os.Stat(c); err != nil {
				continue
			}
		}
		if _, err := windows.LoadLibraryEx(c, 0,
			windows.LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR|windows.LOAD_LIBRARY_SEARCH_SYSTEM32); err == nil {
			log.Printf("tun: loaded wintun.dll from %s (%s)", c, wintun.Version())
			return nil
		}
	}
	return errors.New("wintun.dll not found (expected next to the app or in resources/)")
}

// CleanupStale removes routes and adapters left behind by a crashed session.
func (t *TunController) CleanupStale() {
	if !t.IsAdmin() {
		return
	}
	t.cleanupStale()
}

func (t *TunController) cleanupStale() {
	_, _ = runCmd("netsh", "interface", "ipv4", "delete", "route", "0.0.0.0/0", tunAdapterName)
	_, _ = runPS(fmt.Sprintf(
		"Get-NetRoute -InterfaceAlias '%s' -ErrorAction SilentlyContinue | Remove-NetRoute -Confirm:$false -ErrorAction SilentlyContinue",
		tunAdapterName))
	if _, err := runPS(fmt.Sprintf("Get-NetAdapter -Name '%s' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Name", tunAdapterName)); err == nil {
		_, _ = runPS(fmt.Sprintf("Get-NetAdapter -Name '%s' -ErrorAction SilentlyContinue | Disable-NetAdapter -Confirm:$false -ErrorAction SilentlyContinue", tunAdapterName))
		_, _ = runPS(fmt.Sprintf("Get-PnpDevice -FriendlyName '%s' -ErrorAction SilentlyContinue | Remove-PnpDevice -Confirm:$false -ErrorAction SilentlyContinue", tunAdapterName))
		log.Printf("tun: removed stale adapter/routes for %q", tunAdapterName)
	}
}

// Start creates the adapter, installs the default route and starts the pump.
func (t *TunController) Start() error {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.running.Load() {
		return nil
	}
	t.setErr("")
	if !t.IsAdmin() {
		err := errors.New("TUN mode requires administrator privileges")
		t.setErr(err.Error())
		return err
	}
	if err := t.loadWintunDLL(); err != nil {
		t.setErr(err.Error())
		return err
	}
	t.cleanupStale()

	adapter, err := wintun.CreateAdapter(tunAdapterName, tunTunnelType, tunGUID)
	if err != nil {
		t.setErr(fmt.Sprintf("create adapter: %v", err))
		return fmt.Errorf("create adapter: %w", err)
	}
	session, err := adapter.StartSession(0x800000)
	if err != nil {
		_ = adapter.Close()
		t.setErr(fmt.Sprintf("start session: %v", err))
		return fmt.Errorf("start session: %w", err)
	}
	t.adapter = adapter
	t.session = session
	t.sessionOn = true
	t.flows = map[string]*tcpFlow{}

	// Give the adapter a moment to be registered by the network stack.
	t.ifIndex = detectInterfaceIndex(tunAdapterName)
	for i := 0; i < 20 && t.ifIndex == 0; i++ {
		time.Sleep(250 * time.Millisecond)
		t.ifIndex = detectInterfaceIndex(tunAdapterName)
	}
	if t.ifIndex == 0 {
		t.teardownLocked()
		err := errors.New("AdBlock TUN adapter did not come up")
		t.setErr(err.Error())
		return err
	}

	if err := t.configureInterface(); err != nil {
		t.teardownLocked()
		t.setErr(err.Error())
		return err
	}
	t.savedRoutes = readDefaultRoutes()
	if err := t.addDefaultRoute(); err != nil {
		t.teardownLocked()
		t.setErr(err.Error())
		return err
	}
	t.physicalIP = detectPhysicalIP()

	t.stopCh = make(chan struct{})
	t.readErrs = 0
	t.running.Store(true)
	go t.readLoop()
	go t.healthLoop()
	log.Printf("tun: adapter %q up (ifIndex=%d, ip=%s, dns=%s, physical=%v)", tunAdapterName, t.ifIndex, tunAddress, tunDNSAddress, t.physicalIP)
	return nil
}

// Stop restores routing and destroys the adapter.
func (t *TunController) Stop() {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.stopLocked()
}

func (t *TunController) stopLocked() {
	if !t.running.Load() {
		return
	}
	t.running.Store(false)
	if t.stopCh != nil {
		close(t.stopCh)
		t.stopCh = nil
	}
	t.teardownLocked()
	log.Printf("tun: stopped and routing restored")
}

func (t *TunController) teardownLocked() {
	// 1. Remove the TUN default route so traffic falls back to the physical NIC.
	_, _ = runCmd("netsh", "interface", "ipv4", "delete", "route", "0.0.0.0/0", tunAdapterName)
	if t.ifIndex != 0 {
		_, _ = runCmd("route", "delete", "0.0.0.0", "mask", "0.0.0.0", "if", strconv.Itoa(t.ifIndex))
	}
	// 2. Make sure the original default routes still exist.
	if !hasDefaultRoute() {
		for _, r := range t.savedRoutes {
			args := []string{"add", "0.0.0.0", "mask", "0.0.0.0", r.Gateway, "metric", strconv.Itoa(r.Metric)}
			if r.Interface != "" {
				args = append(args, "if", r.Interface)
			}
			_, _ = runCmd("route", args...)
		}
	}
	// 3. Close sockets, session and adapter, then drop the virtual device.
	t.flowsMu.Lock()
	for _, f := range t.flows {
		f.mu.Lock()
		if f.conn != nil {
			_ = f.conn.Close()
		}
		f.closed = true
		f.mu.Unlock()
	}
	t.flows = map[string]*tcpFlow{}
	t.flowsMu.Unlock()
	t.udpConns.Range(func(k, v any) bool {
		if c, ok := v.(*net.UDPConn); ok {
			_ = c.Close()
		}
		t.udpConns.Delete(k)
		return true
	})
	if t.sessionOn {
		t.session.End()
		t.sessionOn = false
	}
	if t.adapter != nil {
		_ = t.adapter.Close()
		t.adapter = nil
	}
	t.ifIndex = 0
	_, _ = runPS(fmt.Sprintf("Get-PnpDevice -FriendlyName '%s' -ErrorAction SilentlyContinue | Remove-PnpDevice -Confirm:$false -ErrorAction SilentlyContinue", tunAdapterName))
}

func (t *TunController) configureInterface() error {
	if out, err := runCmd("netsh", "interface", "ipv4", "set", "address",
		fmt.Sprintf("name=%s", tunAdapterName), "static", tunAddress, tunMask); err != nil {
		return fmt.Errorf("set address: %v (%s)", err, strings.TrimSpace(out))
	}
	if out, err := runCmd("netsh", "interface", "ipv4", "set", "dnsservers",
		fmt.Sprintf("name=%s", tunAdapterName), "static", tunDNSAddress, "primary"); err != nil {
		return fmt.Errorf("set dns: %v (%s)", err, strings.TrimSpace(out))
	}
	return nil
}

func (t *TunController) addDefaultRoute() error {
	args := []string{"interface", "ipv4", "add", "route", "0.0.0.0/0", tunAdapterName, "metric=1", "store=active"}
	out, err := runCmd("netsh", args...)
	if err != nil {
		// Fall back to the legacy route.exe syntax.
		out2, err2 := runCmd("route", "add", "0.0.0.0", "mask", "0.0.0.0", "0.0.0.0", "metric", "1", "if", strconv.Itoa(t.ifIndex))
		if err2 != nil {
			return fmt.Errorf("add default route: %v (%s / %s)", err, strings.TrimSpace(out), strings.TrimSpace(out2))
		}
	}
	return nil
}

func detectInterfaceIndex(name string) int {
	out, err := runCmd("netsh", "interface", "ipv4", "show", "interfaces")
	if err != nil {
		return 0
	}
	for _, line := range strings.Split(out, "\n") {
		if !strings.Contains(line, name) {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) > 0 {
			if idx, err := strconv.Atoi(fields[0]); err == nil {
				return idx
			}
		}
	}
	return 0
}

func readDefaultRoutes() []savedRoute {
	out, err := runCmd("route", "print", "-4")
	if err != nil {
		return nil
	}
	var routes []savedRoute
	for _, line := range strings.Split(out, "\n") {
		fields := strings.Fields(line)
		if len(fields) < 5 || fields[0] != "0.0.0.0" || fields[1] != "0.0.0.0" {
			continue
		}
		metric, _ := strconv.Atoi(fields[4])
		if fields[2] == "0.0.0.0" {
			continue // our own on-link route
		}
		routes = append(routes, savedRoute{Gateway: fields[2], Interface: fields[3], Metric: metric})
	}
	return routes
}

func hasDefaultRoute() bool {
	out, err := runCmd("route", "print", "-4")
	if err != nil {
		return true // be conservative: do not touch routing
	}
	for _, line := range strings.Split(out, "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 3 && fields[0] == "0.0.0.0" && fields[1] == "0.0.0.0" && fields[2] != "0.0.0.0" {
			return true
		}
	}
	return false
}

func detectPhysicalIP() net.IP {
	out, err := runPS(`(Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -ne $null -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1).IPv4Address.IPAddress`)
	if err != nil {
		return nil
	}
	ip := net.ParseIP(strings.TrimSpace(out))
	return ip
}

// ---------- packet pump ----------

func (t *TunController) readLoop() {
	event := t.session.ReadWaitEvent()
	for {
		select {
		case <-t.stopCh:
			return
		default:
		}
		packet, err := t.session.ReceivePacket()
		if err != nil {
			if errors.Is(err, windows.ERROR_NO_MORE_ITEMS) {
				_, _ = windows.WaitForSingleObject(event, 500)
				continue
			}
			t.readErrs++
			log.Printf("tun: receive failed (%d): %v", t.readErrs, err)
			if t.readErrs > 5 {
				t.failAndFallback(fmt.Errorf("tun read failed: %w", err))
				return
			}
			time.Sleep(200 * time.Millisecond)
			continue
		}
		t.readErrs = 0
		if len(packet) < 20 || packet[0]>>4 != 4 {
			t.session.ReleaseReceivePacket(packet)
			continue
		}
		data := make([]byte, len(packet))
		copy(data, packet)
		t.session.ReleaseReceivePacket(packet)
		go t.handleIPv4(data)
	}
}

// failAndFallback is the watchdog: stop the tunnel, then enable the system
// proxy so the user keeps (filtered) connectivity.
func (t *TunController) failAndFallback(err error) {
	if !t.running.Load() {
		return
	}
	t.setErr(err.Error())
	log.Printf("tun: %v - falling back to system proxy mode", err)
	t.Stop()
	if sErr := SetSystemProxy(true, "127.0.0.1:8080"); sErr != nil {
		log.Printf("tun: system proxy fallback failed: %v", sErr)
	}
}

func (t *TunController) healthLoop() {
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-t.stopCh:
			return
		case <-ticker.C:
			if !t.running.Load() {
				return
			}
			if !hasDefaultRoute() {
				// Something (VPN client, route change) removed our route.
				if err := t.addDefaultRoute(); err != nil {
					t.failAndFallback(fmt.Errorf("default route lost: %w", err))
					return
				}
				log.Printf("tun: default route restored")
			}
		}
	}
}

func (t *TunController) handleIPv4(pkt []byte) {
	ihl := int(pkt[0]&0x0F) * 4
	if ihl < 20 || len(pkt) < ihl+8 {
		return
	}
	srcIP := net.IP(pkt[12:16])
	dstIP := net.IP(pkt[16:20])
	proto := pkt[9]

	switch proto {
	case 17:
		srcPort := int(binary.BigEndian.Uint16(pkt[ihl:]))
		dstPort := int(binary.BigEndian.Uint16(pkt[ihl+2:]))
		udpLen := int(binary.BigEndian.Uint16(pkt[ihl+4:]))
		if udpLen < 8 || ihl+udpLen > len(pkt) {
			return
		}
		payload := pkt[ihl+8 : ihl+udpLen]
		if dstPort == 53 {
			t.handleDNS(srcIP, srcPort, payload)
			return
		}
		t.handleUDP(srcIP, srcPort, dstIP, dstPort, payload)
	case 6:
		srcPort := int(binary.BigEndian.Uint16(pkt[ihl:]))
		dstPort := int(binary.BigEndian.Uint16(pkt[ihl+2:]))
		seq := binary.BigEndian.Uint32(pkt[ihl+4:])
		ack := binary.BigEndian.Uint32(pkt[ihl+8:])
		offset := int(pkt[ihl+12]>>4) * 4
		flags := pkt[ihl+13]
		if offset < 20 || ihl+offset > len(pkt) {
			return
		}
		payload := pkt[ihl+offset:]
		t.handleTCP(srcIP, srcPort, dstIP, dstPort, seq, ack, flags, payload)
	}
}

func (t *TunController) writePacket(pkt []byte) {
	t.sendMu.Lock()
	defer t.sendMu.Unlock()
	buf, err := t.session.AllocateSendPacket(len(pkt))
	if err != nil {
		return
	}
	copy(buf, pkt)
	t.session.SendPacket(buf)
}

func (t *TunController) handleDNS(clientIP net.IP, clientPort int, query []byte) {
	conn, err := net.Dial("udp", tunDNSUpstream)
	if err != nil {
		return
	}
	defer conn.Close()
	_ = conn.SetDeadline(time.Now().Add(4 * time.Second))
	if _, err := conn.Write(query); err != nil {
		return
	}
	buf := make([]byte, 4096)
	n, err := conn.Read(buf)
	if err != nil {
		return
	}
	t.writePacket(buildUDPPacket(net.ParseIP(tunDNSAddress), 53, clientIP, clientPort, buf[:n]))
}

// handleUDP relays non-DNS datagrams and keeps a short-lived NAT mapping.
func (t *TunController) handleUDP(srcIP net.IP, srcPort int, dstIP net.IP, dstPort int, payload []byte) {
	if len(payload) == 0 {
		return
	}
	key := fmt.Sprintf("%s:%d-%s:%d", srcIP, srcPort, dstIP, dstPort)
	if v, ok := t.udpConns.Load(key); ok {
		if conn, ok := v.(*net.UDPConn); ok {
			_, _ = conn.Write(payload)
			return
		}
	}
	d := net.Dialer{Timeout: 5 * time.Second}
	if t.physicalIP != nil {
		d.LocalAddr = &net.UDPAddr{IP: t.physicalIP}
	}
	conn, err := d.Dial("udp", net.JoinHostPort(dstIP.String(), strconv.Itoa(dstPort)))
	if err != nil {
		return
	}
	udpConn, ok := conn.(*net.UDPConn)
	if !ok {
		_ = conn.Close()
		return
	}
	t.udpConns.Store(key, udpConn)
	_, _ = udpConn.Write(payload)
	go func() {
		defer func() {
			t.udpConns.Delete(key)
			_ = udpConn.Close()
		}()
		buf := make([]byte, 65535)
		for i := 0; i < 32; i++ {
			_ = udpConn.SetReadDeadline(time.Now().Add(30 * time.Second))
			n, err := udpConn.Read(buf)
			if err != nil {
				return
			}
			t.writePacket(buildUDPPacket(dstIP, dstPort, srcIP, srcPort, buf[:n]))
		}
	}()
}

// ---------- TCP relay ----------

type tcpFlow struct {
	clientIP   net.IP
	clientPort int
	serverIP   net.IP
	serverPort int

	mu          sync.Mutex
	closed      bool
	connecting  bool
	conn        net.Conn
	clientNext  uint32
	serverSeq   uint32
	buf         []byte
	lastActive  time.Time
}

func (t *TunController) handleTCP(srcIP net.IP, srcPort int, dstIP net.IP, dstPort int, seq, ack uint32, flags byte, payload []byte) {
	key := fmt.Sprintf("%s:%d-%s:%d", srcIP, srcPort, dstIP, dstPort)
	t.flowsMu.Lock()
	f := t.flows[key]
	if f == nil {
		if flags&tcpSYN == 0 {
			t.flowsMu.Unlock()
			return
		}
		f = &tcpFlow{
			clientIP:   append(net.IP{}, srcIP...),
			clientPort: srcPort,
			serverIP:   append(net.IP{}, dstIP...),
			serverPort: dstPort,
			lastActive: time.Now(),
		}
		t.flows[key] = f
	}
	t.flowsMu.Unlock()
	f.handle(t, seq, ack, flags, payload)
}

func (f *tcpFlow) handle(t *TunController, seq, ack uint32, flags byte, payload []byte) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.closed {
		return
	}
	f.lastActive = time.Now()

	if flags&tcpRST != 0 {
		f.closeLocked(t)
		return
	}
	if flags&tcpSYN != 0 && flags&tcpACK == 0 {
		f.clientNext = seq + 1
		f.serverSeq = rand.Uint32()
		t.writePacket(buildTCPPacket(f.serverIP, f.serverPort, f.clientIP, f.clientPort,
			f.serverSeq, f.clientNext, tcpSYN|tcpACK, payload))
		f.serverSeq++
		return
	}
	if flags&tcpFIN != 0 {
		t.writePacket(buildTCPPacket(f.serverIP, f.serverPort, f.clientIP, f.clientPort,
			f.serverSeq, f.clientNext, tcpFIN|tcpACK, nil))
		f.serverSeq++
		if f.conn != nil {
			if tcp, ok := f.conn.(*net.TCPConn); ok {
				_ = tcp.CloseWrite()
			}
		}
		return
	}
	if len(payload) == 0 {
		return
	}

	if seq == f.clientNext {
		f.clientNext += uint32(len(payload))
	} else if int32(seq-f.clientNext) < 0 {
		// Retransmission of data we already accepted.
		t.writePacket(buildTCPPacket(f.serverIP, f.serverPort, f.clientIP, f.clientPort,
			f.serverSeq, f.clientNext, tcpACK, nil))
		return
	} else {
		// Out of order: drop, the client will retransmit.
		return
	}

	if f.conn != nil {
		_, _ = f.conn.Write(payload)
	} else {
		f.buf = append(f.buf, payload...)
		if !f.connecting {
			host := extractHost(f.buf)
			if host != "" || len(f.buf) >= 16384 {
				f.connecting = true
				go f.dialAndFlush(t, host)
			}
		}
	}
	t.writePacket(buildTCPPacket(f.serverIP, f.serverPort, f.clientIP, f.clientPort,
		f.serverSeq, f.clientNext, tcpACK, nil))
}

func (f *tcpFlow) dialAndFlush(t *TunController, host string) {
	if host != "" {
		host = strings.ToLower(strings.TrimSuffix(host, "."))
		if t.engine.MatchHost(host) {
			t.stats.AddBlocked()
			t.logs.Append(LogEntry{Scheme: "tun", Host: host, Blocked: true, Rule: "tun"})
			log.Printf("tun: blocked %s (port %d)", host, f.serverPort)
			f.mu.Lock()
			f.resetLocked(t)
			f.mu.Unlock()
			return
		}
	}

	dialer := net.Dialer{Timeout: 10 * time.Second}
	if t.physicalIP != nil {
		dialer.LocalAddr = &net.TCPAddr{IP: t.physicalIP}
	}
	conn, err := dialer.Dial("tcp", net.JoinHostPort(f.serverIP.String(), strconv.Itoa(f.serverPort)))
	if err != nil {
		f.mu.Lock()
		f.resetLocked(t)
		f.mu.Unlock()
		return
	}

	f.mu.Lock()
	if f.closed {
		f.mu.Unlock()
		_ = conn.Close()
		return
	}
	f.conn = conn
	pending := f.buf
	f.buf = nil
	connectedAt := f.clientNext
	f.mu.Unlock()

	if len(pending) > 0 {
		_, _ = conn.Write(pending)
	}
	log.Printf("tun: tcp %s:%d -> %s (%s)", f.serverIP, f.serverPort, host, conn.RemoteAddr())
	go f.readUpstream(t, host)

	// Acknowledge everything buffered so the client keeps sending.
	f.mu.Lock()
	if !f.closed {
		t.writePacket(buildTCPPacket(f.serverIP, f.serverPort, f.clientIP, f.clientPort,
			f.serverSeq, connectedAt, tcpACK, nil))
	}
	f.mu.Unlock()
}

func (f *tcpFlow) readUpstream(t *TunController, host string) {
	buf := make([]byte, 32768)
	for {
		n, err := f.conn.Read(buf)
		if n > 0 {
			f.mu.Lock()
			if f.closed {
				f.mu.Unlock()
				return
			}
			chunk := make([]byte, n)
			copy(chunk, buf[:n])
			t.writePacket(buildTCPPacket(f.serverIP, f.serverPort, f.clientIP, f.clientPort,
				f.serverSeq, f.clientNext, tcpPSH|tcpACK, chunk))
			f.serverSeq += uint32(n)
			f.mu.Unlock()
			t.stats.AddBytes(int64(n))
			t.logs.Append(LogEntry{Scheme: "tun", Host: host, Method: "TCP", Status: 200, Bytes: int64(n)})
		}
		if err != nil {
			f.mu.Lock()
			if !f.closed {
				t.writePacket(buildTCPPacket(f.serverIP, f.serverPort, f.clientIP, f.clientPort,
					f.serverSeq, f.clientNext, tcpFIN|tcpACK, nil))
				f.serverSeq++
				f.closed = true
				if f.conn != nil {
					_ = f.conn.Close()
				}
			}
			f.mu.Unlock()
			return
		}
	}
}

func (f *tcpFlow) resetLocked(t *TunController) {
	if f.conn != nil {
		_ = f.conn.Close()
	}
	t.writePacket(buildTCPPacket(f.serverIP, f.serverPort, f.clientIP, f.clientPort,
		f.serverSeq, f.clientNext, tcpRST|tcpACK, nil))
	f.closed = true
}

func (f *tcpFlow) closeLocked(t *TunController) {
	if f.conn != nil {
		_ = f.conn.Close()
	}
	f.closed = true
}

// ---------- packet builders ----------

func checksum(data []byte) uint16 {
	var sum uint32
	for i := 0; i+1 < len(data); i += 2 {
		sum += uint32(binary.BigEndian.Uint16(data[i:]))
	}
	if len(data)%2 == 1 {
		sum += uint32(data[len(data)-1]) << 8
	}
	for sum>>16 != 0 {
		sum = (sum & 0xffff) + (sum >> 16)
	}
	return ^uint16(sum)
}

func pseudoHeader(srcIP, dstIP net.IP, proto byte, length int) []byte {
	ph := make([]byte, 12)
	copy(ph[0:4], srcIP.To4())
	copy(ph[4:8], dstIP.To4())
	ph[9] = proto
	binary.BigEndian.PutUint16(ph[10:], uint16(length))
	return ph
}

// buildUDPPacket builds an IPv4/UDP datagram.
func buildUDPPacket(srcIP net.IP, srcPort int, dstIP net.IP, dstPort int, payload []byte) []byte {
	udpLen := 8 + len(payload)
	total := 20 + udpLen
	pkt := make([]byte, total)
	pkt[0] = 0x45
	binary.BigEndian.PutUint16(pkt[2:], uint16(total))
	pkt[8] = 64
	pkt[9] = 17
	copy(pkt[12:16], srcIP.To4())
	copy(pkt[16:20], dstIP.To4())
	binary.BigEndian.PutUint16(pkt[10:], checksum(pkt[:20]))

	binary.BigEndian.PutUint16(pkt[20:], uint16(srcPort))
	binary.BigEndian.PutUint16(pkt[22:], uint16(dstPort))
	binary.BigEndian.PutUint16(pkt[24:], uint16(udpLen))
	copy(pkt[28:], payload)

	ph := pseudoHeader(srcIP, dstIP, 17, udpLen)
	buf := make([]byte, 0, len(ph)+udpLen)
	buf = append(buf, ph...)
	buf = append(buf, pkt[20:20+udpLen]...)
	cs := checksum(buf)
	if cs == 0 {
		cs = 0xffff
	}
	binary.BigEndian.PutUint16(pkt[26:], cs)
	return pkt
}

// buildTCPPacket builds an IPv4/TCP segment.
func buildTCPPacket(srcIP net.IP, srcPort int, dstIP net.IP, dstPort int, seq, ack uint32, flags byte, payload []byte) []byte {
	headerLen := 20
	tcpLen := headerLen + len(payload)
	total := 20 + tcpLen
	pkt := make([]byte, total)

	pkt[0] = 0x45
	binary.BigEndian.PutUint16(pkt[2:], uint16(total))
	pkt[8] = 64
	pkt[9] = 6
	copy(pkt[12:16], srcIP.To4())
	copy(pkt[16:20], dstIP.To4())
	binary.BigEndian.PutUint16(pkt[10:], checksum(pkt[:20]))

	binary.BigEndian.PutUint16(pkt[20:], uint16(srcPort))
	binary.BigEndian.PutUint16(pkt[22:], uint16(dstPort))
	binary.BigEndian.PutUint32(pkt[24:], seq)
	binary.BigEndian.PutUint32(pkt[28:], ack)
	pkt[32] = byte(headerLen/4) << 4
	pkt[33] = flags
	binary.BigEndian.PutUint16(pkt[34:], 65535) // window
	copy(pkt[40:], payload)

	ph := pseudoHeader(srcIP, dstIP, 6, tcpLen)
	buf := make([]byte, 0, len(ph)+tcpLen)
	buf = append(buf, ph...)
	buf = append(buf, pkt[20:20+tcpLen]...)
	binary.BigEndian.PutUint16(pkt[36:], checksum(buf))
	return pkt
}

// ---------- host sniffing ----------

// extractHost returns the SNI hostname (TLS) or Host header (HTTP) of the
// first client bytes, so IP-only TUN traffic can still be matched by domain.
func extractHost(b []byte) string {
	if len(b) == 0 {
		return ""
	}
	if b[0] == 0x16 {
		return extractSNI(b)
	}
	return extractHTTPHost(b)
}

func extractSNI(b []byte) string {
	if len(b) < 9 || b[0] != 0x16 || b[5] != 0x01 {
		return ""
	}
	p := 9 + 2 + 32 // record header + handshake header + client version + random
	if p >= len(b) {
		return ""
	}
	sidLen := int(b[p])
	p += 1 + sidLen
	if p+2 > len(b) {
		return ""
	}
	csLen := int(binary.BigEndian.Uint16(b[p:]))
	p += 2 + csLen
	if p >= len(b) {
		return ""
	}
	compLen := int(b[p])
	p += 1 + compLen
	if p+2 > len(b) {
		return ""
	}
	extLen := int(binary.BigEndian.Uint16(b[p:]))
	p += 2
	end := p + extLen
	if end > len(b) {
		end = len(b)
	}
	for p+4 <= end {
		etype := binary.BigEndian.Uint16(b[p:])
		elen := int(binary.BigEndian.Uint16(b[p+2:]))
		p += 4
		if p+elen > end {
			break
		}
		if etype == 0 && elen >= 5 {
			d := b[p : p+elen]
			nameLen := int(binary.BigEndian.Uint16(d[3:]))
			if 5+nameLen <= len(d) {
				return string(d[5 : 5+nameLen])
			}
		}
		p += elen
	}
	return ""
}

func extractHTTPHost(b []byte) string {
	if !bytes.Contains(b[:min(len(b), 16)], []byte("HTTP/")) {
		return ""
	}
	s := string(b)
	if i := strings.Index(s, "\r\n\r\n"); i >= 0 {
		s = s[:i]
	}
	for _, line := range strings.Split(s, "\n")[1:] {
		line = strings.TrimSpace(line)
		if len(line) > 5 && strings.EqualFold(line[:5], "host:") {
			host := strings.TrimSpace(line[5:])
			if h, _, err := net.SplitHostPort(host); err == nil {
				return h
			}
			return host
		}
	}
	return ""
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}

