package io.github.amidrent.fpmi.state

import java.io.File

internal object Fixtures {
    private val web = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "web") }.first { File(it, "tests/fixtures/native/snapshot.json").isFile }

    fun load(name: String) = StrictJson.parse(File(web, "tests/fixtures/native/$name.json").readText())
    fun vectors(name: String) = load(name).array().map { it.obj() }
    val snapshot = load("snapshot").obj()
    val slots = snapshot.obj("schedule").objects("slots")
    val faculty = TimeAndProjection.facets.associateWith { emptyList<String>() } + mapOf("p" to "all", "q" to "")
    val initial = StateVerifier.initial(snapshot).document
    val selected = initial + mapOf("active" to faculty, "selection" to load("projection"))

    fun tracked() = mapOf("version" to StrictJson.VERSION, "schedule" to StrictJson.SCHEDULE, "diff" to StrictJson.DIFF)
        .mapValues { (name, limit) ->
            val text = File(web, "public/data/$name.json").inputStream().use { StrictJson.read(it, limit) }
            StrictJson.parse(text, limit)
        }

    fun replace(root: JsonObject, path: String, value: Any?): JsonObject {
        val keys = path.split('.')
        fun patch(node: Any?, i: Int): Any? {
            if (i == keys.size) return value
            val key = keys[i]
            if (node is List<*>) return node.toMutableList().apply { this[key.toInt()] = patch(this[key.toInt()], i + 1) }
            return node.obj() + (key to patch(node.obj()[key], i + 1))
        }
        return patch(root, 0).obj()
    }

    fun rehash(publication: JsonObject): JsonObject {
        val digest = SnapshotVerifier.contentHash(publication.obj("schedule"))
        return listOf("version.contentHash", "schedule.contentHash", "diff.currentHash").fold(publication) { value, path ->
            replace(value, path, digest)
        }
    }
}
