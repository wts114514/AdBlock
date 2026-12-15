package com.adblock.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.net.ProxyInfo
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import android.provider.Settings
import android.util.Log
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress

/**
 * Android side of the AdBlock stack.
 *
 * Responsibilities:
 *  - spawn the Go backend living in `nativeLibraryDir/libadblock_backend.so`
 *  - establish a TUN device whose only DNS server is a virtual address
 *  - forward UDP/53 packets read from the TUN to 127.0.0.1:15353 (Go DNS;
 *    5353 is taken by Android's mDNS daemon)
 *  - point the system HTTP proxy at 127.0.0.1:8080 on Android 10+
 */
class AdBlockVpnService : VpnService() {
    companion object {
        private const val TAG = "AdBlockVpn"
        private const val CHANNEL_ID = "adblock-vpn"
        private const val NOTIFICATION_ID = 1
        private const val BACKEND_NAME = "libadblock_backend.so"
        private const val DNS_UPSTREAM_HOST = "127.0.0.1"
        private const val DNS_UPSTREAM_PORT = 15353
        private const val PROXY_HOST = "127.0.0.1"
        private const val PROXY_PORT = 8080
        private const val TUN_ADDRESS = "10.0.0.1"
        private const val DNS_VIRTUAL_ADDRESS = "10.0.0.2"
    }

