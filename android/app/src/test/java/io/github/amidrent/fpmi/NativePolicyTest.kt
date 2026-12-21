package io.github.amidrent.fpmi

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NativePolicyTest {
    @Test fun webViewBoundary() {
        for (version in listOf(null, "", "unknown", "110.0.5481.65")) {
            assertFalse(supportsWebView(version, 111))
        }
        assertTrue(supportsWebView("111.0.5563.58", 111))
        assertTrue(supportsWebView("140.0.0.0", 111))
    }

    @Test fun externalDestinations() {
        val links = setOf("https://fpmi.bsu.by/timetable")
        val folder = "https://drive.google.com/drive/folders/abc_123-xyz"
        assertTrue(approvedLink(links.single(), links))
        assertTrue(approvedLink(folder, links))
        assertTrue(approvedLink("https://drive.google.com/file/d/abc/view", links))
        for (url in listOf("intent://example", "http://fpmi.bsu.by/timetable", "https://fpmi.bsu.by/",
            links.single() + "?next=x", "$folder#fragment", "$folder/../", "$folder%2f", "$folder\n",
            folder.replace(".com", ".com.example.org"), folder.replace("https://", "https://guest@"))) {
            assertFalse(approvedLink(url, links))
        }
    }
}
