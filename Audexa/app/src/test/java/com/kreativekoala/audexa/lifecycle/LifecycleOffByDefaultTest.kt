package com.kreativekoala.audexa.lifecycle

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The default debug build (flag off; release builds are ON since 12.16.1): the reporter must do nothing at all. No file, no preferences, no
 * scheduled work, no UI, and every hook returns at once.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class LifecycleOffByDefaultTest {
    private val ctx: Context get() = ApplicationProvider.getApplicationContext()

    @Test fun initDoesNothingWhenNothingIsCompiledIn() {
        LifecycleReporter.init(ctx)
        assertFalse(LifecycleReporter.enabled)
        assertFalse(LifecycleReporter.featureOn)
        assertNull(LifecycleReporter.ui.value)
    }

    @Test fun hooksAreNoOpsAndLeaveNoTraceOnThePhone() {
        LifecycleReporter.init(ctx)
        LifecycleReporter.onSessionStart()
        LifecycleReporter.onActive()
        LifecycleReporter.onScreen("home")
        LifecycleReporter.onPlaybackFailure("stream", "ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT")
        LifecycleReporter.onEpisodeLoadFailed()
        LifecycleReporter.onAnalyticsChanged(false)
        LifecycleReporter.onAnalyticsChanged(true)
        assertNull("no prompt may be queued", LifecycleReporter.ui.value)
        assertEquals("no state file", emptyList<String>(), ctx.noBackupFilesDir.list().orEmpty().filter { it.startsWith("lifecycle") })
        // With the endpoint and key compiled in, turning statistics off still clears (possibly creating an empty prefs file); nothing is stored.
        assertTrue("nothing stored in preferences", ctx.getSharedPreferences("lifecycle_flags", Context.MODE_PRIVATE).all.isEmpty())
    }

    @Test fun noticeCallsCannotSwitchItOnWhileTheFeatureIsOff() {
        LifecycleReporter.init(ctx)
        LifecycleReporter.noticeShown()
        LifecycleReporter.dismissNotice()
        LifecycleReporter.acceptNotice()
        LifecycleReporter.declineNotice()
        assertFalse(LifecycleReporter.enabled)
        assertNull(LifecycleReporter.ui.value)
        assertFalse(java.io.File(ctx.applicationInfo.dataDir, "shared_prefs/lifecycle_flags.xml").exists())
    }
}