    private var tun: ParcelFileDescriptor? = null
    private var backend: Process? = null
    @Volatile private var running = false

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (running) {
            return START_STICKY
        }
        running = true
        try {
            startForeground(NOTIFICATION_ID, buildNotification())
        } catch (t: Throwable) {
            Log.w(TAG, "startForeground failed", t)
        }
        Thread({ runVpn() }, "adblock-vpn").start()
        return START_STICKY
    }

    override fun onRevoke() {
        stopVpn()
        super.onRevoke()
    }

    override fun onDestroy() {
        stopVpn()
        super.onDestroy()
    }

    private fun stopVpn() {
        running = false
        try {
            tun?.close()
        } catch (t: Throwable) {
            Log.w(TAG, "close tun failed", t)
        }
        tun = null
        backend?.destroy()
        backend = null
        try {
            stopForeground(true)
        } catch (t: Throwable) {
            Log.w(TAG, "stopForeground failed", t)
        }
        stopSelf()
    }

    private fun runVpn() {
        try {
            startBackend()
            val builder = Builder()
                .setSession("AdBlock")
                .addAddress(TUN_ADDRESS, 24)
                .addDnsServer(DNS_VIRTUAL_ADDRESS)
                // The VPN must be the default network for its DNS server to be
                // used by apps. Our own app is excluded so the Go backend's
                // outbound sockets (upstream DNS + proxy CONNECT) bypass the TUN.
                .addRoute("0.0.0.0", 0)
                .addDisallowedApplication(packageName)
                .setMtu(1500)
                .setBlocking(true)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                builder.setHttpProxy(ProxyInfo.buildDirectProxy(PROXY_HOST, PROXY_PORT))
            }
            val fd = builder.establish()
            if (fd == null) {
                Log.e(TAG, "establish() returned null (VPN permission missing?)")
                return
            }
            tun = fd
            applySystemProxy()
            dnsLoop(fd)
        } catch (t: Throwable) {
            if (running) {
                Log.e(TAG, "VPN loop failed", t)
            }
        }
    }

    private fun startBackend() {
        val binary = File(applicationInfo.nativeLibraryDir, BACKEND_NAME)
        if (!binary.exists()) {
            Log.e(TAG, "backend binary missing: ${binary.absolutePath}")
            return
        }
        val command = listOf(
            binary.absolutePath,
            "-mitm=false",
            "-proxy", "$PROXY_HOST:$PROXY_PORT",
            "-dns", "$DNS_UPSTREAM_HOST:$DNS_UPSTREAM_PORT",
            "-api", "$PROXY_HOST:8081",
            "-datadir", filesDir.absolutePath,
        )
        Log.i(TAG, "starting backend: ${command.joinToString(" ")}")
        val processBuilder = ProcessBuilder(command)
        processBuilder.redirectErrorStream(true)
        val p = processBuilder.start()
        backend = p
        Thread({
            try {
                p.inputStream.bufferedReader().forEachLine { line ->
                    Log.i(TAG, "[backend] $line")
                }
            } catch (t: Throwable) {
                Log.w(TAG, "backend output closed", t)
            }
        }, "adblock-backend-log").start()
    }

    private fun applySystemProxy() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return
        }
        try {
            Settings.Global.putString(
                contentResolver,
                Settings.Global.HTTP_PROXY,
                "$PROXY_HOST:$PROXY_PORT",
            )
            Log.i(TAG, "system HTTP proxy set to $PROXY_HOST:$PROXY_PORT")
        } catch (t: Throwable) {
            // Requires WRITE_SECURE_SETTINGS (grant with adb). The VPN network
            // proxy set above still applies to apps that follow it.
            Log.w(TAG, "cannot set global HTTP proxy; grant WRITE_SECURE_SETTINGS via adb", t)
        }
    }

    private fun dnsLoop(fd: ParcelFileDescriptor) {
        val input = FileInputStream(fd.fileDescriptor)
        val output = FileOutputStream(fd.fileDescriptor)
        val socket = DatagramSocket()
        socket.soTimeout = 4000
        val buffer = ByteArray(32768)
        var packets = 0
        var queries = 0
        Log.i(TAG, "DNS forwarder ready ($DNS_VIRTUAL_ADDRESS:53 -> $DNS_UPSTREAM_HOST:$DNS_UPSTREAM_PORT)")
        while (running) {
            val length = try {
                input.read(buffer)
            } catch (t: Throwable) {
                if (running) Log.w(TAG, "tun read failed", t)
                break
            }
            if (length < 28) {
                continue
            }
            val packet = buffer.copyOf(length)
            packets += 1
            if (packets <= 10) {
                val proto = packet[9].toInt()
                var dstPort = -1
                if (proto == 17) {
                    val ihl = (packet[0].toInt() and 0x0F) * 4
                    if (packet.size >= ihl + 4) {
                        dstPort = u16(packet, ihl + 2)
                    }
                }
                Log.i(TAG, "tun packet #$packets proto=$proto dstPort=$dstPort")
            }
            if ((packet[0].toInt() ushr 4) != 4 || packet[9].toInt() != 17) {
                continue
            }
            val headerLength = (packet[0].toInt() and 0x0F) * 4
            if (headerLength < 20 || length < headerLength + 8) {
                continue
            }
            if (u16(packet, headerLength + 2) != 53) {
                continue
            }
            queries += 1
            if (queries <= 5) {
                Log.i(TAG, "dns packet #$queries received from tun")
            }
            val sourceAddress = packet.copyOfRange(12, 16)
            val destinationAddress = packet.copyOfRange(16, 20)
            val sourcePort = u16(packet, headerLength)
            val udpLength = u16(packet, headerLength + 4)
            val payloadLength = udpLength - 8
            if (payloadLength <= 0 || headerLength + 8 + payloadLength > length) {
                continue
            }
            val payload = packet.copyOfRange(headerLength + 8, headerLength + 8 + payloadLength)
            try {
                socket.send(
                    DatagramPacket(
                        payload,
                        payload.size,
                        InetAddress.getByName(DNS_UPSTREAM_HOST),
                        DNS_UPSTREAM_PORT,
                    )
                )
            } catch (t: Throwable) {
                Log.w(TAG, "DNS forward failed", t)
                continue
            }
            val responseBuffer = ByteArray(4096)
            val response = DatagramPacket(responseBuffer, responseBuffer.size)
            val responseLength = try {
                socket.receive(response)
                response.length
            } catch (t: Throwable) {
                Log.w(TAG, "DNS response timeout", t)
                continue
            }
            val reply = buildUdpReply(
                destinationAddress,
                sourceAddress,
                53,
                sourcePort,
                responseBuffer.copyOf(responseLength),
            )
            try {
                output.write(reply)
                output.flush()
            } catch (t: Throwable) {
                if (running) Log.w(TAG, "tun write failed", t)
                break
            }
        }
        socket.close()
    }

    private fun u16(bytes: ByteArray, offset: Int): Int =
        ((bytes[offset].toInt() and 0xFF) shl 8) or (bytes[offset + 1].toInt() and 0xFF)

    /** Builds an IPv4/UDP packet that carries [payload] back to the caller. */
    private fun buildUdpReply(
        sourceAddress: ByteArray,
        destinationAddress: ByteArray,
        sourcePort: Int,
        destinationPort: Int,
        payload: ByteArray,
    ): ByteArray {
        val udpLength = 8 + payload.size
        val totalLength = 20 + udpLength
        val packet = ByteArray(totalLength)

        packet[0] = 0x45.toByte()
        packet[2] = ((totalLength shr 8) and 0xFF).toByte()
        packet[3] = (totalLength and 0xFF).toByte()
        packet[8] = 64.toByte()
        packet[9] = 17.toByte()
        sourceAddress.copyInto(packet, 12)
        destinationAddress.copyInto(packet, 16)

        packet[20] = ((sourcePort shr 8) and 0xFF).toByte()
        packet[21] = (sourcePort and 0xFF).toByte()
        packet[22] = ((destinationPort shr 8) and 0xFF).toByte()
        packet[23] = (destinationPort and 0xFF).toByte()
        packet[24] = ((udpLength shr 8) and 0xFF).toByte()
        packet[25] = (udpLength and 0xFF).toByte()
        payload.copyInto(packet, 28)

        val ipChecksum = checksum(packet, 0, 20)
        packet[10] = ((ipChecksum shr 8) and 0xFF).toByte()
        packet[11] = (ipChecksum and 0xFF).toByte()

        val pseudoHeader = ByteArray(12)
        sourceAddress.copyInto(pseudoHeader, 0)
        destinationAddress.copyInto(pseudoHeader, 4)
        pseudoHeader[9] = 17.toByte()
        pseudoHeader[10] = ((udpLength shr 8) and 0xFF).toByte()
        pseudoHeader[11] = (udpLength and 0xFF).toByte()

        val sum = accumulate(pseudoHeader, 0, pseudoHeader.size) +
            accumulate(packet, 20, udpLength)
        var folded = (sum and 0xFFFFL) + ((sum shr 16) and 0xFFFFL)
        folded = (folded and 0xFFFFL) + (folded shr 16)
        var udpChecksum = folded.toInt().inv() and 0xFFFF
        if (udpChecksum == 0) {
            udpChecksum = 0xFFFF
        }
        packet[26] = ((udpChecksum shr 8) and 0xFF).toByte()
        packet[27] = (udpChecksum and 0xFF).toByte()
        return packet
    }

    private fun checksum(bytes: ByteArray, offset: Int, length: Int): Int {
        val sum = accumulate(bytes, offset, length)
        var folded = (sum and 0xFFFFL) + ((sum shr 16) and 0xFFFFL)
        folded = (folded and 0xFFFFL) + (folded shr 16)
        return folded.toInt().inv() and 0xFFFF
    }

    private fun accumulate(bytes: ByteArray, offset: Int, length: Int): Long {
        var sum = 0L
        var index = offset
        val end = offset + length
        while (index + 1 < end) {
            sum += (((bytes[index].toInt() and 0xFF) shl 8) or
                (bytes[index + 1].toInt() and 0xFF)).toLong()
            index += 2
        }
        if (index < end) {
            sum += ((bytes[index].toInt() and 0xFF) shl 8).toLong()
        }
        return sum
    }

    private fun buildNotification(): Notification {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(NotificationManager::class.java)
            if (manager.getNotificationChannel(CHANNEL_ID) == null) {
                manager.createNotificationChannel(
                    NotificationChannel(
                        CHANNEL_ID,
                        "AdBlock VPN",
                        NotificationManager.IMPORTANCE_LOW,
                    )
                )
            }
        }
        val launchIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        return builder
            .setContentTitle("AdBlock")
            .setContentText("DNS filtering is running")
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentIntent(launchIntent)
            .setOngoing(true)
            .build()
    }
}
