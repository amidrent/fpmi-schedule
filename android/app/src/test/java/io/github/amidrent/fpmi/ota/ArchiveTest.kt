package io.github.amidrent.fpmi.ota

import io.github.amidrent.fpmi.state.StrictJson
import io.github.amidrent.fpmi.state.obj
import io.github.amidrent.fpmi.state.text
import kotlin.io.encoding.Base64
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.nio.ByteBuffer
import java.nio.ByteOrder.LITTLE_ENDIAN
import java.nio.file.Files

class ArchiveTest {
    @get:Rule val files = TemporaryFolder()
    private val zip get() = File(files.root, "bundle.zip")
    private val root get() = File(files.root, "web")
    private val m = Vector.manifest()
    private val bytes = Vector.zip()

    @Test fun verifiesFullNativeBuildWhenSuppliedByStandaloneL1() {
        val path = System.getenv("FPMI_TEST_VECTOR")
        org.junit.Assume.assumeNotNull(path)
        val data = StrictJson.parse(File(path).readText()).obj()
        val verifier = requireNotNull(ManifestVerifier.pinned(Base64.decode(data.text("publicKey"))))
        val signed = verifier.verify(StrictJson.encode(data.obj("manifest")).byteInputStream(), data.text("endpoint"))
        zip.writeBytes(Base64.decode(data.text("zip")))
        val files = SafeZip.check(zip, signed, root, true)
        assertTrue(files.any { it.startsWith("assets/CampusMap-") })
        assertEquals(4, files.count { it.endsWith(".woff2") })
        assertEquals(files, SafeZip.check(zip, signed, root, false))
    }

    @Test fun readsNodeZipAndRechecksTheExtractedTreeBeforeEveryBoot() {
        zip.writeBytes(bytes)
        val names = SafeZip.check(zip, m, root, true)
        assertEquals(setOf("assets/app.js", "assets/map.js", "index.html", "bundle-meta.json"), names)
        assertEquals(names, SafeZip.check(zip, m, root, false))
        assertThrows(Exception::class.java) { SafeZip.check(zip, m, root, true) }
        val asset = File(root, "assets/map.js")
        val saved = asset.readBytes()
        asset.writeBytes(ByteArray(saved.size))
        assertThrows(Exception::class.java) { SafeZip.check(zip, m, root, false) }
        assertTrue(asset.delete())
        assertThrows(Exception::class.java) { SafeZip.check(zip, m, root, false) }
        val other = files.newFile().apply { writeBytes(saved) }
        Files.createSymbolicLink(asset.toPath(), other.toPath())
        assertThrows(Exception::class.java) { SafeZip.check(zip, m, root, false) }
        Files.delete(asset.toPath())
        asset.writeBytes(saved)
        assertThrows(Exception::class.java) { SafeZip.check(zip, m.copy(meta = BundleMeta(1000002, "0.1.0")), root, false) }
        File(root, "bundle-meta.json").delete()
        assertThrows(Exception::class.java) { SafeZip.check(zip, m, root, false) }
    }

    @Test fun digestComesBeforeZipParsingAndExclusionsAreClosed() {
        zip.writeBytes(bytes)
        assertThrows(Exception::class.java) { SafeZip.check(zip, m.copy(sha256 = "0".repeat(64)), root, true) }
        assertFalse(root.exists())
        for (name in listOf("/index.html", "../index.html", "C:/x", "a\\b", "a//b", "assets/./a.js", "assets/%2e.js",
            "assets/s%2F.js", "assets/a\u0000.js", "assets/s.js.map", "data/schedule.json", "sw.js", "assets/SW.js",
            "assets/registerSW.js", "assets/service-worker.js", "assets/workbox-123.js", "classes.dex", "lib.so",
            "native-links.json", "native-endpoints.json", "config.xml", "assets/key.der")) assertFalse(name, webAsset(name))
    }

