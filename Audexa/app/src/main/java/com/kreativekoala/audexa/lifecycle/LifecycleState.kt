package com.kreativekoala.audexa.lifecycle

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.io.File
import java.util.UUID

/**
 * What the phone remembers about this install for the daily heartbeat. No personal data: a random id, counters, and two short
 * ids from fixed vocabularies (last screen, last error). Never text the user typed, searched for or listened to.
 */
data class LifecycleState(
    val installId: String = "",
    /** UTC epoch day of the first launch this feature saw. */
    val firstDay: Long = 0,
    val sessions: Int = 0,
    /** UTC epoch day the user was last active (opened the app or started playback), -1 if never. Drives the "welcome back" prompt. */
    val lastActiveDay: Long = -1,
    val lastScreen: String? = null,
    val lastError: String? = null,
    val lastHeartbeatDay: Long = -1,
    val retryNotBeforeMs: Long = 0,
    val failures: Int = 0,
) {
    fun toJson(): String = buildJsonObject {
        put("iid", installId); put("first", firstDay); put("sessions", sessions); put("active", lastActiveDay)
        put("screen", lastScreen?.let { JsonPrimitive(it) } ?: JsonNull)
        put("error", lastError?.let { JsonPrimitive(it) } ?: JsonNull)
        put("hb", lastHeartbeatDay); put("retry", retryNotBeforeMs); put("fail", failures)
    }.toString()

    companion object {
        fun fromJson(s: String): LifecycleState? = try {
            val o: JsonObject = Json.parseToJsonElement(s).jsonObject
            fun long(k: String, d: Long) = o[k]?.jsonPrimitive?.longOrNull ?: d
            fun text(k: String) = o[k]?.jsonPrimitive?.takeIf { it !is JsonNull }?.contentOrNull
            LifecycleState(
                installId = text("iid").orEmpty(), firstDay = long("first", 0), sessions = o["sessions"]?.jsonPrimitive?.intOrNull ?: 0,
                lastActiveDay = long("active", -1), lastScreen = text("screen"), lastError = text("error"),
                lastHeartbeatDay = long("hb", -1), retryNotBeforeMs = long("retry", 0), failures = o["fail"]?.jsonPrimitive?.intOrNull ?: 0,
            )
        } catch (e: Exception) {
            null
        }
    }
}

/** Where the state lives. Production: a file in noBackupFilesDir, so a restore to a new phone makes a NEW install id. */
interface LifecycleStore {
    fun load(): LifecycleState
    fun save(state: LifecycleState)
    fun clear()
}

class InMemoryLifecycleStore(var state: LifecycleState = LifecycleState()) : LifecycleStore {
    override fun load() = state
    override fun save(state: LifecycleState) { this.state = state }
    override fun clear() { state = LifecycleState() }
}

/** One small JSON file, written to a temp file and renamed so a crash cannot leave half a file. Never throws. */
class FileLifecycleStore(private val file: File) : LifecycleStore {
    override fun load(): LifecycleState = try {
        if (file.exists()) LifecycleState.fromJson(file.readText()) ?: LifecycleState() else LifecycleState()
    } catch (e: Exception) {
        LifecycleState()
    }

    override fun save(state: LifecycleState) {
        try {
            val tmp = File(file.parentFile, file.name + ".tmp")
            tmp.writeText(state.toJson())
            if (!tmp.renameTo(file)) { file.writeText(state.toJson()); tmp.delete() }
        } catch (_: Exception) {
        }
    }

    override fun clear() {
        try { file.delete() } catch (_: Exception) {}
    }
}

/**
 * The only values that may leave the phone as "last screen" and "last error". Fixed lists: a route or error that is not in
 * them is dropped, so free text, ids and urls can never slip in (the server applies the same character rules again).
 */
object LifecycleIds {
    private val RE = Regex("^[a-z0-9_.-]{1,32}$")

    /** Screens of the navigation graph (ui/navigation/NavGraph.kt Screen.route, argument part removed). */
    val SCREENS: Set<String> = setOf(
        "auth", "home", "profile", "ask", "radio_languages", "topic", "onboarding", "linked_accounts", "hidden_topics",
        "language_settings", "theme_settings", "voice_settings", "kokoro_test", "notification_settings", "subscription", "live_radio",
    )

    /** Last-error codes. One per kind of failure the user sees; never a message. */
    object Errors {
        const val STREAM_NETWORK = "stream_network"
        const val STREAM_OTHER = "stream_other"
        const val EPISODE_NETWORK = "episode_network"
        const val EPISODE_OTHER = "episode_other"
        const val EPISODE_LOAD = "episode_load"
        val ALL: Set<String> = setOf(STREAM_NETWORK, STREAM_OTHER, EPISODE_NETWORK, EPISODE_OTHER, EPISODE_LOAD)

