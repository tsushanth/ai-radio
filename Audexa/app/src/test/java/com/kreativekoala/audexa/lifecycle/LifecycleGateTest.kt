package com.kreativekoala.audexa.lifecycle

import com.kreativekoala.audexa.BuildConfig
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LifecycleGateTest {
    private val url = "https://x.supabase.co/functions/v1/lifecycle"

    @Test fun theDefaultBuildHasNoEndpointNoKeyAndTheFlagOff() {
        // Guards the shipped defaults. A test build passes -PlifecycleDefault/-PlifecycleBaseUrl/-PlifecycleAppKey and skips this run.
        assertEquals("", BuildConfig.LIFECYCLE_BASE_URL)
        assertEquals("", BuildConfig.LIFECYCLE_APP_KEY)
        assertFalse(BuildConfig.LIFECYCLE_DEFAULT)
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

    @Test fun activeNeedsTheStatsSwitchAndAnAcceptedNotice() {
        assertTrue(LifecycleGate.active(true, true, NoticeState.ACCEPTED))
        assertFalse(LifecycleGate.active(true, false, NoticeState.ACCEPTED)) // Profile switch off
        assertFalse(LifecycleGate.active(true, true, NoticeState.UNSET)) // never agreed to the new wording
        assertFalse(LifecycleGate.active(true, true, NoticeState.DECLINED))
        assertFalse(LifecycleGate.active(false, true, NoticeState.ACCEPTED))
    }

    @Test fun theNoticeIsAskedOnlyWhenItCouldMatterAndOnlyOnce() {
        assertTrue(LifecycleGate.shouldAskNotice(true, true, NoticeState.UNSET))
        assertFalse(LifecycleGate.shouldAskNotice(false, true, NoticeState.UNSET)) // feature off: nothing changes for anyone
        assertFalse(LifecycleGate.shouldAskNotice(true, false, NoticeState.UNSET)) // switch off: they already said no
        assertFalse(LifecycleGate.shouldAskNotice(true, true, NoticeState.ACCEPTED))
        assertFalse(LifecycleGate.shouldAskNotice(true, true, NoticeState.DECLINED))
    }
}
