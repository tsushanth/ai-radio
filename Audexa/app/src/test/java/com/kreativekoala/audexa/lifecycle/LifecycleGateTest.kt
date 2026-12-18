package com.kreativekoala.audexa.lifecycle

import com.kreativekoala.audexa.BuildConfig
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LifecycleGateTest {
    private val url = "https://x.supabase.co/functions/v1/lifecycle"

    @Test fun theDefaultDebugBuildKeepsTheFlagOff() {
        // Guards the debug defaults (owner 2026-12-18: release builds are ON, see build.gradle.kts). Unit tests run the debug build
        // type: the public endpoint is compiled in, the key may be (it comes from ~/.gradle/gradle.properties), and the flag is off,
        // so nothing runs. A test build passes -PlifecycleDefault=true and fails this on purpose.
        assertEquals("https://shufmkocfnjnlwshqrue.supabase.co/functions/v1/lifecycle", BuildConfig.LIFECYCLE_BASE_URL)
        assertFalse(BuildConfig.LIFECYCLE_DEFAULT)
        assertTrue(BuildConfig.LIFECYCLE_VERSION.endsWith("-debug"))
        assertFalse(LifecycleGate.featureOn(BuildConfig.LIFECYCLE_BASE_URL, BuildConfig.LIFECYCLE_APP_KEY, null, BuildConfig.LIFECYCLE_DEFAULT))
    }

    @Test fun featureNeedsEndpointKeyAndTheFlag() {
        assertTrue(LifecycleGate.featureOn(url, "key12345", null, true))
        assertFalse(LifecycleGate.featureOn(url, "key12345", null, false))
        assertFalse(LifecycleGate.featureOn("", "key12345", null, true))
        assertFalse(LifecycleGate.featureOn(url, "", null, true))
        assertFalse(LifecycleGate.featureOn("http://insecure.example.com/x", "key12345", null, true))
    }

    @Test fun aDebugOverrideWinsButCannotCreateAnEndpoint() {
        assertTrue(LifecycleGate.featureOn(url, "key12345", true, false))
        assertFalse(LifecycleGate.featureOn(url, "key12345", false, true))
        assertFalse(LifecycleGate.featureOn("", "", true, true))
    }

    // ---- outside the restricted countries: the notice only has to have been shown, no tap ----

    @Test fun outsideTheRestrictedCountriesShowingTheNoticeIsEnough() {
        for (n in listOf(NoticeState.SHOWN, NoticeState.DISMISSED, NoticeState.ACCEPTED)) {
            assertTrue("$n", LifecycleGate.active(true, true, n, restricted = false))
        }
    }

    @Test fun nothingStartsBeforeTheNoticeHasBeenOnScreen() {
        assertFalse(LifecycleGate.active(true, true, NoticeState.UNSET, restricted = false))
    }

    @Test fun theProfileSwitchOrTheFlagOffStopsEverythingInEveryCountry() {
        for (r in listOf(false, true)) for (n in NoticeState.values()) {
            assertFalse(LifecycleGate.active(true, false, n, r)) // Profile switch off
            assertFalse(LifecycleGate.active(false, true, n, r)) // flag / endpoint off
        }
    }

    @Test fun anInformationalNoticeIsShownUntilItIsClosedAndNeverAfter() {
        assertEquals(NoticeKind.INFO, LifecycleGate.noticeToShow(true, true, NoticeState.UNSET, false))
        assertEquals(NoticeKind.INFO, LifecycleGate.noticeToShow(true, true, NoticeState.SHOWN, false))
        assertEquals(NoticeKind.NONE, LifecycleGate.noticeToShow(true, true, NoticeState.DISMISSED, false))
    }

    // ---- EEA, UK, Switzerland or unknown country: off until Allow ----

    @Test fun inTheRestrictedCountriesNothingStartsWithoutAllow() {
        for (n in listOf(NoticeState.UNSET, NoticeState.SHOWN, NoticeState.DISMISSED, NoticeState.DECLINED)) {
            assertFalse("$n", LifecycleGate.active(true, true, n, restricted = true))
        }
        assertTrue(LifecycleGate.active(true, true, NoticeState.ACCEPTED, restricted = true))
    }

    @Test fun theConsentNoticeIsAskedUntilTheyChoose() {
        for (n in listOf(NoticeState.UNSET, NoticeState.SHOWN, NoticeState.DISMISSED)) {
            assertEquals("$n", NoticeKind.CONSENT, LifecycleGate.noticeToShow(true, true, n, restricted = true))
        }
        assertEquals(NoticeKind.NONE, LifecycleGate.noticeToShow(true, true, NoticeState.ACCEPTED, true))
        assertEquals(NoticeKind.NONE, LifecycleGate.noticeToShow(true, true, NoticeState.DECLINED, true))
    }

    @Test fun aDeclineIsRespectedEvenIfThePhoneLaterReportsAnotherCountry() {
        assertFalse(LifecycleGate.active(true, true, NoticeState.DECLINED, restricted = false))
        assertEquals(NoticeKind.NONE, LifecycleGate.noticeToShow(true, true, NoticeState.DECLINED, false))
    }

    @Test fun someoneWhoOnlySawTheInfoNoticeIsAskedForConsentWhenTheyAppearInARestrictedCountry() {
        assertFalse(LifecycleGate.active(true, true, NoticeState.DISMISSED, restricted = true))
        assertEquals(NoticeKind.CONSENT, LifecycleGate.noticeToShow(true, true, NoticeState.DISMISSED, true))
    }

    @Test fun noNoticeWhileTheFeatureOrTheProfileSwitchIsOff() {
        for (r in listOf(false, true)) for (n in NoticeState.values()) {
            assertEquals(NoticeKind.NONE, LifecycleGate.noticeToShow(false, true, n, r))
            assertEquals(NoticeKind.NONE, LifecycleGate.noticeToShow(true, false, n, r))
        }
    }
}