        private val NETWORK_CODES = setOf(
            "ERROR_CODE_IO_UNSPECIFIED", "ERROR_CODE_IO_NETWORK_CONNECTION_FAILED", "ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT",
        )

        /** [source] is PlaybackPolicy's "stream" (live radio) or "episode"; [codeName] the Media3 error code name. */
        fun playback(source: String, codeName: String): String {
            val net = codeName in NETWORK_CODES
            return if (source == "stream") (if (net) STREAM_NETWORK else STREAM_OTHER) else (if (net) EPISODE_NETWORK else EPISODE_OTHER)
        }
    }

    fun clean(raw: String?): String? = raw?.trim()?.lowercase()?.takeIf { RE.matches(it) }

    /** "topic/{topicJson}" -> "topic"; null when the screen is not in [SCREENS]. Route arguments never leave the phone. */
    fun screenOf(route: String?): String? = clean(route?.substringBefore('/')?.substringBefore('?'))?.takeIf { it in SCREENS }

    fun errorOf(code: String?): String? = clean(code)?.takeIf { it in Errors.ALL }
}

const val MS_PER_DAY = 86_400_000L
fun epochDay(ms: Long): Long = Math.floorDiv(ms, MS_PER_DAY)

/**
 * The pure logic: counting sessions, remembering the last screen and error, deciding when a heartbeat is due and how to back off.
 * Android-free, so it is unit tested on the JVM with a fake clock.
 */
class LifecycleRecorder(
    private val store: LifecycleStore,
    private val newId: () -> String = { UUID.randomUUID().toString() },
) {
    private val lock = Any()
    private var state: LifecycleState = store.load()

    fun snapshot(): LifecycleState = synchronized(lock) { state }

    fun installId(): String = synchronized(lock) {
        if (state.installId.isEmpty()) update { it.copy(installId = newId()) }
        state.installId
    }

    /** Once per cold start of the app. Returns the days since the user was last active (null on the first ever). */
    fun onSessionStart(nowMs: Long): Long? = synchronized(lock) {
        val today = epochDay(nowMs)
        val prev = state.lastActiveDay
        update {
            it.copy(
                installId = it.installId.ifEmpty { newId() },
                firstDay = if (it.firstDay == 0L) today else it.firstDay,
                sessions = it.sessions + 1,
                lastActiveDay = today,
            )
        }
        if (prev < 0) null else today - prev
    }

    /** Audio started: the user is using the app even if the screen never opened (headset button, notification). One write per day. */
    fun onActive(nowMs: Long) = synchronized(lock) {
        val today = epochDay(nowMs)
        if (today > state.lastActiveDay) update { it.copy(lastActiveDay = today) }
    }

    fun onScreen(route: String?) = synchronized(lock) {
        val id = LifecycleIds.screenOf(route) ?: return
        if (id != state.lastScreen) update { it.copy(lastScreen = id) }
    }

    fun onError(code: String?) = synchronized(lock) {
        val id = LifecycleIds.errorOf(code) ?: return
        if (id != state.lastError) update { it.copy(lastError = id) }
    }

    /** One heartbeat per UTC day, and not before a back-off from earlier failures has passed. */
    fun heartbeatDue(nowMs: Long): Boolean = synchronized(lock) {
        state.installId.isNotEmpty() && epochDay(nowMs) > state.lastHeartbeatDay && nowMs >= state.retryNotBeforeMs
    }

    fun markHeartbeatSent(nowMs: Long) = synchronized(lock) {
        update { it.copy(lastHeartbeatDay = epochDay(nowMs), failures = 0, retryNotBeforeMs = 0) }
    }

    /** Back-off 6 h, 12 h, 24 h, then 24 h: a dead endpoint costs the phone one short request a day at worst. */
    fun markHeartbeatFailed(nowMs: Long) = synchronized(lock) {
        val n = state.failures + 1
        val wait = minOf(6L shl (n - 1).coerceAtMost(2), 24L) * 3_600_000L
        update { it.copy(failures = n, retryNotBeforeMs = nowMs + wait) }
    }

    /** Declined or withdrawn consent: forget everything on the phone, including the install id. */
    fun wipe() = synchronized(lock) {
        store.clear()
        state = LifecycleState()
    }

    private inline fun update(f: (LifecycleState) -> LifecycleState) {
        state = f(state)
        store.save(state)
    }
}
