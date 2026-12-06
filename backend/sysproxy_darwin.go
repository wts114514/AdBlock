//go:build darwin

package main

import (
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// primaryNetworkDevice guesses the active network service name used by networksetup.
func primaryNetworkDevice() string {
	// Try common service names; networksetup -listallnetworkservices could be parsed.
	for _, name := range []string{"Wi-Fi", "Ethernet", "USB 10/100/1000 LAN"} {
		return name
	}
	return "Wi-Fi"
}

func runCmd(name string, args ...string) error {
	cmd := exec.Command(name, args...)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Run()
}

// SetSystemProxy configures the macOS system HTTP/HTTPS proxy via networksetup.
func SetSystemProxy(enable bool, addr string) error {
	dev := primaryNetworkDevice()
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return fmt.Errorf("invalid proxy addr %q: %w", addr, err)
	}
	if enable {
		if err := runCmd("networksetup", "-setwebproxy", dev, host, port); err != nil {
			return err
		}
		if err := runCmd("networksetup", "-setsecurewebproxy", dev, host, port); err != nil {
			return err
		}
		if err := runCmd("networksetup", "-setwebproxystate", dev, "on"); err != nil {
			return err
		}
		if err := runCmd("networksetup", "-setsecurewebproxystate", dev, "on"); err != nil {
			return err
		}
		if err := runCmd("networksetup", "-setproxybypassdomains", dev, "localhost", "127.0.0.1", "*.local"); err != nil {
			return err
		}
	} else {
		_ = runCmd("networksetup", "-setwebproxystate", dev, "off")
		_ = runCmd("networksetup", "-setsecurewebproxystate", dev, "off")
	}
	return nil
}

// SetAutoStart installs/removes a LaunchAgent for login startup.
func SetAutoStart(enable bool) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return err
	}
	plistDir := filepath.Join(home, "Library", "LaunchAgents")
	if err := os.MkdirAll(plistDir, 0o755); err != nil {
		return err
	}
	plist := filepath.Join(plistDir, "com.adblock.app.plist")
	if !enable {
		return os.Remove(plist)
	}
	content := fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.adblock.app</string>
  <key>ProgramArguments</key>
  <array><string>%s</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><false/>
</dict>
</plist>`, exe)
	return os.WriteFile(plist, []byte(content), 0o644)
}

// InstallCACert imports the MITM CA into the macOS System keychain and trusts it.
func InstallCACert(certPath string) error {
	abs, err := filepath.Abs(certPath)
	if err != nil {
		return err
	}
	out, err := exec.Command("security", "add-trusted-cert", "-d", "-r", "trustRoot",
		"-k", "/Library/Keychains/System.keychain", abs).CombinedOutput()
	if err != nil {
		return fmt.Errorf("%s: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}
