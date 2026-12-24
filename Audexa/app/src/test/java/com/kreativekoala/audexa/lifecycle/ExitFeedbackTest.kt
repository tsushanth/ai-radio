package com.kreativekoala.audexa.lifecycle

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The exit questions ("why are you leaving?"): forms, limits and the wire format (no install id, no context). */
class ExitFeedbackTest {
    private val serverId = Regex("^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$")
    private val settings = FeedbackForms.exitByTrigger(FeedbackForms.TRIGGER_SETTINGS)!!
    private val delete = FeedbackForms.exitByTrigger(FeedbackForms.TRIGGER_DELETE)!!

    @Test fun triggersAndFamilyMatchThePortfolioContract() {
        assertEquals("settings_feedback", FeedbackForms.TRIGGER_SETTINGS)
        assertEquals("delete_account", FeedbackForms.TRIGGER_DELETE)
        assertEquals(setOf("settings_feedback", "delete_account"), FeedbackForms.EXIT.map { it.trigger }.toSet())
        for (f in FeedbackForms.EXIT) {
            assertEquals("exit", f.family)
            assertTrue(serverId.matches(f.trigger))
            assertTrue(f.options.size in 2..6)
            f.options.forEach { assertTrue(it.id, serverId.matches(it.id)) }
            assertEquals(f.options.map { it.id }.toSet().size, f.options.size)
            assertEquals(0L, f.delayMs)
            assertTrue(f.options.last().id == "other")
        }
        assertEquals(1, delete.maxShows)
    }

    @Test fun exitFormsStayOutOfTheAutomaticList() {
        // The return question is the app's own; no second one is added, and the automatic policy never sees the exit forms.
        assertEquals(1, FeedbackForms.ALL.count { it.family == "return" })
        assertTrue(FeedbackForms.ALL.none { it.family == "exit" })
        assertNull(FeedbackForms.byTrigger(FeedbackForms.TRIGGER_SETTINGS))
        assertEquals(PromptDenial.UNKNOWN_FORM, PromptPolicy.check(FeedbackForms.TRIGGER_DELETE, PromptHistory(), 0, false))
    }

    @Test fun theSendFeedbackRowAlwaysOpensTheQuestion() {
        val blocked = PromptHistory(lastShownMs = 1, snoozeUntilMs = Long.MAX_VALUE, never = true, shows = mapOf("settings_feedback" to 50))
        assertNull(ExitPolicy.check(settings, blocked, userRequested = true))
    }

    @Test fun afterDeletionAskedOnceAndNotAfterDontAskAgain() {
        assertNull(ExitPolicy.check(delete, PromptHistory(), userRequested = false))
        // Snooze and the gap between automatic prompts do not hold it back: it follows the user's own action.
        assertNull(ExitPolicy.check(delete, PromptHistory(lastShownMs = 1, snoozeUntilMs = Long.MAX_VALUE), userRequested = false))
        val shownOnce = PromptPolicy.onShown(PromptHistory(), "delete_account", 10)
        assertEquals(PromptDenial.TOO_MANY_SHOWS, ExitPolicy.check(delete, shownOnce, userRequested = false))
        assertEquals(PromptDenial.NEVER_ASK, ExitPolicy.check(delete, PromptPolicy.onNever(PromptHistory()), userRequested = false))
    }

    @Test fun nonExitFormsAreRefusedByTheExitPolicy() {
        val friction = FeedbackForms.byTrigger(FeedbackForms.TRIGGER_PLAYBACK_ERROR)!!
        assertEquals(PromptDenial.UNKNOWN_FORM, ExitPolicy.check(friction, PromptHistory(), userRequested = true))
        assertNull(FeedbackPayload.exitAnswer(friction, "other", null, "1", 30, "en"))
    }

    @Test fun exitAnswerCarriesNoInstallIdAndNoContext() {
        val body = FeedbackPayload.exitAnswer(delete, "privacy", "  too much data  ", "12.16.10", 34, "en")!!
        val o = Json.parseToJsonElement(body).jsonObject
        assertEquals(FeedbackPayload.EXIT_ANSWER_KEYS, o.keys)
        assertFalse("sig_id" in o.keys)
        assertFalse("ctx" in o.keys)
        assertEquals("audexa", o["app"]!!.jsonPrimitive.content)
        assertEquals("answer", o["type"]!!.jsonPrimitive.content)
        assertEquals("exit", o["form"]!!.jsonPrimitive.content)
        assertEquals("delete_account", o["trigger"]!!.jsonPrimitive.content)
        assertEquals(listOf("privacy"), o["answer"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals("too much data", o["note"]!!.jsonPrimitive.content)
    }

    @Test fun exitNoteIsOptionalAndOptionsAreAllowListed() {
        val o = Json.parseToJsonElement(FeedbackPayload.exitAnswer(settings, "price", "  ", "1", 30, "en")!!).jsonObject
        assertFalse("note" in o.keys)
        assertNull(FeedbackPayload.exitAnswer(settings, "privacy", null, "1", 30, "en")) // not offered on the settings form
        assertNull(FeedbackPayload.exitAnswer(settings, "free text", null, "1", 30, "en"))
    }

    @Test fun exitCountersHaveNoIdAndNoText() {
        val o = Json.parseToJsonElement(FeedbackPayload.event(settings, "answered")).jsonObject
        assertEquals(FeedbackPayload.EVENT_KEYS, o.keys)
        assertEquals("exit", o["form"]!!.jsonPrimitive.content)
        assertEquals("settings_feedback", o["trigger"]!!.jsonPrimitive.content)
    }
}
