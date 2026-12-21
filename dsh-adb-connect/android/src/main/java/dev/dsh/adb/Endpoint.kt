package dev.dsh.adb

import java.net.InetAddress
import java.net.URL

internal data class Endpoint(val name: String, val address: InetAddress, val port: Int) {
    fun url() = URL("http", address.hostAddress, port, "/ports")

    companion object {
        // Only assisted studio names contain a callback. Never resolve a hostname from NSD.
        private val pattern = Regex(
            """(studio-([0-9a-f]{8})([0-9a-f]{4})[0-9a-f]{12})(?: \(\d+\)|-\d+)?\.?""",
            RegexOption.IGNORE_CASE
        )

        fun decode(name: String): Endpoint? {
            val match = pattern.matchEntire(name) ?: return null
            val bytes = match.groupValues[2].chunked(2).map { it.toInt(16).toByte() }.toByteArray()
            val address = InetAddress.getByAddress(bytes)
            val port = match.groupValues[3].toInt(16)
            if (!address.isSiteLocalAddress || port < 1024) return null
            return Endpoint(match.groupValues[1].lowercase(), address, port)
        }
    }
}

// Some resolvers return only this phone's IPv6 address for one of the two services.
// Match a local interface first, then use its private IPv4 address for the callback.
internal fun localWifiAddress(links: List<InetAddress>, hosts: List<InetAddress>): java.net.Inet4Address? {
    val v4 = links.filterIsInstance<java.net.Inet4Address>().filter { it.isSiteLocalAddress }
    if (hosts.any { it is java.net.Inet4Address }) return v4.firstOrNull { it in hosts }
    if (hosts.none { !it.isLoopbackAddress && !it.isAnyLocalAddress && it in links }) return null
    return v4.singleOrNull()
}
