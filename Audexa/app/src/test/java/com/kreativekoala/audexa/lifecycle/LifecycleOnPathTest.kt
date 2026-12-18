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
 * The switched-on paths with a real WorkManager test driver. They run only in a test build that compiles an endpoint and key in:
 *   ./gradlew :app:testDebugUnitTest --tests '*lifecycle*' -PlifecycleDefault=true -PlifecycleBaseUrl=https://example.invalid/f -PlifecycleAppKey=testkey12345
 * In the shipped (default) build they are skipped; LifecycleOffByDefaultTest covers that build.
 * The phone's region comes from the Robolectric qualifier: NZ = informational notice, DE = Allow needed, none = unknown = Allow needed.
 */
abstract class LifecycleOnPathBase {
    protected val ctx: Context get() = ApplicationProvider.getApplicationContext()

    @Before fun setUp() {
        assumeTrue("needs -PlifecycleBaseUrl/-PlifecycleAppKey/-PlifecycleDefault=true", BuildConfig.LIFECYCLE_BASE_URL.isNotEmpty() && BuildConfig.LIFECYCLE_DEFAULT)
        WorkManagerTestInitHelper.initializeTestWorkManager(ctx)
        // The reporter and Analytics are process-wide singletons that outlive a test's Application: bind them to this test's context
        // first, so a leftover state from the previous test cannot schedule work now.
        LifecycleReporter.init(ctx)
        Analytics.init(ctx as Application, "https://example.invalid/api", "1.0")
        Analytics.setEnabled(true)
        WorkManager.getInstance(ctx).cancelAllWork().result.get()
        WorkManager.getInstance(ctx).pruneWork().result.get()
    }

    /** WorkManager cancels asynchronously: a "still scheduled" answer is re-checked for up to a second before it is believed. */
    protected fun scheduled(): Boolean {
        repeat(20) {
            val live = WorkManager.getInstance(ctx).getWorkInfosForUniqueWork("lifecycle_heartbeat").get().any { !it.state.isFinished }
            if (!live) return false
            Thread.sleep(50)
        }
        return true
    }

    protected fun stateFile() = File(ctx.noBackupFilesDir, "lifecycle_v1.json")
}

/** Outside the EEA, UK and Switzerland: informational notice, no tap needed. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class, qualifiers = "en-rNZ")
class LifecycleOnPathTest : LifecycleOnPathBase() {
    @Test fun nothingStartsUntilTheInformationalNoticeHasBeenShownThenItNeedsNoTap() {
        LifecycleReporter.init(ctx)
        assertTrue(LifecycleReporter.featureOn)
        assertFalse(LifecycleReporter.enabled)
        assertEquals(LifecycleUi.Notice(consent = false), LifecycleReporter.ui.value)
        LifecycleReporter.onSessionStart()
        assertFalse("not before the notice is on screen", scheduled())
        assertFalse(stateFile().exists())

        LifecycleReporter.noticeShown() // the card is on screen; nobody tapped anything
        assertTrue(LifecycleReporter.enabled)
        assertTrue(scheduled())
        assertEquals(LifecycleUi.Notice(consent = false), LifecycleReporter.ui.value) // still there until OK

        LifecycleReporter.dismissNotice()
        assertNull(LifecycleReporter.ui.value)
        assertTrue("OK does not stop the record", LifecycleReporter.enabled)
        LifecycleReporter.onSessionStart()
        LifecycleReporter.onScreen("home")
        assertTrue(stateFile().exists())
    }

    @Test fun switchingTheProfileSwitchOffStopsSendsDeletesTheRecordAndNoticeComesBackWhenOnAgain() {
        LifecycleReporter.init(ctx)
        LifecycleReporter.noticeShown()
        LifecycleReporter.dismissNotice()
        LifecycleReporter.onSessionStart()
        assertTrue(stateFile().exists())

        Analytics.setEnabled(false) // the Profile switch
        assertFalse(LifecycleReporter.enabled)
        assertFalse("work cancelled", scheduled())
        assertFalse("on-phone record deleted", stateFile().exists())
        assertNull(LifecycleReporter.ui.value)

        Analytics.setEnabled(true)
        assertFalse("nothing is sent until the notice has been shown again", LifecycleReporter.enabled)
        assertEquals(LifecycleUi.Notice(consent = false), LifecycleReporter.ui.value)
    }

    @Test fun allowIsNotRequiredAndConsentCallsDoNotChangeTheOtherAnalytics() {
        LifecycleReporter.init(ctx)
        LifecycleReporter.noticeShown()
        assertTrue(LifecycleReporter.enabled)
        assertTrue(Analytics.isEnabled())
    }
}

/** Germany: off until Allow. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class, qualifiers = "de-rDE")
class LifecycleOnPathEeaTest : LifecycleOnPathBase() {
    @Test fun consentNoticeAndNothingRunsUntilAllow() {
        LifecycleReporter.init(ctx)
        assertEquals(LifecycleUi.Notice(consent = true), LifecycleReporter.ui.value)
        LifecycleReporter.noticeShown() // being on screen is not consent here
        LifecycleReporter.onSessionStart()
        assertFalse(LifecycleReporter.enabled)
        assertFalse(scheduled())
        assertFalse(stateFile().exists())

        LifecycleReporter.acceptNotice()
        assertTrue(LifecycleReporter.enabled)
        assertTrue(scheduled())
        assertNull(LifecycleReporter.ui.value)
    }

    @Test fun notNowKeepsItOffAndLeavesTheOtherAnalyticsAlone() {
        LifecycleReporter.init(ctx)
        LifecycleReporter.declineNotice()
        assertFalse(LifecycleReporter.enabled)
        assertNull(LifecycleReporter.ui.value)
        assertTrue("the app's other anonymous statistics are not touched", Analytics.isEnabled())
        assertFalse(scheduled())
    }

    @Test fun afterAllowTurningTheProfileSwitchOffDeletesEverythingAndAsksAgainWhenBackOn() {
        LifecycleReporter.init(ctx)
        LifecycleReporter.acceptNotice()
        LifecycleReporter.onSessionStart()
        assertTrue(stateFile().exists())
        Analytics.setEnabled(false)
        assertFalse(LifecycleReporter.enabled)
        assertFalse(stateFile().exists())
        Analytics.setEnabled(true)
        assertFalse(LifecycleReporter.enabled)
        assertEquals(LifecycleUi.Notice(consent = true), LifecycleReporter.ui.value)
    }
}

/** No region signal at all: fail closed, same as the EEA. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class, qualifiers = "en")
class LifecycleOnPathUnknownCountryTest : LifecycleOnPathBase() {
    @Test fun unknownCountryIsTreatedAsEeaAndNeedsAllow() {
        LifecycleReporter.init(ctx)
        assertEquals(LifecycleUi.Notice(consent = true), LifecycleReporter.ui.value)
        LifecycleReporter.noticeShown()
        assertFalse(LifecycleReporter.enabled)
        assertFalse(scheduled())
        LifecycleReporter.acceptNotice()
        assertTrue(LifecycleReporter.enabled)
    }
}
