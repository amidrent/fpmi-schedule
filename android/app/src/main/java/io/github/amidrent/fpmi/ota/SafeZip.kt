package io.github.amidrent.fpmi.ota

import io.github.amidrent.fpmi.state.StrictJson
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder.LITTLE_ENDIAN
import java.security.MessageDigest
import java.util.zip.CRC32
import java.util.zip.Inflater

private const val MAX_EXPANDED = 32 * 1024 * 1024
private val shell = Regex("""index\.html|bundle-meta\.json|mark\.svg|icon-(?:192|512)\.png|fonts/(?:OFL\.txt|onest\.css|onest-[a-z-]+\.woff2)|assets/[A-Za-z0-9_-]+\.(?:css|js|png|svg|webp|woff2)""")
private val worker = Regex("""/(?:sw|registersw|service[-_]?worker|workbox|worker)(?:[-_.]|$)""", RegexOption.IGNORE_CASE)
internal fun webAsset(name: String) = name.length <= 240 && shell.matches(name) && !worker.containsMatchIn(name)

private val html = Regex("""\b(?:src|href)\s*=\s*["']?([^\s"'<>]+)""", RegexOption.IGNORE_CASE)
private val css = Regex("""(?:url\(\s*|@import\s+)["']?([^"'\s)]+)""", RegexOption.IGNORE_CASE)
private val js = Regex("""["'`](\.?/[-\w./]+\.(?:js|css|png|svg|webp|woff2)|assets/[-\w.]+)["'`]""")
private val webOnly = Regex("""serviceWorker|registerSW\.js|sourceMappingURL=|telegram\.org/""")

private fun checkReferences(root: File, files: Set<String>, meta: BundleMeta) {
    require("index.html" in files && "bundle-meta.json" in files)
    require(File(root, "bundle-meta.json").inputStream().use(BundleMeta::read) == meta)
    for (name in files) {
        val refs = when (name.substringAfterLast('.')) {
            "html" -> html
            "css" -> css
            "js" -> js
            else -> continue
        }
        val text = File(root, name).inputStream().use { StrictJson.read(it, 4 * 1024 * 1024) }
        require(!webOnly.containsMatchIn(text))
        var entry = false
        for (match in refs.findAll(text)) {
            val ref = match.groupValues[1]
            if (ref.startsWith('#')) continue
            val target = when {
                ref.startsWith('/') -> ref.drop(1)
                ref.startsWith("assets/") || '/' !in name -> ref.removePrefix("./")
                else -> name.substringBeforeLast('/') + '/' + ref.removePrefix("./")
            }
            require(target in files)
            if (target.endsWith(".js")) entry = true
        }
        require(name != "index.html" || entry)
    }
}

internal fun File.sha256(): ByteArray {
    val digest = MessageDigest.getInstance("SHA-256")
    inputStream().use { stream ->
        val chunk = ByteArray(16384)
        while (true) {
            val read = stream.read(chunk)
            if (read < 0) break
            digest.update(chunk, 0, read)
        }
    }
    return digest.digest()
}

