package dev.dsh.adb

import org.junit.Assert.*
import org.junit.Test
import java.net.InetAddress

class EndpointTest {
    @Test fun decodesNetworkByteOrder() {
        val endpoint = requireNotNull(Endpoint.decode("studio-c0a80102c3500123456789ab"))
        assertEquals("http://192.168.1.2:50000/ports", endpoint.url().toString())
    }

    @Test fun ignoresUnrelatedNamesAndInvalidDestinations() {
        for (name in listOf("studio-0123456789abcdef", "studio-c0a8010200500123456789ab",
            "studio-7f000001c3500123456789ab", "studio-08080808c3500123456789ab",
            "studio-c0a80102c3500123456789ab.local")) {
            assertNull(Endpoint.decode(name))
        }
    }

    @Test fun acceptsOnlyRecognizedInstanceSuffixes() {
        val base = "studio-c0a80102c3500123456789ab"
        for (name in listOf(base.uppercase(), "$base (2)", "$base-3", "$base.")) {
            assertEquals(base, Endpoint.decode(name)?.name)
        }
        assertNull(Endpoint.decode("$base-extra"))
    }

    @Test fun ipv6OnlyResolutionMustBelongToThisWifiInterface() {
        val v4 = InetAddress.getByName("192.168.1.4")
        val v6 = InetAddress.getByName("fe80::1234")
        val links = listOf(v4, v6)
        assertEquals(v4, localWifiAddress(links, listOf(v6)))
        assertEquals(v4, localWifiAddress(links, listOf(v4)))
        assertNull(localWifiAddress(links, listOf(InetAddress.getByName("fe80::9999"))))
        assertNull(localWifiAddress(links, listOf(v6, InetAddress.getByName("192.168.1.99"))))
        assertNull(localWifiAddress(links, emptyList()))
    }
}
