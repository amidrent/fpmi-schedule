package io.github.amidrent.fpmi.ota

import io.github.amidrent.fpmi.state.StrictJson
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.OutputStream
import java.net.CookieHandler
import java.net.HttpURLConnection
import java.net.URI
import java.security.DigestOutputStream
import java.security.MessageDigest
import java.util.concurrent.ExecutionException
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import javax.net.ssl.HttpsURLConnection

internal interface Transport {
    fun manifest(url: String): ByteArray
    fun archive(manifest: VerifiedManifest, destination: File)
}

internal class Unavailable(val offline: Boolean) : IOException()

internal class Download(private val open: (String) -> HttpURLConnection = {
    // Capacitor installs a process-wide CookieHandler even when its JS option
    // is off. The isolated Activity removes it; fail closed if one reappears.
    check(CookieHandler.getDefault() == null)
    URI.create(it).toURL().openConnection() as HttpsURLConnection
}) : Transport {
    override fun manifest(url: String): ByteArray {
        val bytes = ByteArrayOutputStream()
        transfer(url, 5_000, StrictJson.VERSION, bytes)
        return bytes.toByteArray()
    }

    override fun archive(manifest: VerifiedManifest, destination: File) {
        require(manifest.sizeBytes in 1..MAX_ZIP && destination.createNewFile())
        val digest = MessageDigest.getInstance("SHA-256")
        FileOutputStream(destination).use { stream ->
            val size = transfer(manifest.url, 60_000, manifest.sizeBytes, DigestOutputStream(stream, digest))
            require(size == manifest.sizeBytes && digest.digest().toHexString() == manifest.sha256)
            stream.fd.sync()
        }
    }

    private fun transfer(url: String, timeout: Int, limit: Int, target: OutputStream): Int {
        val connection = open(approvedEndpoint(url))
        // A per-read timeout alone lets slow trickles keep a request alive forever.
        val request = FutureTask {
            try {
                connection.instanceFollowRedirects = false
                connection.useCaches = false
                connection.connectTimeout = timeout
                connection.readTimeout = timeout
                connection.setRequestProperty("Accept-Encoding", "identity")
                connection.setRequestProperty("Cache-Control", "no-store")
                val status = connection.responseCode
                require(connection.url.toString() == url && status !in 300..399)
                if (status != 200) throw Unavailable(false)
                require(connection.contentEncoding?.equals("identity", ignoreCase = true) != false)
                val declared = connection.getHeaderField("Content-Length")?.toLong()
                require(declared == null || declared in 1..limit.toLong())
                var size = 0
                connection.inputStream.use { input ->
                    val buffer = ByteArray(16384)
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        require(n > 0 && n <= limit - size && !Thread.currentThread().isInterrupted)
                        try { target.write(buffer, 0, n) }
                        catch (error: IOException) { throw IllegalStateException("OTA staging failed", error) }
                        size += n
                    }
                }
                require(size > 0 && (declared == null || size.toLong() == declared))
                size
            } finally { connection.disconnect() }
        }
        Thread(request, "ota-transfer").start()
        return try {
            request.get(timeout.toLong(), TimeUnit.MILLISECONDS)
        } catch (_: TimeoutException) {
            throw Unavailable(true)
        } catch (failure: ExecutionException) {
            when (val cause = failure.cause) {
                is Unavailable -> throw cause
                is javax.net.ssl.SSLException -> throw IllegalArgumentException("OTA TLS failure")
                is IOException -> throw Unavailable(true)
                else -> throw IllegalArgumentException("Invalid OTA response", cause)
            }
        } finally { request.cancel(true) }
    }
}
