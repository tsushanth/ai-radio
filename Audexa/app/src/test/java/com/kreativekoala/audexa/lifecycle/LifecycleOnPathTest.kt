package com.kreativekoala.audexa.lifecycle

import android.app.Application
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.work.WorkManager
import androidx.work.testing.WorkManagerTestInitHelper
import com.kreativekoala.audexa.BuildConfig
import com.kreativekoala.audexa.analytics.Analytics
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File

/**
 * The switched-on path with a real WorkManager test driver. Runs only in a test build that compiles an endpoint and key in:
 *   ./gradlew :app:testDebugUnitTest --tests '*LifecycleOnPathTest' -PlifecycleDefault=true -PlifecycleBaseUrl=https://example.invalid/f -PlifecycleAppKey=testkey12345
 * In the shipped (default) build it is skipped; LifecycleOffByDefaultTest covers that build.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class LifecycleOnPathTest {
    private val ctx: Context get() = ApplicationProvider.getApplicationContext()

    @Before fun setUp() {
        assumeTrue("needs -PlifecycleBaseUrl/-PlifecycleAppKey/-PlifecycleDefault=true", BuildConfig.LIFECYCLE_BASE_URL.isNotEmpty() && BuildConfig.LIFECYCLE_DEFAULT)
        WorkManagerTestInitHelper.initializeTestWorkManager(ctx)
        Analytics.init(ctx as Application, "https://example.invalid/api", "1.0")
        Analytics.setEnabled(true)
    }

    private fun scheduled(): Boolean = WorkManager.getInstance(ctx).getWorkInfosForUniqueWork("lifecycle_heartbeat").get().any { !it.state.isFinished }

    @Test fun noticeFirstThenNothingRunsUntilAccepted() {
        LifecycleReporter.init(ctx)
        assertTrue(LifecycleReporter.featureOn)
        assertFalse(LifecycleReporter.enabled)
        assertEquals(LifecycleUi.Notice, LifecycleReporter.ui.value)
        LifecycleReporter.onSessionStart()
        assertFalse("no heartbeat work before the user accepted", scheduled())
        assertFalse(File(ctx.noBackupFilesDir, "lifecycle_v1.json").exists())
    }

    @Test fun acceptingSchedulesTheDailyWorkAndSwitchingStatsOffDeletesEverything() {
        LifecycleReporter.init(ctx)
        LifecycleReporter.acceptNotice()
        assertTrue(LifecycleReporter.enabled)
        assertNull(LifecycleReporter.ui.value)
        assertTrue(scheduled())
        LifecycleReporter.onSessionStart()
        LifecycleReporter.onScreen("home")
        assertTrue(File(ctx.noBackupFilesDir, "lifecycle_v1.json").exists())

        Analytics.setEnabled(false) // the Profile switch
        assertFalse(LifecycleReporter.enabled)
        assertFalse("work cancelled", scheduled())
        assertFalse("on-phone record deleted", File(ctx.noBackupFilesDir, "lifecycle_v1.json").exists())
        assertNull(LifecycleReporter.ui.value)

        Analytics.setEnabled(true) // switching back on asks again; nothing is sent under the old yes
        assertFalse(LifecycleReporter.enabled)
        assertEquals(LifecycleUi.Notice, LifecycleReporter.ui.value)
    }

    @Test fun decliningKeepsItOffAndDoesNotTouchTheStatsSwitch() {
        LifecycleReporter.init(ctx)
        LifecycleReporter.declineNotice()
        assertFalse(LifecycleReporter.enabled)
        assertNull(LifecycleReporter.ui.value)
        assertTrue(Analytics.isEnabled())
        assertFalse(scheduled())
    }
}
