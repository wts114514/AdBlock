package com.adblock.vpn

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.ProxyInfo
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.util.Log
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/**
 * A minimal VpnService tunnel that intercepts DNS traffic and forwards it to
 * the Go backend's resolver on 127.0.0.1:5353.
 *
 * Only the virtual DNS address is routed into the tunnel. All other traffic
 * keeps using the underlying network, so apps stay online even though HTTPS
 * deep inspection is unavailable without a system-trusted CA.
 */
class AdblockVpnService : VpnService() {

    companion object {
        const val ACTION_STOP = "com.adblock.vpn.action.STOP"
        private const val TAG = "AdblockVpn"
        private const val CHANNEL_ID = "adblock_vpn"
        private const val NOTIFICATION_ID = 0xADB
        private const val TUN_ADDRESS = "10.8.0.2"
        private const val DNS_ADDRESS = "10.8.0.1"
        private const val UPSTREAM_DNS = "127.0.0.1"
        private const val DNS_PORT = 53
        private const val LOCAL_DNS_PORT = 5353
        private const val HTTP_PROXY_HOST = "127.0.0.1"
        private const val HTTP_PROXY_PORT = 8080

        @Volatile
        var isRunning: Boolean = false
    }

    private var tun: ParcelFileDescriptor? = null
    private var input: FileInputStream? = null
    private var output: FileOutputStream? = null
    private val running = AtomicBoolean(false)
    private val writeLock = Any()

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            shutdown()
            stopSelf()
            return START_NOT_STICKY
        }

        startForeground(NOTIFICATION_ID, buildNotification())
        if (!running.get() && !startTunnel()) {
            Log.e(TAG, "unable to establish the VPN interface")
            shutdown()
            stopSelf()
            return START_NOT_STICKY
        }
        return START_STICKY
    }

    private fun startTunnel(): Boolean {
        val builder = Builder()
            .setSession("AdBlock")
            .setMtu(1500)
            .addAddress(TUN_ADDRESS, 32)
            // Route only the virtual resolver: other traffic bypasses the VPN.
            .addRoute(DNS_ADDRESS, 32)
            .addDnsServer(DNS_ADDRESS)
            .setBlocking(true)

        // Apps that honour the VPN's HTTP proxy talk to the Go proxy directly
        // (loopback is not routed through the tunnel). HTTPS stays tunneled.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            builder.setHttpProxy(ProxyInfo.buildDirectProxy(HTTP_PROXY_HOST, HTTP_PROXY_PORT))
        }

        val descriptor = try {
            builder.establish()
        } catch (error: Exception) {
            Log.e(TAG, "establish failed", error)
            null
        } ?: return false

        tun = descriptor
        input = FileInputStream(descriptor.fileDescriptor)
        output = FileOutputStream(descriptor.fileDescriptor)
        running.set(true)
        isRunning = true

        thread(name = "adblock-dns-reader", isDaemon = true) { readLoop() }
        return true
    }

    private fun readLoop() {
        val buffer = ByteArray(32_767)
        while (running.get()) {
            val length = try {
                input?.read(buffer) ?: -1
            } catch (error: Exception) {
                if (running.get()) Log.w(TAG, "tun read failed", error)
                -1
            }
            if (length <= 0) {
                if (!running.get()) break
                continue
            }
            try {
                handlePacket(buffer, length)
            } catch (error: Exception) {
                Log.w(TAG, "packet handling failed", error)
            }
        }
    }

    private fun handlePacket(buffer: ByteArray, length: Int) {
        // IPv4 only, UDP only.
        if ((buffer[0].toInt() and 0xf0) != 0x40) return
        val headerLength = (buffer[0].toInt() and 0x0f) * 4
        if (headerLength < 20 || length < headerLength + 8) return
        if ((buffer[9].toInt() and 0xff) != 17) return
        if (ipv4(buffer, 16) != DNS_ADDRESS) return

        val sourcePort = u16(buffer, headerLength)
        val destinationPort = u16(buffer, headerLength + 2)
        if (destinationPort != DNS_PORT) return

        val udpLength = u16(buffer, headerLength + 4)
        if (udpLength < 8) return
        val payloadLength = udpLength - 8
        if (headerLength + 8 + payloadLength > length) return

        val query = buffer.copyOfRange(headerLength + 8, headerLength + 8 + payloadLength)
        val client = ipv4(buffer, 12)
        thread(name = "adblock-dns-query", isDaemon = true) {
            forwardDns(query, client, sourcePort)
        }
    }

    private fun forwardDns(query: ByteArray, client: String, clientPort: Int) {
        var socket: DatagramSocket? = null
        try {
            socket = DatagramSocket()
            // Keep the resolver socket outside the tunnel to avoid a loop.
            protect(socket)
            socket.soTimeout = 4000
            val upstream = InetAddress.getByName(UPSTREAM_DNS)
            socket.send(DatagramPacket(query, query.size, upstream, LOCAL_DNS_PORT))

            val responseBuffer = ByteArray(4096)
            val response = DatagramPacket(responseBuffer, responseBuffer.size)
            socket.receive(response)
            if (response.length > 0) {
                writeResponse(client, clientPort, responseBuffer.copyOf(response.length))
            }
        } catch (error: Exception) {
            Log.w(TAG, "dns forwarding failed", error)
        } finally {
            try {
                socket?.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun writeResponse(client: String, clientPort: Int, payload: ByteArray) {
        val total = 20 + 8 + payload.size
        val packet = ByteArray(total)

        packet[0] = 0x45
        packet[2] = ((total shr 8) and 0xff).toByte()
        packet[3] = (total and 0xff).toByte()
        packet[8] = 64
        packet[9] = 17

        val sourceAddress = InetAddress.getByName(DNS_ADDRESS).address
        val destinationAddress = InetAddress.getByName(client).address
        System.arraycopy(sourceAddress, 0, packet, 12, 4)
        System.arraycopy(destinationAddress, 0, packet, 16, 4)

        val checksum = ipChecksum(packet, 20)
        packet[10] = ((checksum shr 8) and 0xff).toByte()
        packet[11] = (checksum and 0xff).toByte()

        // UDP header.
        packet[20] = ((DNS_PORT shr 8) and 0xff).toByte()
        packet[21] = (DNS_PORT and 0xff).toByte()
        packet[22] = ((clientPort shr 8) and 0xff).toByte()
        packet[23] = (clientPort and 0xff).toByte()
        packet[24] = (((payload.size + 8) shr 8) and 0xff).toByte()
        packet[25] = ((payload.size + 8) and 0xff).toByte()
        packet[26] = 0
        packet[27] = 0

        System.arraycopy(payload, 0, packet, 28, payload.size)

        synchronized(writeLock) {
            try {
                output?.write(packet)
            } catch (error: Exception) {
                Log.w(TAG, "tun write failed", error)
            }
        }
    }

    private fun ipChecksum(buffer: ByteArray, headerLength: Int): Int {
        var sum = 0
        var index = 0
        while (index < headerLength - 1) {
            sum += ((buffer[index].toInt() and 0xff) shl 8) or (buffer[index + 1].toInt() and 0xff)
            index += 2
        }
        while ((sum shr 16) != 0) {
            sum = (sum and 0xffff) + (sum shr 16)
        }
        return sum.inv() and 0xffff
    }

    private fun u16(buffer: ByteArray, offset: Int): Int =
        ((buffer[offset].toInt() and 0xff) shl 8) or (buffer[offset + 1].toInt() and 0xff)

    private fun ipv4(buffer: ByteArray, offset: Int): String =
        "${buffer[offset].toInt() and 0xff}." +
            "${buffer[offset + 1].toInt() and 0xff}." +
            "${buffer[offset + 2].toInt() and 0xff}." +
            "${buffer[offset + 3].toInt() and 0xff}"

    private fun buildNotification(): Notification {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(NotificationManager::class.java)
            val channel = NotificationChannel(
                CHANNEL_ID,
                "AdBlock VPN",
                NotificationManager.IMPORTANCE_LOW
            )
            channel.description = "DNS filtering is active"
            manager?.createNotificationChannel(channel)
        }

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }

        builder
            .setContentTitle("AdBlock")
            .setContentText("DNS filtering is active")
            .setSmallIcon(android.R.drawable.ic_lock_lock)
            .setOngoing(true)

        packageManager.getLaunchIntentForPackage(packageName)?.let { launch ->
            val pending = PendingIntent.getActivity(
                this,
                0,
                launch,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            builder.setContentIntent(pending)
        }

        return builder.build()
    }

    private fun shutdown() {
        running.set(false)
        isRunning = false
        try {
            input?.close()
        } catch (_: Exception) {
        }
        try {
            output?.close()
        } catch (_: Exception) {
        }
        try {
            tun?.close()
        } catch (_: Exception) {
        }
        input = null
        output = null
        tun = null
        try {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } catch (_: Exception) {
        }
    }

    override fun onRevoke() {
        shutdown()
        stopSelf()
    }

    override fun onDestroy() {
        shutdown()
        super.onDestroy()
    }
}
