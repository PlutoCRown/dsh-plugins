package dev.dsh.adb

import android.app.*
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.Proxy
import java.util.concurrent.Executors

private const val PAIR = "_adb-tls-pairing._tcp."
private const val CONNECT = "_adb-tls-connect._tcp."
private const val CHANNEL = "discovery"

@Suppress("DEPRECATION") // Android 11-compatible NSD API, serialized resolves for older systems.
class DiscoveryService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private val nsd by lazy { getSystemService(NsdManager::class.java) }
    private val connectivity by lazy { getSystemService(ConnectivityManager::class.java) }
    private val listeners = mutableListOf<Browser>()
    private val executor = Executors.newSingleThreadExecutor()
    private var lock: WifiManager.MulticastLock? = null
    private var closed = false
    private var sending = false
    private data class Key(val type: String, val name: String)
    private data class Local(val network: Network, val ip: Inet4Address, val port: Int)
    private val found = mutableMapOf<Key, NsdServiceInfo>()
    private val resolved = mutableMapOf<Key, Local>()
    private val queue = ArrayDeque<Key>()
    private var resolving = false
    private var pairingHint: Int? = null
    private var lastPairingIssue: Int? = null

    override fun onBind(intent: Intent?) = null

    private fun notification(text: Int): Notification {
        val stop = PendingIntent.getService(this, 1, Intent(this, javaClass).setAction("stop"), PendingIntent.FLAG_IMMUTABLE)
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_adb_running)
            .setContentTitle(getString(R.string.app_name))
            .setContentText(getString(text)).setContentIntent(open)
            .setOnlyAlertOnce(true).setOngoing(true)
            .addAction(Notification.Action.Builder(null, getString(R.string.app_stop), stop).build()).build()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "stop") {
            stopSelf()
            return START_NOT_STICKY
        }
        if (listeners.isNotEmpty()) return START_NOT_STICKY
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, getString(R.string.app_channel), NotificationManager.IMPORTANCE_LOW)
        )
        startForeground(1, notification(R.string.app_wait))
        DiscoveryState.show(this@DiscoveryService, R.string.app_wait, true)
        main.postDelayed({
            finish(lastPairingIssue ?: if (DiscoveryState.message == R.string.app_pair)
                R.string.app_no_pair else R.string.app_timeout)
        }, 120_000)
        runCatching {
            lock = applicationContext.getSystemService(WifiManager::class.java)
                .createMulticastLock("dsh-adb").apply { acquire() }
            for (type in listOf(PAIR, CONNECT)) {
                val listener = Browser(type)
                nsd.discoverServices(type, NsdManager.PROTOCOL_DNS_SD, listener)
                listeners.add(listener)
            }
        }.onFailure { finish(R.string.app_nsd) }
        return START_NOT_STICKY
    }

    private inner class Browser(val type: String) : NsdManager.DiscoveryListener {
        override fun onDiscoveryStarted(t: String) {}
        override fun onDiscoveryStopped(t: String) {}
        override fun onStopDiscoveryFailed(t: String, code: Int) {}
        override fun onStartDiscoveryFailed(t: String, code: Int) {
            main.post { finish(R.string.app_nsd) }
        }
        override fun onServiceFound(info: NsdServiceInfo) {
            main.post {
                if (closed) return@post
                val key = Key(type, info.serviceName)
                found[key] = info
                if (type == PAIR) {
                    if (Endpoint.decode(key.name) != null) {
                        pairingHint = R.string.app_resolving
                        sendIfReady()
                    }
                    queue.remove(key)
                    queue.addFirst(key)
                } else if (key !in queue) queue.add(key)
                resolveNext()
            }
        }
        override fun onServiceLost(info: NsdServiceInfo) {
            main.post {
                val key = Key(type, info.serviceName)
                if (closed) return@post
                found.remove(key)
                val wasLocal = resolved.remove(key) != null
                if (type == PAIR && (wasLocal || Endpoint.decode(key.name) != null)) {
                    pairingHint = lastPairingIssue ?: R.string.app_lost
                }
                sendIfReady()
            }
        }
    }

    private fun resolveNext() {
        if (resolving || closed) return
        while (queue.isNotEmpty()) {
            val key = queue.removeFirst()
            val original = found[key] ?: continue
            resolving = true
            val listener = object : NsdManager.ResolveListener {
                override fun onResolveFailed(service: NsdServiceInfo, code: Int) = complete(null)
                override fun onServiceResolved(service: NsdServiceInfo) = complete(service)
                private fun complete(service: NsdServiceInfo?) {
                    main.post {
                        if (closed) return@post
                        resolving = false
                        if (found[key] === original) {
                            val local = service?.let { localService(it) }
                            if (local != null) resolved[key] = local else resolved.remove(key)
                            if (key.type == PAIR) {
                                val assisted = Endpoint.decode(key.name) != null
                                pairingHint = when {
                                    assisted && service == null -> R.string.app_unresolved
                                    assisted && local == null -> R.string.app_not_local
                                    local == null -> pairingHint
                                    assisted -> null
                                    key.name.startsWith("studio-", true) -> R.string.app_normal
                                    else -> R.string.app_other
                                }
                                lastPairingIssue = pairingHint
                            }
                            sendIfReady()
                            if (service == null || (local == null && key.type == PAIR && Endpoint.decode(key.name) != null)) {
                                main.postDelayed({
                                    if (found[key] === original) {
                                        queue.add(key)
                                        resolveNext()
                                    }
                                }, 1500)
                            }
                        }
                        resolveNext()
                    }
                }
            }
            runCatching { nsd.resolveService(original, listener) }.onFailure { finish(R.string.app_nsd) }
            return
        }
    }

    private fun localService(info: NsdServiceInfo): Local? {
        if (info.port !in 1024..65535) return null
        val hosts = if (Build.VERSION.SDK_INT >= 34) info.hostAddresses else listOfNotNull(info.host)
        for (network in connectivity.allNetworks) {
            if (connectivity.getNetworkCapabilities(network)?.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) != true) continue
            val links = connectivity.getLinkProperties(network) ?: continue
            val ip = localWifiAddress(links.linkAddresses.map { it.address }, hosts) ?: continue
            return Local(network, ip, info.port)
        }
        return null
    }

    private fun sendIfReady() {
        if (closed || sending) return
        val pair = resolved.entries.lastOrNull { it.key.type == PAIR && Endpoint.decode(it.key.name) != null }
        val local = pair?.value
        val endpoint = pair?.let { Endpoint.decode(it.key.name) }
        val connect = resolved.entries.lastOrNull {
            it.key.type == CONNECT && (local == null || (it.value.network == local.network && it.value.ip == local.ip))
        }?.value
        if (local == null || endpoint == null || connect == null || endpoint.address == local.ip) {
            val msg = when {
                local != null && endpoint?.address == local.ip -> R.string.app_not_local
                local != null -> R.string.app_connect
                else -> pairingHint ?: if (connect != null) R.string.app_pair else R.string.app_wait
            }
            if (msg == DiscoveryState.message) return
            DiscoveryState.show(this@DiscoveryService, msg, true)
            getSystemService(NotificationManager::class.java).notify(1, notification(msg))
            return
        }
        sending = true
        executor.execute {
            val result = runCatching {
                val request = local.network.openConnection(endpoint.url(), Proxy.NO_PROXY) as HttpURLConnection
                try {
                    request.instanceFollowRedirects = false
                    request.connectTimeout = 3500
                    request.readTimeout = 3500
                    request.requestMethod = "POST"
                    request.doOutput = true
                    request.setRequestProperty("Content-Type", "application/json")
                    val body = """{"name":"${endpoint.name}","pair":${local.port},"connect":${connect.port}}"""
                    request.outputStream.use { it.write(body.toByteArray()) }
                    when (request.responseCode) {
                        204 -> R.string.app_sent
                        409 -> R.string.app_stale
                        else -> R.string.app_fail
                    }
                } finally {
                    request.disconnect()
                }
            }.getOrDefault(R.string.app_fail)
            main.post { finish(result) }
        }
    }

    private fun finish(text: Int) {
        if (closed) return
        closed = true
        DiscoveryState.show(this@DiscoveryService, text, false)
        Toast.makeText(this, text, Toast.LENGTH_LONG).show()
        stopSelf()
    }

    override fun onDestroy() {
        closed = true
        main.removeCallbacksAndMessages(null)
        listeners.forEach { runCatching { nsd.stopServiceDiscovery(it) } }
        lock?.release()
        executor.shutdownNow()
        if (DiscoveryState.running) DiscoveryState.show(this@DiscoveryService, R.string.app_ready, false)
        super.onDestroy()
    }
}
