package com.kreativekoala.audexa.lifecycle

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.w3c.dom.Element
import java.io.File
import java.io.IOException
import javax.xml.parsers.DocumentBuilderFactory

class DataDeletionTest {
    private val iid = "11111111-1111-4111-8111-111111111111"
    private val base = "https://x.supabase.co/functions/v1/lifecycle"

    private class Fake(var code: Int = 200, var io: Boolean = false) : HttpPoster {
        val calls = ArrayList<Triple<String, Map<String, String>, String>>()
        override fun post(url: String, headers: Map<String, String>, body: ByteArray, connectMs: Int, readMs: Int): Int {
            calls += Triple(url, headers, String(body))
            if (io) throw IOException("offline")
            return code
        }
    }

    @Test fun deletePostsTheAppAndInstallIdToTheDeletePathWithTheKey() {
        val f = Fake(200)
        assertEquals(SendOutcome.SENT, LifecycleSender("$base/", "abcdefgh12345678", f).sendDelete(LifecycleDeletion.requestBody(iid)))
        val (url, headers, body) = f.calls.single()
        assertEquals("$base/v1/delete", url); assertEquals("abcdefgh12345678", headers["X-Report-Key"])
        val o = Json.parseToJsonElement(body).jsonObject
        assertEquals(setOf("app", "iid"), o.keys); assertEquals("audexa", o["app"]!!.jsonPrimitive.content); assertEquals(iid, o["iid"]!!.jsonPrimitive.content)
    }

    @Test fun captureSwitchesOffOnlyAfterTheServerConfirmsWithA2xx() {
        var stopped = 0
        fun run(f: Fake) = LifecycleDeletion.deleteMyData(true, iid, { LifecycleSender(base, "abcdefgh12345678", f).sendDelete(it) }) { stopped++ }
        assertEquals(DeleteOutcome.DELETED, run(Fake(200)))
        assertEquals(1, stopped)
        for (code in listOf(400, 403, 404, 410, 429, 500, 503)) assertEquals("$code", DeleteOutcome.FAILED, run(Fake(code)))
        assertEquals(DeleteOutcome.FAILED, run(Fake(io = true)))
        assertEquals("a failed delete must leave capture on so the person can retry", 1, stopped)
        assertEquals(DeleteOutcome.FAILED, LifecycleDeletion.deleteMyData(true, iid, { throw IllegalStateException("x") }) { stopped++ })
        assertEquals(1, stopped)
    }

    @Test fun deletingTwiceIsFineForTheClientTheSecondAnswerIsAlsoASuccess() {
        val f = Fake(200)
        repeat(2) { assertEquals(DeleteOutcome.DELETED, LifecycleDeletion.deleteMyData(true, iid, { LifecycleSender(base, "abcdefgh12345678", f).sendDelete(it) }) {}) }
    }

    @Test fun nothingToDeleteWhileCaptureIsOffOrThereIsNoIdAndNoRequestIsMade() {
        val f = Fake(); var stopped = 0
        val send = { b: String -> LifecycleSender(base, "abcdefgh12345678", f).sendDelete(b) }
        assertEquals(DeleteOutcome.FAILED, LifecycleDeletion.deleteMyData(false, iid, send) { stopped++ })
        assertEquals(DeleteOutcome.FAILED, LifecycleDeletion.deleteMyData(true, null, send) { stopped++ })
        assertEquals(DeleteOutcome.FAILED, LifecycleDeletion.deleteMyData(true, " ", send) { stopped++ })
        assertTrue(f.calls.isEmpty()); assertEquals(0, stopped)
        assertEquals(SendOutcome.RETRY_LATER, LifecycleSender("", "k", f).sendDelete("{}")); assertTrue(f.calls.isEmpty())
    }

    @Test fun a410MeansTheInstallWasDeletedOnAHeartbeatOrAnAnswer() {
        assertEquals(SendOutcome.DELETED, LifecycleSender(base, "abcdefgh", Fake(410)).sendHeartbeat("{}"))
        assertEquals(SendOutcome.DELETED, LifecycleSender(base, "abcdefgh", Fake(410)).sendSignal("{}"))
        assertEquals(SendOutcome.RETRY_LATER, LifecycleSender(base, "abcdefgh", Fake(403)).sendSignal("{}"))
    }

    @Test fun heartbeatOutcomesSentAndFailedKeepTheirBackOffA410StopsCaptureAndLeavesTheBackOffAlone() {
        val r = LifecycleRecorder(InMemoryLifecycleStore()) { iid }
        r.installId()
        var stopped = 0
        val day = 20_000L * 86_400_000L
        LifecycleDeletion.afterHeartbeat(SendOutcome.RETRY_LATER, r, day) { stopped++ }
        assertEquals(1, r.snapshot().failures); assertEquals(0, stopped)
        LifecycleDeletion.afterHeartbeat(SendOutcome.SENT, r, day) { stopped++ }
        assertEquals(0, r.snapshot().failures); assertEquals(0, stopped)
        LifecycleDeletion.afterHeartbeat(SendOutcome.DELETED, r, day) { stopped++ }
        assertEquals(1, stopped)
    }

    @Test fun theDeleteRequestBodyCarriesNothingButTheAppAndTheInstallId() {
        val b = LifecycleDeletion.requestBody(iid)
        assertTrue(b.length < 120); assertFalse(b.contains("model"))
    }

    private fun appFile(path: String): File =
        listOf(File(path), File("app/$path"), File("Audexa/app/$path")).firstOrNull { it.exists() } ?: error("cannot find $path")

    @Test fun theManifestKeepsTheBootPermissionOwnerDecision20261211() {
        val manifest = appFile("src/main/AndroidManifest.xml").readText()
        assertTrue(Regex("""<uses-permission\s+android:name="android\.permission\.RECEIVE_BOOT_COMPLETED"\s*/>""").containsMatchIn(manifest))
        assertFalse(Regex("""RECEIVE_BOOT_COMPLETED"\s+tools:node="remove"""").containsMatchIn(manifest))
    }

    @Test fun everyShippedLanguageHasTheDeleteStringsWithTheInstallIdPlaceholder() {
        val keys = listOf("lifecycle_delete_title", "lifecycle_delete_subtitle", "lifecycle_delete_id", "lifecycle_delete_confirm_title",
            "lifecycle_delete_confirm_body", "lifecycle_delete_confirm_ok", "lifecycle_delete_cancel", "lifecycle_delete_done", "lifecycle_delete_failed")
        val dirs = appFile("src/main/res").listFiles { f -> f.isDirectory && (f.name == "values" || f.name.startsWith("values-")) && File(f, "strings.xml").exists() }!!
            .filter { it.name == "values" || File(it, "strings.xml").readText().contains("lifecycle_delete_title") }
        assertTrue("expected the base and the shipped locales, found ${dirs.size}", dirs.size >= 29)
        for (d in dirs) {
            val root = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File(d, "strings.xml")).documentElement
            val list = root.getElementsByTagName("string")
            val m = (0 until list.length).map { list.item(it) as Element }.associate { it.getAttribute("name") to it.textContent }
            for (k in keys) assertTrue("${d.name} missing $k", !m[k].isNullOrBlank())
            assertTrue("${d.name} id placeholder", m["lifecycle_delete_id"]!!.contains("%1\$s"))
            assertTrue("${d.name} body placeholder", m["lifecycle_delete_confirm_body"]!!.contains("%1\$s"))
        }
    }
}
