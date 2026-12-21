package io.github.amidrent.fpmi.ota

import io.github.amidrent.fpmi.state.StrictJson
import io.github.amidrent.fpmi.state.closed
import io.github.amidrent.fpmi.state.number
import io.github.amidrent.fpmi.state.obj
import io.github.amidrent.fpmi.state.strings
import io.github.amidrent.fpmi.state.text
import org.bouncycastle.math.ec.rfc8032.Ed25519
import java.io.InputStream
import java.net.URI
import java.time.LocalDateTime
import kotlin.io.encoding.Base64

internal const val MAX_ZIP = 10 * 1024 * 1024
private val version = Regex("""(?:0|[1-9][0-9]{0,2})(?:\.(?:0|[1-9][0-9]{0,2})){2}""")
private val timestamp = Regex("""(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z""")
internal val sha256Pattern = Regex("[0-9a-f]{64}")

internal fun versionCode(name: String): Long {
    require(version.matches(name))
    return name.split('.').fold(0L) { code, part -> code * 1000 + part.toLong() }.also { require(it > 0) }
}

internal data class BundleMeta(val bundleVersion: Long, val minNativeVersion: String) {
    val floor = versionCode(minNativeVersion) * 1000L
    init { require(bundleVersion in floor..floor + 999) }

    companion object {
        fun read(input: InputStream): BundleMeta {
            val obj = StrictJson.parse(StrictJson.read(input, StrictJson.VERSION)).obj()
            obj.closed("bundleVersion", "minNativeVersion")
            return BundleMeta(obj.number("bundleVersion", 1), obj.text("minNativeVersion"))
        }
    }
}

private val label = Regex("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
private val suffix = Regex("[a-z]{2,63}")
private val path = Regex("/[a-zA-Z0-9._~/-]*")

// The APK contains normalized endpoints, not user input. Never normalize a
// signed path into compliance (URI.normalize, decoded strings, prefix checks).
internal fun approvedEndpoint(raw: String, directory: Boolean = false): String {
    val uri = URI.create(raw)
    val host = requireNotNull(uri.host)
    val parts = host.split('.')
    require(host.length <= 253 && parts.size >= 2 && suffix.matches(parts.last()))
    require(parts.all { !it.startsWith("xn--") && label.matches(it) })
    val value = uri.rawPath
    require(raw == "https://$host$value" && path.matches(value) && value.endsWith('/') == directory)
    require(!value.contains("//") && value.split('/').none { it == "." || it == ".." })
    return raw
}

internal data class Endpoints(val dataBases: List<String>, val manifests: List<String>) {
    init {
        require(dataBases.size in 1..3 && manifests.size <= 3)
        dataBases.forEach { approvedEndpoint(it, directory = true) }
        manifests.forEach { approvedEndpoint(it) }
    }

    val csp = "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; " +
        "script-src 'self'; font-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "frame-src 'none'; worker-src 'none'; object-src 'none'; connect-src 'self' " +
        dataBases.joinToString(" ") { "${it}data/" }

    companion object {
        fun read(input: InputStream): Endpoints {
            val config = StrictJson.parse(StrictJson.read(input, StrictJson.VERSION)).obj()
            config.closed("dataBases", "otaManifestUrls", "shareBaseUrl", "releasesUrl")
            return Endpoints(config.strings("dataBases"), config.strings("otaManifestUrls"))
        }
    }
}

internal data class VerifiedManifest(
    val meta: BundleMeta, val sha256: String, val sizeBytes: Int, val url: String,
    val endpoint: String, val text: String,
)

internal class ManifestVerifier private constructor(private val pin: ByteArray) {
    companion object {
        // RFC 8410 Ed25519 SubjectPublicKeyInfo: AlgorithmIdentifier with absent
        // parameters, exactly one 32-byte public key, no trailing DER objects.
        private val header = byteArrayOf(0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00)
        fun pinned(der: ByteArray?): ManifestVerifier? {
            if (der == null || der.isEmpty()) return null
            require(der.size == header.size + 32 && der.copyOf(header.size).contentEquals(header))
            val key = der.copyOfRange(header.size, der.size)
            require(Ed25519.validatePublicKeyFull(key, 0))
            return ManifestVerifier(key)
        }
    }

    fun verify(input: InputStream, endpoint: String): VerifiedManifest {
        val text = StrictJson.read(input, StrictJson.VERSION)
        val m = StrictJson.parse(text).obj()
        m.closed("schemaVersion", "bundleVersion", "minNativeVersion", "publishedAt", "sha256", "sizeBytes", "url", "signature")
        m.number("schemaVersion", 1, 1)
        val meta = BundleMeta(m.number("bundleVersion", 1), m.text("minNativeVersion"))
        require(meta.bundleVersion != meta.floor)
        val size = m.number("sizeBytes", 1, MAX_ZIP.toLong()).toInt()
        val date = m.text("publishedAt")
        require(timestamp.matches(date) && runCatching { LocalDateTime.parse(date.dropLast(1)) }.isSuccess)
        require(sha256Pattern.matches(m.text("sha256")))
        val directory = approvedEndpoint(endpoint).substringBeforeLast('/')
        require(m.text("url") == "$directory/bundle-${meta.bundleVersion}.zip")
        val encoded = m.text("signature")
        val signature = Base64.decode(encoded)
        require(signature.size == 64 && Base64.encode(signature) == encoded)
        // RFC 8785: all validated fields are ASCII strings or exact safe integers.
        val message = StrictJson.encode((m - "signature").toSortedMap()).toByteArray()
        require(Ed25519.verify(signature, 0, pin, 0, message, 0, message.size))
        return VerifiedManifest(meta, m.text("sha256"), size, m.text("url"), endpoint, text)
    }
}
