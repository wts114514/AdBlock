//go:build windows

package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
)

const internetSettings = `HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings`
const runKey = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`

func reg(args ...string) error {
	cmd := exec.Command("reg", args...)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Run()
}

// SetSystemProxy toggles the Windows system proxy via the registry.
func SetSystemProxy(enable bool, addr string) error {
	if enable {
		if err := reg("add", internetSettings, "/v", "ProxyEnable", "/t", "REG_DWORD", "/d", "1", "/f"); err != nil {
			return err
		}
		if err := reg("add", internetSettings, "/v", "ProxyServer", "/t", "REG_SZ", "/d", addr, "/f"); err != nil {
			return err
		}
		if err := reg("add", internetSettings, "/v", "ProxyOverride", "/t", "REG_SZ", "/d", "localhost;127.0.0.1;<local>", "/f"); err != nil {
			return err
		}
	} else {
		if err := reg("add", internetSettings, "/v", "ProxyEnable", "/t", "REG_DWORD", "/d", "0", "/f"); err != nil {
			return err
		}
	}
	// Notify the system that settings changed.
	_ = exec.Command("rundll32.exe", "inetcpl.cpl,ClearMyTracksByProcess", "8").Run()
	return nil
}

// SetAutoStart registers/removes the app from HKCU Run for login startup.
func SetAutoStart(enable bool) error {
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	if enable {
		return reg("add", runKey, "/v", "AdBlock", "/t", "REG_SZ", "/d", fmt.Sprintf(`"%s"`, exe), "/f")
	}
	return reg("delete", runKey, "/v", "AdBlock", "/f")
}

// InstallCACert imports the MITM CA into the Windows trusted root store.
func InstallCACert(certPath string) error {
	abs, err := filepath.Abs(certPath)
	if err != nil {
		return err
	}
	out, err := exec.Command("certutil", "-addstore", "-f", "Root", abs).CombinedOutput()
	if err != nil {
		return fmt.Errorf("%s: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}
