//go:build !windows && !darwin

package main

import "fmt"

// SetSystemProxy is not implemented on this platform.
func SetSystemProxy(enable bool, addr string) error {
	return fmt.Errorf("system proxy not supported on this platform")
}

// SetAutoStart is not implemented on this platform.
func SetAutoStart(enable bool) error {
	return fmt.Errorf("autostart not supported on this platform")
}

// InstallCACert is not implemented on this platform.
func InstallCACert(certPath string) error {
	return fmt.Errorf("CA auto-install not supported on this platform; install %s manually", certPath)
}
