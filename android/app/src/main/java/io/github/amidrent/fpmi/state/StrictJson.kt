package io.github.amidrent.fpmi.state

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.nio.charset.CharacterCodingException
import java.util.Collections

internal typealias JsonObject = Map<String, Any?>

internal const val MAX_SAFE_INTEGER = 9_007_199_254_740_991L

internal object StrictJson {
    const val VERSION = 16 * 1024
    const val SCHEDULE = 2 * 1024 * 1024
    const val DIFF = 4 * 1024 * 1024
    const val STATE = 8 * 1024 * 1024

    // Never trust available(), a file length observed before open, or UTF-16 length.
    fun read(stream: InputStream, limit: Int): String {
        val output = ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        while (true) {
            val count = stream.read(buffer)
            if (count < 0) break
            require(count <= limit - output.size())
            output.write(buffer, 0, count)
        }
        return try {
            output.toByteArray().decodeToString(throwOnInvalidSequence = true)
        } catch (_: CharacterCodingException) {
            throw IllegalArgumentException("Invalid UTF-8")
        }
    }

    fun bounded(text: String, limit: Int): String {
        require(text.length <= limit && text.toByteArray().size <= limit)
        return text
    }

    fun parse(text: String, limit: Int = STATE, protectNewer: Boolean = false): Any? =
        Parser(bounded(text, limit), protectNewer).parse()

    private class Parser(private val text: String, private val protectNewer: Boolean) {
        private var oversizedMember = false
        private var index = 0
        private fun peek() = text.getOrNull(index)
        private fun take(c: Char): Boolean {
            if (peek() != c) return false
            index++
            return true
        }

        private fun space() {
            while (index < text.length && text[index] in " \t\r\n") index++
        }

        fun parse(): Any? {
            val result = value(0)
            space()
            require(index == text.length && !oversizedMember)
            return result
        }

        private fun value(depth: Int): Any? {
            space()
            return when (peek()) {
                '{' -> {
                    require(depth < 32)
                    index++
                    val fields = linkedMapOf<String, Any?>()
                    space()
                    if (!take('}')) {
                        do {
                            space()
                            val key = string()
                            require(!fields.containsKey(key)) { "Duplicate JSON key" }
                            space()
                            require(take(':'))
                            space()
                            val start = index
                            val child = value(depth + 1)
                            // A later schema can change the meaning of v1 members. Never
                            // treat it as corrupt just because a v1 byte limit changed.
                            if (protectNewer && depth == 0 && key == "schemaVersion" && child is Number && child.toDouble() > 1) {
                                throw NewerSchema()
                            }
                            // Measure original bytes, including whitespace and escapes.
                            if (child is Map<*, *>) {
                                val limit = when (key) {
                                    "version" -> VERSION
                                    "schedule" -> SCHEDULE
                                    "diff" -> DIFF
                                    else -> null
                                }
                                if (limit != null && (index - start > limit || text.substring(start, index).toByteArray().size > limit)) {
                                    oversizedMember = true
                                }
                            }
                            fields[key] = child
                            space()
                        } while (take(','))
                        require(take('}'))
                    }
                    Collections.unmodifiableMap(fields)
                }
                '[' -> {
                    require(depth < 32)
                    index++
                    val items = mutableListOf<Any?>()
                    space()
                    if (!take(']')) {
                        do {
                            items.add(value(depth + 1))
                            space()
                        } while (take(','))
                        require(take(']'))
                    }
                    Collections.unmodifiableList(items)
                }
                '"' -> string()
                'n' -> literal("null", null)
                't' -> literal("true", true)
                'f' -> literal("false", false)
                else -> number()
            }
        }

        private fun literal(word: String, result: Boolean?): Boolean? {
            require(text.startsWith(word, index))
            index += word.length
            return result
        }

        private fun digits() {
            val start = index
            while (index < text.length && text[index] in '0'..'9') index++
            require(index > start)
        }

        private fun number(): Number {
            val start = index
            take('-')
            if (!take('0')) digits()
            if (take('.')) digits()
            if (take('e') || take('E')) {
                if (!take('+')) take('-')
                digits()
            }
            val raw = text.substring(start, index)
            // All v1 numeric fields require Long. Don't round a decimal to a
            // valid integer; still recognize finite numbers in future schemas.
            return raw.toLongOrNull() ?: raw.toDouble().also { require(it.isFinite()) }
        }

