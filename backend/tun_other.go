//go:build !windows

package main

import "errors"

// TunController is a no-op on platforms without the Windows TUN backend.
type TunController struct{}

func newTunController(_ *Engine, _ *Stats, _ *LogBuffer, _ string) *TunController {
	return &TunController{}
}

func (t *TunController) Supported() bool   { return false }
func (t *TunController) Running() bool     { return false }
func (t *TunController) IsAdmin() bool     { return true }
func (t *TunController) LastError() string { return "" }
func (t *TunController) CleanupStale()     {}
func (t *TunController) Stop()             {}

func (t *TunController) Start() error {
	return errors.New("TUN mode is only available on Windows")
}
