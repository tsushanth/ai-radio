package com.kreativekoala.audexa.lifecycle

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FeedbackFormsTest {
    private val serverId = Regex("^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$")
    private val form = FeedbackForms.byTrigger(FeedbackForms.TRIGGER_RADIO_UNREACHABLE)!!

    @Test fun everyIdPassesTheServersChecks() {
        for (f in FeedbackForms.ALL) {
            assertTrue(f.trigger, serverId.matches(f.trigger))
            assertTrue(f.family, f.family in setOf("friction", "return"))
            assertTrue(f.options.size in 2..5)
            f.options.forEach { assertTrue(it.id, serverId.matches(it.id)) }
            assertEquals(f.options.map { it.id }.toSet().size, f.options.size)
        }
        assertEquals(FeedbackForms.ALL.map { it.trigger }.toSet().size, FeedbackForms.ALL.size)
    }

    @Test fun theThreeFailurePointsAndTheReturnPromptExist() {
        assertEquals(
            setOf("radio_unreachable", "playback_error", "episode_load_failed", "return_after_inactivity"),
            FeedbackForms.ALL.map { it.trigger }.toSet()
        )
        assertEquals("radio_unreachable", FeedbackForms.triggerForPlayback("stream"))
        assertEquals("playback_error", FeedbackForms.triggerForPlayback("episode"))
        assertEquals(14L, FeedbackForms.RETURN_AFTER_DAYS)
    }

    @Test fun failurePromptsWaitSoRetryCanBePressedFirst() {
        FeedbackForms.ALL.filter { it.family == "friction" }.forEach { assertTrue(it.delayMs >= 5_000) }
    }

    @Test fun answerPayloadHasExactlyThePinnedKeys() {
        val body = FeedbackPayload.answer(form, "no_sound", "  it keeps cutting out  ", "11111111-2222-4333-8444-555555555555", "12.14.2", 34, "en", "live_radio", "stream_network")!!
        val o = Json.parseToJsonElement(body).jsonObject
        assertEquals(FeedbackPayload.ANSWER_KEYS, o.keys)
        assertEquals("friction", o["form"]!!.jsonPrimitive.content)
        assertEquals("radio_unreachable", o["trigger"]!!.jsonPrimitive.content)
        assertEquals(listOf("no_sound"), o["answer"]!!.jsonArray.map { it.jsonPrimitive.content })
        assertEquals("it keeps cutting out", o["note"]!!.jsonPrimitive.content)
        assertEquals(setOf("screen", "error"), o["ctx"]!!.jsonObject.keys)
    }

    @Test fun noteIsOptionalAndCapped() {
        val none = Json.parseToJsonElement(FeedbackPayload.answer(form, "other", "   ", "i", "1", 30, "en", null, null)!!).jsonObject
        assertTrue("note" !in none.keys)
        assertTrue(none["ctx"]!!.jsonObject.isEmpty())
        val long = Json.parseToJsonElement(FeedbackPayload.answer(form, "other", "x".repeat(1000), "i", "1", 30, "en", null, null)!!).jsonObject
        assertEquals(FeedbackPayload.NOTE_MAX, long["note"]!!.jsonPrimitive.content.length)
    }

    @Test fun anOptionTheFormDoesNotOfferIsNeverSent() {
        assertNull(FeedbackPayload.answer(form, "free_text_here", null, "i", "1", 30, "en", null, null))
        assertNotNull(FeedbackPayload.answer(form, "cant_load", null, "i", "1", 30, "en", null, null))
    }

    @Test fun eventPayloadCarriesNoIdAndNoText() {
        val o = Json.parseToJsonElement(FeedbackPayload.event(form, "shown")).jsonObject
        assertEquals(FeedbackPayload.EVENT_KEYS, o.keys)
        assertEquals("shown", o["event"]!!.jsonPrimitive.content)
    }
}
