package com.kreativekoala.audexa

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class EnjoyPromptTest {
    @Test fun hasTextGoesToAnalyticsAsABoolean() {
        assertEquals(mapOf<String, Any>("has_text" to true), EnjoyPrompt.analyticsParams(mapOf("has_text" to "true")))
        assertEquals(mapOf<String, Any>("has_text" to false), EnjoyPrompt.analyticsParams(mapOf("has_text" to "false")))
        assertEquals(mapOf<String, Any>("placement" to "home"), EnjoyPrompt.analyticsParams(mapOf("placement" to "home")))
        // The No step's reasons never go to analytics (the server rejects unknown keys); they go with the answer.
        assertEquals(mapOf<String, Any>("placement" to "home", "has_text" to true), EnjoyPrompt.analyticsParams(mapOf("placement" to "home", "has_text" to "true", "reasons" to "too_slow")))
    }

    private val src = File("src/main/java/com/kreativekoala/audexa")

    /** The question is offered only from the idle-screen moment (nothing playing, no paywall), never mid-listen. */
    @Test fun askedOnlyFromTheIdleScreenMoment() {
        val callers = src.walkTopDown().filter { it.extension == "kt" && it.name != "EnjoyPrompt.kt" }
            .filter { it.readText().contains("EnjoyPrompt.maybeShow") || it.readText().contains("Enjoy.maybeShow") }
            .map { it.name }.toSet()
        assertEquals(setOf("AskForRatingWhenIdle.kt"), callers)
        val idle = File(src, "ui/AskForRatingWhenIdle.kt").readText()
        assertTrue("review ask goes first", idle.indexOf("RatingKit.askIfPending") < idle.indexOf("EnjoyPrompt.maybeShow"))
        assertTrue("guarded by idle", idle.indexOf("if (!idle) return") < idle.indexOf("EnjoyPrompt.maybeShow"))
    }

    /** Every finished listen records the review moment and the Enjoy success together; no eligibility override. */
    @Test fun finishedListenRecordsAnEnjoySuccess() {
        val audio = File(src, "service/AudioManager.kt").readText()
        val rk = audio.indexOf("RatingKit.recordSuccess(context)")
        assertTrue(rk >= 0 && audio.indexOf("com.kreativekoala.enjoy.Enjoy.recordSuccess(context, \"listen_finished\")") > rk)
        val app = File(src, "AudexaApplication.kt").readText()
        for (k in listOf("minSuccesses", "minDistinctDays", "totalSuccesses")) assertTrue(k, !app.contains(k))
    }

    @Test fun placementsAreValidIds() {
        for (p in listOf(EnjoyPrompt.PLACEMENT_HOME, EnjoyPrompt.PLACEMENT_TOPIC)) {
            assertTrue(p, Regex("[a-z0-9_]{1,40}").matches(p))
        }
    }
}