        private fun string(): String {
            require(take('"'))
            val result = StringBuilder()
            while (!take('"')) {
                val c = requireNotNull(peek())
                require(c >= ' ')
                index++
                if (c != '\\') {
                    result.append(c)
                    continue
                }
                val escape = requireNotNull(peek())
                index++
                result.append(when (escape) {
                    '"', '\\', '/' -> escape
                    'b' -> '\b'
                    'f' -> '\u000c'
                    'n' -> '\n'
                    'r' -> '\r'
                    't' -> '\t'
                    'u' -> {
                        var unit = 0
                        repeat(4) {
                            val digit = requireNotNull(peek())
                            require(digit in "0123456789abcdefABCDEF")
                            unit = unit * 16 + digit.digitToInt(16)
                            index++
                        }
                        unit.toChar()
                    }
                    else -> throw IllegalArgumentException("Invalid escape")
                })
            }
            var i = 0
            while (i < result.length) {
                val c = result[i++]
                if (c.isHighSurrogate()) require(i < result.length && result[i++].isLowSurrogate())
                else require(!c.isLowSurrogate())
            }
            return result.toString()
        }
    }

    // Python sorts Unicode scalars, not UTF-16 code units or localized text.
    val codePoints = Comparator<String> { a, b ->
        var i = 0
        while (i < a.length && i < b.length) {
            val x = a.codePointAt(i)
            val y = b.codePointAt(i)
            if (x != y) return@Comparator x.compareTo(y)
            i += Character.charCount(x)
        }
        a.length.compareTo(b.length)
    }

    fun encode(value: Any?, canonical: Boolean = false): String = buildString { writeValue(value, canonical) }

    private fun StringBuilder.writeValue(value: Any?, canonical: Boolean) {
        when (value) {
            null, is Boolean, is Long, is Int -> append(value)
            is String -> quote(value, canonical)
            is List<*> -> {
                append('[')
                value.forEachIndexed { i, item ->
                    if (i > 0) append(',')
                    writeValue(item, canonical)
                }
                append(']')
            }
            is Map<*, *> -> {
                val obj = value.obj()
                append('{')
                val keys = if (canonical) obj.keys.sortedWith(codePoints) else obj.keys
                keys.forEachIndexed { i, key ->
                    if (i > 0) append(',')
                    quote(key, canonical)
                    append(':')
                    writeValue(obj[key], canonical)
                }
                append('}')
            }
            else -> throw IllegalArgumentException("Unsupported JSON value")
        }
    }

    private fun StringBuilder.quote(text: String, ascii: Boolean) {
        append('"')
        for (c in text) when (c) {
            '"', '\\' -> append('\\').append(c)
            '\b' -> append("\\b")
            '\u000c' -> append("\\f")
            '\n' -> append("\\n")
            '\r' -> append("\\r")
            '\t' -> append("\\t")
            else -> if (c < ' ' || (ascii && c.code >= 127)) {
                append("\\u").append(c.code.toString(16).padStart(4, '0'))
            } else append(c)
        }
        append('"')
    }
}

// The parser constructs only string-keyed maps. Keep the unchecked cast here.
@Suppress("UNCHECKED_CAST")
internal fun Any?.obj(): JsonObject = requireNotNull(this as? JsonObject)
internal fun Any?.array(): List<*> = requireNotNull(this as? List<*>)
internal fun Any?.text(): String = requireNotNull(this as? String)
internal fun JsonObject.obj(key: String) = this[key].obj()
internal fun JsonObject.objects(key: String) = this[key].array().map { it.obj() }
internal fun JsonObject.strings(key: String) = this[key].array().map { it.text() }
internal fun JsonObject.text(key: String) = this[key].text()
internal fun JsonObject.bool(key: String) = requireNotNull(this[key] as? Boolean)
internal fun JsonObject.number(key: String, min: Long = 0, max: Long = MAX_SAFE_INTEGER): Long =
    requireNotNull(this[key] as? Long).also { require(it in min..max) }

internal fun JsonObject.closed(vararg required: String, optional: String? = null) {
    require(size == required.size + (if (optional != null && containsKey(optional)) 1 else 0))
    require(required.all { containsKey(it) })
}
