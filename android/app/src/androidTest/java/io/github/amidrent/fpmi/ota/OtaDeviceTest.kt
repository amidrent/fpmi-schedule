package io.github.amidrent.fpmi.ota

import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.github.amidrent.fpmi.MainActivity
import io.github.amidrent.fpmi.state.StrictJson
import io.github.amidrent.fpmi.state.obj
import io.github.amidrent.fpmi.state.text
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.io.encoding.Base64

/** Run on a clean offline device, including API 24 with a supported System WebView. */
@RunWith(AndroidJUnit4::class)
class OtaDeviceTest {
    @Test fun verifiesTheNodeVectorWithoutAPlatformEd25519Provider() {
        val assets = InstrumentationRegistry.getInstrumentation().context.assets
        val data = assets.open("interop.json").use { StrictJson.parse(StrictJson.read(it, StrictJson.VERSION)).obj() }
        val verifier = requireNotNull(ManifestVerifier.pinned(Base64.decode(data.text("publicKey"))))
        val manifest = verifier.verify(StrictJson.encode(data.obj("manifest")).byteInputStream(), data.text("endpoint"))
        assertEquals(1000001L, manifest.meta.bundleVersion)
    }

    @Test fun realLocalDocumentConfirmsWithoutANetworkOrAnOtaKey() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            val confirmed = CountDownLatch(1)
            repeat(120) {
                scenario.onActivity { activity ->
                    if (activity.session?.canWrite() == true) {
                        assertEquals("https://localhost/", activity.getBridge().webView.url)
                        confirmed.countDown()
                    }
                }
                if (confirmed.await(100, TimeUnit.MILLISECONDS)) return@use
            }
            assertTrue("No confirmed local dashboard or profile picker", confirmed.count == 0L)
        }
    }
}