    @Test fun malformedHeadersNamesModesCrcAndActualExpandedSizeAreRejectedEvenWithMatchingDigest() {
        val start = ByteBuffer.wrap(bytes).order(LITTLE_ENDIAN).getInt(bytes.size - 6)
        fun reject(edit: (ByteBuffer) -> Unit) {
            val copy = ByteBuffer.wrap(bytes.copyOf()).order(LITTLE_ENDIAN)
            edit(copy)
            zip.writeBytes(copy.array())
            val altered = m.copy(sha256 = zip.sha256().toHexString())
            val target = File(files.newFolder(), "test")
            assertThrows(Exception::class.java) { SafeZip.check(zip, altered, target, true) }
        }
        for (name in listOf("../bad/app.js", "assets/MAP.js", "assets/map.js", "assets\\app.js", "assets/%2f.js", "assets/\u0000pp.js")) {
            reject { buffer -> name.toByteArray().forEachIndexed { i, byte -> buffer.put(30 + i, byte); buffer.put(start + 46 + i, byte) } }
        }
        for (mode in listOf(0xa1ff, 0x41ed, 0x61a4, 0x81ed, 0)) reject { it.putShort(start + 40, mode.toShort()) }
        reject { it.putShort(6, 0x801); it.putShort(start + 8, 0x801) }
        reject { it.putInt(14, 0); it.putInt(start + 16, 0) }
        reject { it.putInt(22, 1); it.putInt(start + 24, 1) }
        reject { it.putInt(22, 33554433); it.putInt(start + 24, 33554433) }
        reject { it.putInt(start + 42, 1) }
        reject { it.put(30, 'x'.code.toByte()) }
        reject { it.putShort(bytes.size - 14, 513); it.putShort(bytes.size - 12, 513) }
        // Rename a referenced lazy chunk without touching the index or script.
        reject { it.put(63 + 30 + 7, 'z'.code.toByte()); it.put(start + 59 + 46 + 7, 'z'.code.toByte()) }
    }

    private class Response(url: String, private val body: InputStream, private val status: Int = 200,
                           private val length: String? = null) : HttpURLConnection(URI.create(url).toURL()) {
        var closed = false
        override fun connect() = Unit
        override fun disconnect() { closed = true }
        override fun usingProxy() = false
        override fun getResponseCode() = status
        override fun getHeaderField(name: String) = if (name == "Content-Length") length else null
        override fun getInputStream() = body
    }

    @Test fun noRedirectsOrCredentialsAndExactDeadlinesLengthDigestAndStreamingBounds() {
        val manifest = Response(Vector.endpoint, Vector.bytes().inputStream())
        assertArrayEquals(Vector.bytes(), Download { manifest }.manifest(Vector.endpoint))
        assertEquals(5000, manifest.connectTimeout)
        assertEquals(5000, manifest.readTimeout)
        assertFalse(manifest.instanceFollowRedirects || manifest.useCaches)
        assertNull(manifest.getRequestProperty("Cookie"))
        assertTrue(manifest.closed)
        for (response in listOf(Response(Vector.endpoint, Vector.bytes().inputStream(), 302),
            Response(Vector.endpoint + ".other", Vector.bytes().inputStream()),
            Response(Vector.endpoint, ByteArray(16385).inputStream()),
            Response(Vector.endpoint, Vector.bytes().inputStream(), length = "16385"))) {
            assertThrows(Exception::class.java) { Download { response }.manifest(Vector.endpoint) }
        }
        val valid = Response(m.url, bytes.inputStream())
        Download { valid }.archive(m, zip)
        assertEquals(60000, valid.readTimeout)
        assertArrayEquals(bytes, zip.readBytes())
        for (body in listOf(bytes + 0, bytes.copyOf(bytes.size - 1), ByteArray(bytes.size))) {
            assertTrue(zip.delete())
            assertThrows(Exception::class.java) { Download { Response(m.url, body.inputStream()) }.archive(m, zip) }
        }
        assertTrue(zip.delete())
        assertThrows(Exception::class.java) {
            Download { Response(m.url, ByteArray(MAX_ZIP + 1).inputStream()) }.archive(m.copy(sizeBytes = MAX_ZIP), zip)
        }
        assertTrue(zip.length() <= MAX_ZIP)
    }
}
