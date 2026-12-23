package com.kreativekoala.audexa

import com.kreativekoala.audexa.ask.AskBackground
import com.kreativekoala.audexa.ask.AskEpisode
import com.kreativekoala.audexa.ask.AskFailure
import com.kreativekoala.audexa.ask.AskFailureKind
import com.kreativekoala.audexa.ask.AskParsing
import com.kreativekoala.audexa.ask.AskPollMachine
import com.kreativekoala.audexa.ask.AskReasons
import com.kreativekoala.audexa.ask.AskStatus
import com.kreativekoala.audexa.ask.AskText
import com.kreativekoala.audexa.ask.BackgroundOutcome
import com.kreativekoala.audexa.ask.PendingAsk
import com.kreativekoala.audexa.ask.PollDecision
import com.kreativekoala.audexa.ask.PollPolicy
import com.kreativekoala.audexa.ask.PollResult
import com.kreativekoala.audexa.ask.text
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

/** Localized Ask reasons (server reason code -> app string) and the bounded background poll behind the result notification. Pure JVM. */
class AskReasonsTest {
    private val id = "11111111-2222-3333-4444-555555555555"

    private fun poll(status: String, reason: String?, message: String? = "English sentence") = AskParsing.parsePoll(
        200,
        """{"success":true,"data":{"id":"$id","status":"$status","progress":100,"language":"pt","sources":[],
           "reason":${reason?.let { "\"$it\"" } ?: "null"},"message":${message?.let { "\"$it\"" } ?: "null"}}}"""
    )

    private fun episode(status: AskStatus, audio: String? = null) =
        AskEpisode(id, status, 50, "pt", "Title", "Desc", audio, 60, emptyList(), null)

    // ---- reason codes ----

    @Test fun theAppKnowsExactlyTheServersReasonCodes() {
        val server = ServerRejectMessages.load()
        assumeTrue("backend source not in this checkout", server != null)
        assertEquals(server!!.keys.sorted(), AskReasons.ALL.sorted())
        assertEquals(20, AskReasons.ALL.toSet().size)
    }

    @Test fun knownCodesPassUnknownCodesAreDropped() {
        assertEquals("not_news", AskReasons.known("not_news"))
        assertEquals("not_news", AskReasons.known(" NOT_NEWS "))
        assertEquals("studio_busy", AskReasons.known("busy")) // POST /api/ask 429 error code
        assertNull(AskReasons.known("something_new"))
        assertNull(AskReasons.known(null))
        assertNull(AskReasons.known(""))
        assertNull(AskReasons.known("install_limit"))
    }

    @Test fun pollKeepsAKnownReasonAndDropsAnUnknownOne() {
        val known = (poll("rejected", "not_news") as PollResult.Seen).episode
        assertEquals("not_news", known.reason)
        assertEquals("English sentence", known.message)
        assertNull((poll("rejected", "brand_new_code") as PollResult.Seen).episode.reason)
        assertNull((poll("rejected", null) as PollResult.Seen).episode.reason) // server v79 and older send null for some rows
    }

    @Test fun theMachineCarriesTheReasonIntoTheFailure() {
        val m = AskPollMachine(PollPolicy(), startedAtMs = 0)
        for ((status, kind) in listOf("rejected" to AskFailureKind.REFUSED, "no_coverage" to AskFailureKind.NO_COVERAGE, "failed" to AskFailureKind.FAILED)) {
            val d = m.onResult(poll(status, if (status == "rejected") "pii" else status), 1_000) as PollDecision.Failed
            assertEquals(kind, d.failure.kind)
            assertEquals(if (status == "rejected") "pii" else status, d.failure.reason)
        }
    }

    @Test fun submitErrorsCarryTheirCode() {
        val advice = AskParsing.failureFromHttp(400, """{"success":false,"error":"advice","message":"The hosts talk about news"}""")
        assertEquals(AskFailureKind.INPUT, advice.kind)
        assertEquals("advice", advice.reason)
        assertEquals("studio_busy", AskParsing.failureFromHttp(429, """{"success":false,"error":"busy","message":"x"}""").reason)
        val ip = AskParsing.failureFromHttp(429, """{"success":false,"error":"ip_limit","message":"You have asked enough"}""")
        assertNull(ip.reason)
        assertEquals("You have asked enough", ip.message)
        assertNull(AskParsing.failureFromHttp(429, """{"error":{"status":429,"message":"Too many"}}""").reason) // shared limiter
    }

    @Test fun textOrderIsOurTranslationThenServerSentenceThenKind() {
        assertEquals(AskText.Reason("not_news"), AskFailure(AskFailureKind.REFUSED, "English", "not_news").text())
        assertEquals(AskText.Server("English"), AskFailure(AskFailureKind.REFUSED, "English", "unheard_of").text())
        assertEquals(AskText.Server("English"), AskFailure(AskFailureKind.REFUSED, "English", null).text())
        assertEquals(AskText.Kind(AskFailureKind.REFUSED), AskFailure(AskFailureKind.REFUSED, null, null).text())
        assertEquals(AskText.Kind(AskFailureKind.OFFLINE), AskFailure(AskFailureKind.OFFLINE, "  ", null).text())
    }

