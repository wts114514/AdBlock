package com.adblock.app

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.util.Log

/**
 * Entry point for the Android VPN/backend bootstrap.
 *
 * The first launch shows the system VPN consent dialog. Once consent is
 * granted [AdBlockVpnService] is started, which spawns the Go backend from
 * `applicationInfo.nativeLibraryDir` and establishes the TUN device.
 */
object AdBlockVpn {
    const val REQUEST_CODE = 0xADB

    private const val TAG = "AdBlockVpn"

    fun maybeStart(activity: Activity) {
        try {
            val consent = VpnService.prepare(activity)
            if (consent != null) {
                activity.startActivityForResult(consent, REQUEST_CODE)
            } else {
                startService(activity)
            }
        } catch (t: Throwable) {
            Log.e(TAG, "failed to prepare VPN", t)
        }
    }

    fun onConsentResult(context: Context, granted: Boolean) {
        if (granted) {
            startService(context)
        } else {
            Log.w(TAG, "VPN consent denied; DNS filtering disabled")
        }
    }

    private fun startService(context: Context) {
        val intent = Intent(context, AdBlockVpnService::class.java)
        context.startService(intent)
    }
}