// Read the external attributes ourselves: java.util.zip.ZipEntry on API 24
// hides Unix modes. Accept ONLY the ZIP32 profile produced by archive.mjs.
// No extras (including link extensions), descriptors, encrypted files, gaps,
// duplicate offsets, directory entries, trailing bytes or alternate local names.
internal object SafeZip {
    fun check(archive: File, manifest: VerifiedManifest, tree: File, extract: Boolean): Set<String> {
        require(archive.canonicalFile == archive.absoluteFile && archive.isFile)
        require(archive.length() == manifest.sizeBytes.toLong() && manifest.sizeBytes in 1..MAX_ZIP)
        require(archive.sha256().toHexString() == manifest.sha256)
        require(tree.absoluteFile == tree.canonicalFile && if (extract) tree.mkdir() else tree.isDirectory)
        val files = linkedSetOf<String>()
        val folded = mutableSetOf<String>()
        RandomAccessFile(archive, "r").use { zip ->
            val endAt = manifest.sizeBytes - 22
            val end = zip.block(endAt, 22)
            require(end.getInt(0) == 0x06054b50 && end.getInt(4) == 0 && end.u16(20) == 0)
            val count = end.u16(10)
            val start = end.getInt(16)
            require(count in 1..512 && count == end.u16(8) && start in 1 until endAt && end.getInt(12) == endAt - start)
            var central = start
            var local = 0
            var expanded = 0
            repeat(count) {
                val entry = zip.block(central, 46)
                require(entry.getInt(0) == 0x02014b50 && entry.u16(4) == 0x314 && entry.u16(6) == 20)
                require(entry.u16(8) == 0x800 && entry.u16(10) == 8 && entry.u16(12) == 0 && entry.u16(14) == 33)
                require(entry.getInt(30) == 0 && entry.getInt(34) == 0)
                require(entry.getInt(38) == (0x81a4 shl 16) && entry.getInt(42) == local) // S_IFREG | 0644
                val length = entry.u16(28)
                val packed = entry.getInt(20)
                val size = entry.getInt(24)
                val data = local + 30 + length
                require(length in 1..240 && packed in 1..(start - data) && size in 1..(MAX_EXPANDED - expanded))
                val nameBytes = zip.block(central + 46, length).array()
                val name = nameBytes.toString(Charsets.US_ASCII)
                require(webAsset(name) && folded.add(name.lowercase()) && files.add(name))
                val header = zip.block(local, 30)
                require(header.getInt(0) == 0x04034b50 && (4..29).all { header[it] == entry[it + 2] })
                require(zip.block(local + 30, length).array().contentEquals(nameBytes))
                val file = File(tree, name)
                require(file.canonicalFile == file.absoluteFile && file.canonicalPath.startsWith(tree.canonicalPath + '/'))
                if (extract) {
                    val parent = requireNotNull(file.parentFile)
                    require(parent.isDirectory || parent.mkdir())
                    require(file.createNewFile())
                } else require(file.isFile && file.length() == size.toLong())
                expanded += inflate(zip, file, extract, packed, size, entry.getInt(16))
                central += 46 + length
                local = data + packed
            }
            require(local == start && central == endAt)
        }
        // The closed name grammar permits at most one subdirectory level.
        require(requireNotNull(tree.list()).toSet() == files.map { it.substringBefore('/') }.toSet())
        for (folder in listOf("assets", "fonts")) {
            val children = files.filter { it.startsWith("$folder/") }.map { it.substringAfter('/') }
            if (children.isNotEmpty()) require(requireNotNull(File(tree, folder).list()).toSet() == children.toSet())
        }
        checkReferences(tree, files, manifest.meta)
        return files
    }

    private fun ByteBuffer.u16(i: Int) = getShort(i).toInt() and 0xffff
    private fun RandomAccessFile.block(at: Int, size: Int): ByteBuffer {
        require(at >= 0 && at + size <= length())
        seek(at.toLong())
        return ByteBuffer.wrap(ByteArray(size).also { readFully(it) }).order(LITTLE_ENDIAN)
    }

    private fun inflate(zip: RandomAccessFile, file: File, extract: Boolean, packed: Int, size: Int, crc: Int): Int {
        val inflater = Inflater(true)
        val checksum = CRC32()
        val digest = MessageDigest.getInstance("SHA-256")
        val input = ByteArray(16384)
        val output = ByteArray(16384)
        var remaining = packed
        var written = 0
        try {
            (if (extract) FileOutputStream(file) else null).use { stream ->
                while (!inflater.finished()) {
                    if (inflater.needsInput()) {
                        val n = minOf(remaining, input.size)
                        require(n > 0)
                        zip.readFully(input, 0, n)
                        inflater.setInput(input, 0, n)
                        remaining -= n
                    }
                    val n = inflater.inflate(output)
                    require(n > 0 || inflater.needsInput() || inflater.finished())
                    require(n <= size - written)
                    written += n
                    checksum.update(output, 0, n)
                    if (stream != null) stream.write(output, 0, n) else digest.update(output, 0, n)
                }
                require(written == size && remaining == 0 && inflater.remaining == 0 && checksum.value.toInt() == crc)
                if (stream != null) stream.fd.sync() else require(digest.digest().contentEquals(file.sha256()))
            }
        } finally { inflater.end() }
        return written
    }
}