    // ---- background poll ----

    @Test fun backgroundPollIsSlowerThanTheScreen() {
        val bg = PollPolicy.BACKGROUND
        assertEquals(10_000L, bg.delayMs(0))
        assertEquals(20_000L, bg.delayMs(150_000))
        assertEquals(30_000L, bg.delayMs(20 * 60_000L))
        assertEquals(PendingAsk.MAX_AGE_MS, bg.timeoutMs)
        assertEquals(3_000L, PollPolicy().delayMs(0)) // the screen is unchanged
    }

    @Test fun backgroundPollEndsAtTheResumableWindow() {
        val m = AskPollMachine(PollPolicy.BACKGROUND, startedAtMs = 0)
        assertTrue(m.onResult(PollResult.Seen(episode(AskStatus.WRITING)), 29 * 60_000L) is PollDecision.Wait)
        val late = m.onResult(PollResult.Seen(episode(AskStatus.WRITING)), 31 * 60_000L) as PollDecision.Failed
        assertEquals(AskFailureKind.TIMEOUT, late.failure.kind)
        assertEquals(BackgroundOutcome.Stop, AskBackground.outcome(late, PendingAsk(id, 0, "pt"), 31 * 60_000L, 0))
    }

    @Test fun backgroundOutcomes() {
        val pending = PendingAsk(id, startedAtMs = 0, language = "pt")
        val now = 60_000L
        assertNull(AskBackground.outcome(PollDecision.Wait(10_000), pending, now, 0))
        val done = episode(AskStatus.COMPLETED, "https://a/x.mp3")
        assertEquals(BackgroundOutcome.Ready(done), AskBackground.outcome(PollDecision.Complete(done), pending, now, 0))
        for (kind in listOf(AskFailureKind.REFUSED, AskFailureKind.NO_COVERAGE, AskFailureKind.FAILED)) {
            val f = AskFailure(kind, "m", "failed")
            assertEquals(BackgroundOutcome.CouldNotMake(f), AskBackground.outcome(PollDecision.Failed(f), pending, now, 0))
        }
        assertEquals(BackgroundOutcome.Stop, AskBackground.outcome(PollDecision.Failed(AskFailure(AskFailureKind.NOT_FOUND)), pending, now, 0))
        // Network trouble: retried while the window is open and runs are left, never forever.
        val offline = PollDecision.Failed(AskFailure(AskFailureKind.OFFLINE))
        assertEquals(BackgroundOutcome.Retry, AskBackground.outcome(offline, pending, now, 0))
        assertEquals(BackgroundOutcome.Stop, AskBackground.outcome(offline, pending, now, AskBackground.MAX_RUNS - 1))
        assertEquals(BackgroundOutcome.Stop, AskBackground.outcome(offline, pending, PendingAsk.MAX_AGE_MS + 1, 0))
        assertEquals(BackgroundOutcome.Retry, AskBackground.afterBudget(pending, now, 1))
        assertEquals(BackgroundOutcome.Stop, AskBackground.afterBudget(pending, PendingAsk.MAX_AGE_MS + 1, 1))
        assertTrue(AskBackground.RUN_BUDGET_MS < 10 * 60_000L) // WorkManager's limit for one run
    }

    @Test fun notifyOncePerRequestNeverOnTheScreenNeverWithoutPermission() {
        assertTrue(AskBackground.shouldNotify(id, lastNotifiedId = null, screenVisible = false, permitted = true))
        assertTrue(AskBackground.shouldNotify(id, lastNotifiedId = "older-id", screenVisible = false, permitted = true))
        assertFalse(AskBackground.shouldNotify(id, lastNotifiedId = id, screenVisible = false, permitted = true))
        assertFalse(AskBackground.shouldNotify(id, lastNotifiedId = null, screenVisible = true, permitted = true))
        assertFalse(AskBackground.shouldNotify(id, lastNotifiedId = null, screenVisible = false, permitted = false))
    }
}

/** REJECT_MESSAGES from the backend source in this monorepo (ai-radio-backend/src/services/ask/ask.ts), or null when it is not checked out. */
object ServerRejectMessages {
    fun load(): Map<String, String>? {
        val file = listOf("../../ai-radio-backend", "../ai-radio-backend", "ai-radio-backend")
            .map { File(it, "src/services/ask/ask.ts") }.firstOrNull { it.isFile } ?: return null
        val src = file.readText()
        val block = src.substringAfter("export const REJECT_MESSAGES").substringAfter("{").substringBefore("\n};")
        val line = Regex("""^\s*(\w+):\s*(['`])(.*)\2,\s*$""")
        return block.lines().mapNotNull { line.find(it) }.associate { m ->
            m.groupValues[1] to m.groupValues[3].replace("\${MIN_REQUEST}", "8").replace("\${MAX_REQUEST}", "200")
        }
    }
}
