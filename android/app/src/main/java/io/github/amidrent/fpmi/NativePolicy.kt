package io.github.amidrent.fpmi

internal fun supportsWebView(version: String?, minimum: Int): Boolean {
    val major = version?.substringBefore('.')?.toIntOrNull() ?: return false
    return major >= minimum
}

private val driveSource = Regex("""https://drive\.google\.com/(drive/folders/[a-zA-Z0-9_-]+|file/d/[a-zA-Z0-9_-]+/view)""")

internal fun approvedLink(url: String, fixedLinks: Set<String>): Boolean =
    url.startsWith("https://") && (url in fixedLinks || driveSource.matches(url))
