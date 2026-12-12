//go:build !windows && !darwin

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

// SetSystemProxy is not implemented on this platform.
func SetSystemProxy(enable bool, addr string) error {
	return fmt.Errorf("system proxy not supported on this platform")
}

// SetAutoStart is not implemented on this platform.
func SetAutoStart(enable bool) error {
	return fmt.Errorf("autostart not supported on this platform")
}

func runPrivileged(name string, args ...string) error {
	if os.Geteuid() == 0 {
		out, err := exec.Command(name, args...).CombinedOutput()
		if err != nil {
			return fmt.Errorf("%s: %s", err, strings.TrimSpace(string(out)))
		}
		return nil
	}
	if _, err := exec.LookPath("pkexec"); err == nil {
		if out, err := exec.Command("pkexec", append([]string{name}, args...)...).CombinedOutput(); err == nil {
			return nil
		} else if strings.Contains(string(out), "not found") {
			// fall through to sudo
		}
	}
	if _, err := exec.LookPath("sudo"); err == nil {
		out, err := exec.Command("sudo", append([]string{"-n", name}, args...)...).CombinedOutput()
		if err != nil {
			return fmt.Errorf("%s: %s", err, strings.TrimSpace(string(out)))
		}
		return nil
	}
	return fmt.Errorf("root privileges are required; run the command from the guide manually")
}

func installFile(src, dst string) error {
	if os.Geteuid() == 0 {
		data, err := os.ReadFile(src)
		if err != nil {
			return err
		}
		return os.WriteFile(dst, data, 0o644)
	}
	return runPrivileged("cp", src, dst)
}

// InstallCACert adds the MITM CA to the Linux system trust store on
// distributions that expose update-ca-certificates or update-ca-trust.
func InstallCACert(certPath string) error {
	abs, err := filepath.Abs(certPath)
	if err != nil {
		return err
	}
	if _, err := exec.LookPath("update-ca-certificates"); err == nil {
		if err := installFile(abs, "/usr/local/share/ca-certificates/adblock-local-ca.crt"); err != nil {
			return err
		}
		return runPrivileged("update-ca-certificates")
	}
	if _, err := exec.LookPath("update-ca-trust"); err == nil {
		if err := installFile(abs, "/etc/pki/ca-trust/source/anchors/adblock-local-ca.crt"); err != nil {
			return err
		}
		return runPrivileged("update-ca-trust", "extract")
	}
	return fmt.Errorf("automatic CA install is not supported on this distribution; install %s manually", abs)
}
