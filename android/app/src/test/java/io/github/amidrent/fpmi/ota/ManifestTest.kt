package io.github.amidrent.fpmi.ota

import io.github.amidrent.fpmi.state.StrictJson
import io.github.amidrent.fpmi.state.obj
import io.github.amidrent.fpmi.state.objects
import io.github.amidrent.fpmi.state.text
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import kotlin.io.encoding.Base64

internal object Vector {
    private val file = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "scripts/ota/fixtures/interop.json") }.first { it.isFile }
    val first: Map<String, Any?> = StrictJson.parse(file.readText()).obj()
    val endpoint = first.text("endpoint")
    val publicKey = Base64.decode(first.text("publicKey"))
    val verifier = requireNotNull(ManifestVerifier.pinned(publicKey))
    val releases = listOf(first) + first.objects("releases")
    fun bytes(index: Int = 0) = StrictJson.encode(releases[index].obj("manifest")).toByteArray()
    fun zip(index: Int = 0) = Base64.decode(releases[index].text("zip"))
    fun manifest(index: Int = 0) = verifier.verify(bytes(index).inputStream(), endpoint)
}

class ManifestTest {
    private val unsignedOrder = Vector.first.obj("manifest").entries.reversed().associate { it.key to it.value }
    private fun verify(raw: String) = Vector.verifier.verify(raw.byteInputStream(), Vector.endpoint)

    @Test fun nodeSignaturesVerifyOverEveryJcsFieldRegardlessOfOrdering() {
        val original = Vector.manifest()
        assertEquals(1000001L, original.meta.bundleVersion)
        assertEquals(original.meta, verify(StrictJson.encode(unsignedOrder)).meta)
        assertEquals(1001001L, Vector.manifest(3).meta.bundleVersion)
        val mutations = mapOf("schemaVersion" to 2L, "bundleVersion" to 1000002L, "minNativeVersion" to "0.1.1",
            "publishedAt" to "2026-09-01T08:00:01Z", "sha256" to "a".repeat(64), "sizeBytes" to 5L,
            "url" to original.url + "?v=1", "signature" to Base64.encode(ByteArray(64)), "unknown" to true)
        for ((key, value) in mutations) {
            assertThrows(key, Exception::class.java) { verify(StrictJson.encode(unsignedOrder + (key to value))) }
            if (key != "unknown") assertThrows(key, Exception::class.java) { verify(StrictJson.encode(unsignedOrder - key)) }
        }
        val signature = unsignedOrder.text("signature")
        for (invalid in listOf(signature.dropLast(2), signature + "\n", signature.dropLast(3) + "B==")) {
            assertThrows(Exception::class.java) { verify(StrictJson.encode(unsignedOrder + ("signature" to invalid))) }
        }
    }

    @Test fun absentOrUnknownKeyMalformedUtf8DuplicatesNestingAndOversizeFailClosed() {
        assertNull(ManifestVerifier.pinned(null))
        assertNull(ManifestVerifier.pinned(byteArrayOf()))
        assertThrows(Exception::class.java) { ManifestVerifier.pinned(Vector.publicKey + 0) }
        assertThrows(Exception::class.java) { ManifestVerifier.pinned(ByteArray(44)) }
        // Flipping the Edwards sign bit selects another valid public key.
        val key = Vector.publicKey.copyOf()
        key[key.lastIndex] = (key.last().toInt() xor 128).toByte()
        val other = requireNotNull(ManifestVerifier.pinned(key))
        assertThrows(Exception::class.java) { other.verify(Vector.bytes().inputStream(), Vector.endpoint) }
        val json = StrictJson.encode(unsignedOrder)
        for (bad in listOf("{\"schema\\u0056ersion\":1," + json.drop(1), "\ufeff$json", "$json{}", " ".repeat(16384) + json,
            json.replace("1000001", "1000001.0"), "[".repeat(33) + json + "]".repeat(33))) {
            assertThrows(Exception::class.java) { verify(bad) }
        }
        assertThrows(Exception::class.java) { Vector.verifier.verify(byteArrayOf(-1).inputStream(), Vector.endpoint) }
    }

    @Test fun canonicalVersionsUseLongArithmeticAndDoNotCrossSeries() {
        assertEquals(999999999000L, BundleMeta(999999999999, "999.999.999").floor)
        for (bad in listOf("1.0", "0.0.0", "1.001.1", "1000.1.0", "1.0.0-rc")) {
            assertThrows(Exception::class.java) { versionCode(bad) }
        }
        for (bad in listOf(999999L, 1000000L, 1001000L, 1001001L, Long.MAX_VALUE)) {
            assertThrows(Exception::class.java) { verify(StrictJson.encode(unsignedOrder + ("bundleVersion" to bad))) }
        }
        val state = Journal(1000000, 1000002)
        assertFalse(state.eligible(1000000))
        assertFalse(state.eligible(1000002))
        assertTrue(state.eligible(1000999))
        assertFalse(state.eligible(1001001))
    }

    @Test fun pinsRawDirectoryOriginAndCspToTheApk() {
        val config = Endpoints(listOf("https://example.org/app/"), listOf(Vector.endpoint))
        assertTrue(config.csp.contains("connect-src 'self' https://example.org/app/data/"))
        for (part in listOf("script-src 'self'", "font-src 'self'", "img-src 'self'", "worker-src 'none'", "frame-src 'none'", "object-src 'none'")) {
            assertTrue(config.csp.contains(part))
        }
        assertFalse(config.csp.contains("eval"))
        for (origin in listOf("http://example.org", "https://example.org:443", "https://Example.org", "https://127.1",
            "https://[::1]", "https://0x7f000001", "https://user@example.org", "https://example.org.", "https://xn--host.org")) {
            assertThrows(Exception::class.java) { approvedEndpoint("$origin/ota/m.json") }
        }
        for (path in listOf("a//b", "a/../b", "./a", "%2f", "%2e", "a\\b", "a#", "b?x")) {
            assertThrows(Exception::class.java) { approvedEndpoint("https://example.org/$path") }
        }
        for (endpoint in listOf(Vector.endpoint.replace("/ota/", "/ota2/"), Vector.endpoint.replace(".org", ".org.example"))) {
            assertThrows(Exception::class.java) { Vector.verifier.verify(Vector.bytes().inputStream(), endpoint) }
        }
    }
}
