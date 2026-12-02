package com.kreativekoala.audexa

import com.kreativekoala.audexa.data.model.AvailabilityCards
import com.kreativekoala.audexa.data.model.LanguageInterestRequest
import com.kreativekoala.audexa.data.model.LanguageInterestRules
import com.kreativekoala.audexa.data.model.LanguageInterestSync
import com.kreativekoala.audexa.data.model.OptIn
import com.kreativekoala.audexa.data.model.OptInNext
import com.kreativekoala.audexa.data.model.PendingInterest
import com.kreativekoala.audexa.data.model.RemoteLanguages
import com.kreativekoala.audexa.data.model.SendOutcome
import com.kreativekoala.audexa.data.model.SupportedLanguage
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** Language interest: a pick of a language without podcasts is sent to the backend (signed in: by token; signed out: by install id). */
class LanguageInterestSyncTest {
    @Before fun fresh() = RemoteLanguages.clear()
    @After fun cleanUp() = RemoteLanguages.clear()

    /** A fake phone and server: [answers] are the HTTP statuses (null = offline) given to successive requests. */
    private class Rig(var signedIn: Boolean, var answers: MutableList<Int?> = mutableListOf(), var analytics: Boolean = true) {
        val sent = mutableListOf<LanguageInterestRequest>()
        var pending: String? = null
        val sync = LanguageInterestSync(
            hasSessionToken = { signedIn },
            installId = { "install-1" },
            post = { r -> sent += r; if (answers.isEmpty()) 200 else answers.removeAt(0) },
            loadPending = { pending },
            savePending = { pending = it },
            analyticsEnabled = { analytics },
        )
    }

    // ---- logged in / logged out, notify true / false

    @Test fun signedInSendsNoInstallIdBecauseTheTokenSaysWho() = runBlocking {
        val rig = Rig(signedIn = true)
        assertEquals(SendOutcome.SENT, rig.sync.record(SupportedLanguage.KOREAN, notify = false))
        assertEquals(listOf(LanguageInterestRequest("ko", false, null)), rig.sent)
    }

    @Test fun signedOutSendsTheInstallId() = runBlocking {
        val rig = Rig(signedIn = false)
        rig.sync.record(SupportedLanguage.KOREAN, notify = false)
        assertEquals(listOf(LanguageInterestRequest("ko", false, "install-1")), rig.sent)
    }

    @Test fun optInSendsNotifyTrueAndAPlainPickNotifyFalse() = runBlocking {
        val rig = Rig(signedIn = false)
        rig.sync.record(SupportedLanguage.CHINESE, notify = false)
        rig.sync.record(SupportedLanguage.CHINESE, notify = true)
        assertEquals(listOf(false, true), rig.sent.map { it.notify })
        assertEquals(listOf("zh", "zh"), rig.sent.map { it.language })
    }

    @Test fun filipinoIsSentWithItsThreeLetterCode() = runBlocking {
        val rig = Rig(signedIn = true)
        rig.sync.record(SupportedLanguage.TAGALOG, notify = true)
        assertEquals("fil", rig.sent.single().language)
    }

    @Test fun theRequestCarriesNothingBeyondLanguageNotifyAndInstallId() {
        val json = Json { encodeDefaults = true; explicitNulls = false }
        assertEquals("""{"language":"ko","notify":true}""", json.encodeToString(LanguageInterestRequest("ko", true, null)))
        assertEquals("""{"language":"ko","notify":false,"install_id":"abc"}""", json.encodeToString(LanguageInterestRequest("ko", false, "abc")))
        // The app's own Json (encodeDefaults, nulls kept) sends "install_id":null for a signed-in listener: the server treats it as absent.
        assertEquals("""{"language":"ko","notify":true,"install_id":null}""", Json { encodeDefaults = true }.encodeToString(LanguageInterestRequest("ko", true, null)))
    }

    @Test fun withUsageStatisticsOffAPlainPickIsNotSentButAnOptInIs() = runBlocking {
        val rig = Rig(signedIn = true, analytics = false)
        assertEquals(SendOutcome.DROP, rig.sync.record(SupportedLanguage.KOREAN, notify = false))
        assertTrue(rig.sent.isEmpty())
        assertNull(rig.pending) // and nothing waits in the queue either
        assertEquals(SendOutcome.SENT, rig.sync.record(SupportedLanguage.KOREAN, notify = true)) // the listener asked to be told
        assertEquals(listOf(true), rig.sent.map { it.notify })
    }

    // ---- offline queueing

    @Test fun offlineRequestsWaitAndAreSentWhenTheConnectionIsBack() = runBlocking {
        val rig = Rig(signedIn = false, answers = mutableListOf(null)) // the first send has no answer
        assertEquals(SendOutcome.RETRY_LATER, rig.sync.record(SupportedLanguage.KOREAN, notify = true))
        assertEquals("ko:1", rig.pending)
        // Back online: the next call (here the launch-time flush) sends it, and the queue empties.
        rig.sync.flush()
        assertEquals(2, rig.sent.size)
        assertEquals("", rig.pending)
        assertEquals(LanguageInterestRequest("ko", true, "install-1"), rig.sent.last())
    }

