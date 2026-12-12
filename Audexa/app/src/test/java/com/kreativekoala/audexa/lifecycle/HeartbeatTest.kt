package com.kreativekoala.audexa.lifecycle

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class HeartbeatTest {
    private val state = LifecycleState(
        installId = "11111111-2222-4333-8444-555555555555", firstDay = 20000, sessions = 7, lastActiveDay = 20010,
        lastScreen = "live_radio", lastError = "stream_network",
    )
    private val facts = DeviceFacts("12.14.2", 59, 34, "Pixel 8", "NZ", "en", 20_000)

    @Test fun payloadKeysArePinned() {
        val o = Json.parseToJsonElement(HeartbeatPayload.build(state, facts)).jsonObject
        assertEquals(HeartbeatPayload.KEYS, o.keys)
        assertEquals("audexa", o["app"]!!.jsonPrimitive.content)
        assertEquals("NZ", o["country"]!!.jsonPrimitive.content)
        assertEquals("2024-10-04", o["installed_day"]!!.jsonPrimitive.content) // day precision only
        assertEquals("live_radio", o["last_screen"]!!.jsonPrimitive.content)
        assertEquals("stream_network", o["last_error"]!!.jsonPrimitive.content)
    }

    @Test fun payloadIsSmallAndOptionalFieldsAreDroppedWhenUnknown() {
        val body = HeartbeatPayload.build(LifecycleState(installId = state.installId, sessions = 1), DeviceFacts("1", 1, 30, "X", null, null, null))
        val o = Json.parseToJsonElement(body).jsonObject
        assertEquals(setOf("app", "iid", "ver", "vc", "os", "model", "sessions", "basis"), o.keys)
        assertTrue(HeartbeatPayload.build(state, facts).length < 400)
    }

    @Test fun badCountryAndLanguageAreDroppedNotSent() {
        val o = Json.parseToJsonElement(HeartbeatPayload.build(state, facts.copy(country = "NEW ZEALAND", lang = "english"))).jsonObject
        assertFalse("country" in o); assertFalse("lang" in o)
    }

    @Test fun senderIsInertWithoutAnHttpsBaseAndKey() {
        assertNull(LifecycleSender.validBase(""))
        assertNull(LifecycleSender.validBase("http://example.com/functions/v1/lifecycle"))
        assertNull(LifecycleSender.validBase("not a url"))
        assertEquals("http://localhost:54321/f", LifecycleSender.validBase("http://localhost:54321/f/"))
        assertEquals("https://x.supabase.co/functions/v1/lifecycle", LifecycleSender.validBase("https://x.supabase.co/functions/v1/lifecycle/"))
        var called = false
        val s = LifecycleSender("", "", { _, _, _, _, _ -> called = true; 200 })
        assertFalse(s.configured)
        assertEquals(SendOutcome.RETRY_LATER, s.sendHeartbeat("{}"))
        assertFalse("nothing may be sent without an endpoint and key", called)
        assertFalse(LifecycleSender("https://x.supabase.co/f", "", { _, _, _, _, _ -> called = true; 200 }).configured)
    }

    @Test fun senderPostsToTheRightPathWithTheKeyHeader() {
        var url = ""; var headers = emptyMap<String, String>(); var body = ""
        val s = LifecycleSender("https://x.supabase.co/functions/v1/lifecycle", "abcdefgh12345678") { u, h, b, _, _ -> url = u; headers = h; body = String(b); 200 }
        assertEquals(SendOutcome.SENT, s.sendHeartbeat("{\"a\":1}"))
        assertEquals("https://x.supabase.co/functions/v1/lifecycle/v1/heartbeat", url)
        assertEquals("abcdefgh12345678", headers["X-Report-Key"])
        assertEquals("{\"a\":1}", body)
        s.sendSignal("{}")
        assertEquals("https://x.supabase.co/functions/v1/lifecycle/v1/signal", url)
    }

    @Test fun everyFailureMeansTryLaterAndNothingThrows() {
        fun outcome(poster: HttpPoster) = LifecycleSender("https://x.supabase.co/f", "abcdefgh", poster).sendHeartbeat("{}")
        assertEquals(SendOutcome.RETRY_LATER, outcome { _, _, _, _, _ -> 403 })
        assertEquals(SendOutcome.RETRY_LATER, outcome { _, _, _, _, _ -> 429 })
        assertEquals(SendOutcome.RETRY_LATER, outcome { _, _, _, _, _ -> 503 })
        assertEquals(SendOutcome.RETRY_LATER, outcome { _, _, _, _, _ -> throw IOException("offline") })
        assertEquals(SendOutcome.RETRY_LATER, outcome { _, _, _, _, _ -> throw IllegalStateException("boom") })
        assertEquals(SendOutcome.SENT, outcome { _, _, _, _, _ -> 204 })
    }
}
