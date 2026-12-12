package com.adblock.vpn

import android.app.Activity
import android.content.Intent
import android.net.VpnService
import android.util.Log
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/**
 * Bridges the webview to [AdblockVpnService].
 *
 * `start` either starts the tunnel or launches the system VPN consent dialog.
 * The UI polls `status` while the dialog is open, so it does not need to keep
 * a pending invoke around.
 */
@TauriPlugin
class AdblockVpnPlugin(private val activity: Activity) : Plugin(activity) {

    companion object {
        private const val TAG = "AdblockBackend"
        private const val BINARY_NAME = "libadblock-backend.so"
    }

    private val backendStarted = AtomicBoolean(false)

    /**
     * Tauri's shell plugin cannot spawn processes on Android, so the Go proxy
     * that was packaged into jniLibs is started here instead.
     */
    override fun load(webView: WebView) {
        startBackend()
    }

    private fun startBackend() {
        if (!backendStarted.compareAndSet(false, true)) return

        thread(name = "adblock-backend", isDaemon = true) {
            try {
                val binary = File(activity.applicationInfo.nativeLibraryDir, BINARY_NAME)
                if (!binary.exists()) {
                    Log.e(TAG, "backend binary missing at ${binary.absolutePath}")
                    return@thread
                }

                val process = ProcessBuilder(
                    binary.absolutePath,
                    "-proxy", "127.0.0.1:8080",
                    "-api", "127.0.0.1:8081",
                    "-dns", "127.0.0.1:5353",
                    // Android apps do not trust user CAs: tunnel HTTPS raw and
                    // rely on host/HTTP rules instead of breaking every site.
                    "-mitm=false",
                    "-datadir", activity.filesDir.absolutePath
                )
                    .redirectErrorStream(true)
                    .start()

                Log.i(TAG, "backend started")
                process.inputStream.bufferedReader().forEachLine { line ->
                    Log.i(TAG, line)
                }
            } catch (error: Exception) {
                Log.e(TAG, "failed to start backend", error)
            }
        }
    }

    @Command
    fun status(invoke: Invoke) {
        invoke.resolve(currentStatus())
    }

    @Command
    fun start(invoke: Invoke) {
        val prepareIntent = VpnService.prepare(activity)
        if (prepareIntent != null) {
            activity.startActivity(prepareIntent)
            val ret = JSObject()
            ret.put("status", "permission_required")
            ret.put("permissionGranted", false)
            invoke.resolve(ret)
            return
        }

        val intent = Intent(activity, AdblockVpnService::class.java)
        activity.startService(intent)
        invoke.resolve(currentStatus())
    }

    @Command
    fun stop(invoke: Invoke) {
        val intent = Intent(activity, AdblockVpnService::class.java)
        intent.action = AdblockVpnService.ACTION_STOP
        activity.startService(intent)
        val ret = JSObject()
        ret.put("status", "stopped")
        ret.put("permissionGranted", VpnService.prepare(activity) == null)
        invoke.resolve(ret)
    }

    private fun currentStatus(): JSObject {
        val ret = JSObject()
        ret.put("status", if (AdblockVpnService.isRunning) "running" else "stopped")
        ret.put("permissionGranted", VpnService.prepare(activity) == null)
        return ret
    }
}