    @Test fun aServerErrorKeepsTheRequestButARefusalDropsIt() = runBlocking {
        val rig = Rig(signedIn = true, answers = mutableListOf(503))
        assertEquals(SendOutcome.RETRY_LATER, rig.sync.record(SupportedLanguage.KOREAN, notify = false))
        assertEquals("ko:0", rig.pending)
        rig.answers = mutableListOf(400)
        rig.sync.flush()
        assertEquals("", rig.pending) // 400 cannot be fixed by retrying
    }

    @Test fun anExpiredSessionIsRetriedNotDropped() {
        assertEquals(SendOutcome.RETRY_LATER, LanguageInterestRules.classify(401))
        assertEquals(SendOutcome.RETRY_LATER, LanguageInterestRules.classify(429))
        assertEquals(SendOutcome.DROP, LanguageInterestRules.classify(404))
        assertEquals(SendOutcome.SENT, LanguageInterestRules.classify(204))
    }

    @Test fun whoAsksIsDecidedWhenItIsSentNotWhenItWasQueued() = runBlocking {
        val rig = Rig(signedIn = false, answers = mutableListOf(null))
        rig.sync.record(SupportedLanguage.KOREAN, notify = true) // queued while signed out
        rig.signedIn = true // signs in before the connection returns
        rig.sync.flush()
        assertNull(rig.sent.last().installId) // now sent under the account
    }

    @Test fun anOptInIsNeverDowngradedAndTheQueueIsBounded() {
        var q = listOf(PendingInterest("ko", true))
        q = LanguageInterestRules.enqueue(q, PendingInterest("ko", false))
        assertEquals(listOf(PendingInterest("ko", true)), q)
        for (c in listOf("zh", "hi", "ja", "fil", "ar", "th", "vi", "ms", "ca", "hr", "no", "sk")) q = LanguageInterestRules.enqueue(q, PendingInterest(c, false))
        assertEquals(LanguageInterestRules.MAX_PENDING, q.size)
        assertEquals(q, LanguageInterestRules.decode(LanguageInterestRules.encode(q)))
        assertEquals(emptyList<PendingInterest>(), LanguageInterestRules.decode("x y,12:1,::,ko1"))
    }

    // ---- notification permission

    @Test fun permissionIsAskedOnlyAfterTheTapAndOnlyWhenAPushCanBeSent() {
        assertEquals(OptInNext.REQUEST_PERMISSION, OptIn.afterTap(sdkInt = 34, permissionGranted = false, tokenAvailable = true))
        assertEquals(OptInNext.PUSH_READY, OptIn.afterTap(34, permissionGranted = true, tokenAvailable = true))
        assertEquals(OptInNext.PUSH_READY, OptIn.afterTap(31, permissionGranted = false, tokenAvailable = true)) // no runtime permission before 13
        // No push token (the app has no push SDK today): no prompt that could not be honoured; the in-app message is used.
        assertEquals(OptInNext.IN_APP_ONLY, OptIn.afterTap(34, permissionGranted = false, tokenAvailable = false))
    }

    @Test fun refusingTheNotificationPermissionFallsBackToAnInAppMessage() {
        assertEquals(OptInNext.IN_APP_ONLY, OptIn.afterPermission(granted = false))
        assertEquals(OptInNext.PUSH_READY, OptIn.afterPermission(granted = true))
    }

    // ---- the "now available" card

    @Test fun theCardAppearsOnlyWhenTheServerListsALanguageTheListenerAskedAbout() {
        val asked = setOf("ko", "zh", "ca", "nonsense")
        assertEquals(emptyList<SupportedLanguage>(), AvailabilityCards.ready(asked) { RemoteLanguages.isEnabled(it) })
        RemoteLanguages.update(listOf(RemoteLanguages.Entry("ca", true, false), RemoteLanguages.Entry("vi", true, false)))
        assertEquals(listOf(SupportedLanguage.CATALAN), AvailabilityCards.ready(asked) { RemoteLanguages.isEnabled(it) })
        assertTrue(AvailabilityCards.ready(emptySet()) { true }.isEmpty())
    }

    @Test fun aSwitchedOffLanguageTakesTheCardAwayAgain() {
        RemoteLanguages.update(listOf(RemoteLanguages.Entry("ca", true, false)))
        assertFalse(AvailabilityCards.ready(setOf("ca")) { RemoteLanguages.isEnabled(it) }.isEmpty())
        RemoteLanguages.update(emptyList())
        assertTrue(AvailabilityCards.ready(setOf("ca")) { RemoteLanguages.isEnabled(it) }.isEmpty())
    }
}
