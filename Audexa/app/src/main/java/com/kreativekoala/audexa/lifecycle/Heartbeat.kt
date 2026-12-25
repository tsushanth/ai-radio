package com.kreativekoala.audexa.lifecycle

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.time.Instant
import java.time.ZoneOffset

/** One POST. Returns the HTTP status; throws IOException on a network failure. A seam so the JVM tests need no network. */
fun interface HttpPoster {
    fun post(url: String, headers: Map<String, String>, body: ByteArray, connectMs: Int, readMs: Int): Int
}

/** Plain HttpURLConnection: no cookies, no interceptors, no auth header, and a fixed neutral User-Agent (the default carries the device model). */
object UrlConnectionPoster : HttpPoster {
    override fun post(url: String, headers: Map<String, String>, body: ByteArray, connectMs: Int, readMs: Int): Int {
        val conn = URL(url).openConnection() as HttpURLConnection
        return try {
            conn.requestMethod = "POST"
            conn.doOutput = true
            conn.connectTimeout = connectMs
            conn.readTimeout = readMs
            conn.setRequestProperty("User-Agent", "Audexa-Android")
            headers.forEach { (k, v) -> conn.setRequestProperty(k, v) }
            conn.outputStream.use { it.write(body) }
            conn.responseCode
        } finally {
            conn.disconnect()
        }
    }
}

/** Device facts attached to the heartbeat. Country and language come from the phone's own settings, not from a location. */
data class DeviceFacts(
    val appVersion: String,
    val versionCode: Int,
    val osSdk: Int,
    val model: String,
    val country: String?,
    val lang: String?,
    /** UTC epoch day of PackageInfo.firstInstallTime, or null. Day precision only. */
    val installedDay: Long?,
)

object HeartbeatPayload {
    const val APP = "audexa"

    /** What the user agreed to: the Profile usage-statistics switch is on and the notice that names this record was accepted. */
    const val BASIS = "stats_switch_notice"

    /** Every key the heartbeat may contain. A unit test pins this list: adding a field means changing the notice, the privacy text and the Data safety form. */
    val KEYS = setOf("app", "iid", "ver", "vc", "os", "model", "sessions", "basis", "country", "lang", "installed_day", "last_screen", "last_error")

    /** The body of POST {base}/v1/heartbeat. Short keys, fixed vocabulary, well under 400 bytes. */
    fun build(state: LifecycleState, facts: DeviceFacts): String = buildObject(state, facts).toString()

    fun buildObject(state: LifecycleState, facts: DeviceFacts): JsonObject = buildJsonObject {
        put("app", APP); put("iid", state.installId)
        put("ver", facts.appVersion.take(32)); put("vc", facts.versionCode); put("os", facts.osSdk)
        put("model", facts.model.take(48)); put("sessions", state.sessions); put("basis", BASIS)
        facts.country?.takeIf { it.length == 2 }?.let { put("country", it.uppercase()) }
        facts.lang?.takeIf { it.length in 2..3 }?.let { put("lang", it.lowercase()) }
        facts.installedDay?.let { put("installed_day", Instant.ofEpochSecond(it * 86_400L).atZone(ZoneOffset.UTC).toLocalDate().toString()) }
        state.lastScreen?.let { put("last_screen", it) }
        state.lastError?.let { put("last_error", it) }
    }
}

/** DELETED: HTTP 410, the server says this install id was deleted; the caller switches capture off on the device. */
enum class SendOutcome { SENT, RETRY_LATER, DELETED }

/**
 * POST {baseUrl}{path} with X-Report-Key. Never throws. 2xx = sent; everything else (network, 4xx, 5xx) = try again later,
 * so a rejected key or a down server never turns into a request loop.
 */
class LifecycleSender(
    baseUrl: String,
    private val appKey: String,
    private val http: HttpPoster = UrlConnectionPoster,
) {
    private val base: String? = validBase(baseUrl)

    val configured: Boolean get() = base != null && appKey.isNotBlank()

    fun sendHeartbeat(body: String): SendOutcome = send(PATH_HEARTBEAT, body)
    fun sendSignal(body: String): SendOutcome = send(PATH_SIGNAL, body)

    /** POST /v1/delete: SENT means the server confirmed the deletion (2xx); anything else is a failure. */
    fun sendDelete(body: String): SendOutcome = send(PATH_DELETE, body)

    private fun send(path: String, body: String): SendOutcome {
        val b = base ?: return SendOutcome.RETRY_LATER
        if (appKey.isBlank()) return SendOutcome.RETRY_LATER
        return try {
            val code = http.post(
                b + path, mapOf("Content-Type" to "application/json; charset=utf-8", "X-Report-Key" to appKey),
                (if (path == PATH_DELETE) body else withExtras(body)).toByteArray(Charsets.UTF_8), 8_000, 8_000,
            )
            if (code in 200..299) SendOutcome.SENT else if (code == 410) SendOutcome.DELETED else SendOutcome.RETRY_LATER
        } catch (e: IOException) {
            SendOutcome.RETRY_LATER
        } catch (e: RuntimeException) {
            SendOutcome.RETRY_LATER
        }
    }

    companion object {
        /**
         * Top-level keys added to every heartbeat and signal body: RatingKit DeviceTags (device_model, sdk_int, installer,
         * is_test_lab, app_version_code, prtest, robot_suspect, robot_reason), so robots and test phones can be left out
         * (owner 2026-12-25). Set once in Application.onCreate; runs on the sending thread; never overrides a body key.
         */
        @Volatile var extras: (() -> Map<String, Any?>)? = null

        fun withExtras(body: String): String {
            val e = try { extras?.invoke() } catch (_: Throwable) { null }
            if (e.isNullOrEmpty()) return body
            return try {
                val o = org.json.JSONObject(body)
                for ((k, v) in e) if (!o.has(k)) o.put(k, v ?: org.json.JSONObject.NULL)
                o.toString()
            } catch (_: Throwable) { body }
        }

        const val PATH_HEARTBEAT = "/v1/heartbeat"
        const val PATH_SIGNAL = "/v1/signal"
        const val PATH_DELETE = "/v1/delete"

        /** https only (http for localhost tests). Null for an empty or unusable value, which keeps the feature inert. */
        fun validBase(base: String): String? {
            val b = base.trim().trimEnd('/')
            if (b.isEmpty()) return null
            val uri = try { URI(b) } catch (e: Exception) { return null }
            val host = uri.host ?: return null
            val local = host == "localhost" || host == "127.0.0.1"
            if (uri.scheme != "https" && !(uri.scheme == "http" && local)) return null
            return b
        }
    }
}
