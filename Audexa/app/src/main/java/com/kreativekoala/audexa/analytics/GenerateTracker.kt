package com.kreativekoala.audexa.analytics

import com.kreativekoala.audexa.data.repository.GenerateFailure

/**
 * Every "Generate" tap ends in exactly one event, so requested = succeeded + failed + abandoned:
 *   topic_generate_succeeded  the episode is ready (elapsed_ms = how long it took)
 *   topic_generate_failed     the server refused or could not make it, or the wait ended badly (cause, stage, http_status, elapsed_ms)
 *   topic_generate_abandoned  the person left the screen while it was being made, or the app process ended before an answer
 *
 * The one pending generation is kept in the store, so a process that is killed while waiting is reported as abandoned (stage client,
 * cause process_ended) the next time the app starts. Only the latest generation is kept: two at once is rare. No Android classes, so it
 * runs in plain JVM unit tests. Only the topic id (a catalogue id), the language and codes are sent: never text.
 */
class GenerateTracker(
    private val store: AnalyticsStore,
    private val track: (String, Map<String, Any>) -> Unit,
    /** Milliseconds, monotonic is fine for a running generation. */
    private val elapsedNow: () -> Long,
    /** Wall clock, only to measure how long a killed process had been waiting. */
    private val wallNow: () -> Long
) {
    inner class Run internal constructor(private val topicId: String, private val language: String, private val since: Long) {
        private var done = false
        private var stage = STAGE_REQUEST

        /** The server accepted the request and is making the episode: the wait is now in the queue stage. */
        @Synchronized fun queued() { if (!done) stage = STAGE_QUEUE }

        fun succeeded() = finish("topic_generate_succeeded") { }

        fun failed(f: GenerateFailure) = finish("topic_generate_failed") { p ->
            p["code"] = f.legacyCode
            p["cause"] = AnalyticsEngine.cleanCode(f.cause)
            p["stage"] = f.stage
            f.httpStatus?.let { p["http_status"] = it }
        }

        fun abandoned(cause: String = "left_screen") = finish("topic_generate_abandoned") { p ->
            p["stage"] = synchronized(this) { stage }
            p["cause"] = AnalyticsEngine.cleanCode(cause)
        }

        private fun finish(event: String, fill: (HashMap<String, Any>) -> Unit) {
            synchronized(this) {
                if (done) return
                done = true
            }
            clearIfMine(topicId, language)
            val props = HashMap<String, Any>()
            props["topic_id"] = topicId
            props["language"] = language
            props["elapsed_ms"] = tenths(elapsedNow() - since)
            fill(props)
            track(event, props)
            if (event == "topic_generate_failed") {
                // The same stable cause in the error counter (source generate), so every shown error has a reason.
                val e = HashMap<String, Any>()
                e["code"] = props["cause"] as String
                e["source"] = "generate"
                e["stage"] = props["stage"] as String
                props["http_status"]?.let { e["http_status"] = it }
                e["elapsed_ms"] = props["elapsed_ms"] as Int
                track("error_shown", e)
            }
        }
    }

    /** Tap on Generate. Returns null when the topic id is not a catalogue id (then nothing is counted at all, as before). */
    fun begin(topicId: String, language: String): Run? {
        val id = AnalyticsEngine.cleanTopicId(topicId) ?: return null
        val lang = AnalyticsEngine.cleanLang(language)
        store.put(KEY_PENDING, "$id|$lang|${wallNow()}")
        track("topic_generate_requested", mapOf("topic_id" to id, "language" to lang))
        return Run(id, lang, elapsedNow())
    }

    /** At app start: a generation that was still waiting when the previous process ended is reported as abandoned. */
    fun recoverOrphan() {
        val raw = store.get(KEY_PENDING) ?: return
        store.remove(KEY_PENDING)
        val parts = raw.split('|')
        if (parts.size != 3) return
        val id = AnalyticsEngine.cleanTopicId(parts[0]) ?: return
        val since = parts[2].toLongOrNull() ?: return
        val props = HashMap<String, Any>()
        props["topic_id"] = id
        props["language"] = AnalyticsEngine.cleanLang(parts[1])
        props["stage"] = STAGE_CLIENT
        props["cause"] = "process_ended"
        props["elapsed_ms"] = tenths(wallNow() - since)
        track("topic_generate_abandoned", props)
    }

    /** Opt-out: forget the pending generation too. */
    fun clearPending() = store.remove(KEY_PENDING)

    private fun clearIfMine(topicId: String, language: String) {
        val raw = store.get(KEY_PENDING) ?: return
        if (raw.startsWith("$topicId|$language|")) store.remove(KEY_PENDING)
    }

    private fun tenths(ms: Long): Int = ((ms.coerceIn(0L, MAX_MS) + 50) / 100 * 100).toInt()

    companion object {
        const val KEY_PENDING = "pending_generate"
        const val STAGE_REQUEST = "request"
        const val STAGE_QUEUE = "queue"
        const val STAGE_CLIENT = "client"
        /** The server accepts at most 2 hours. */
        const val MAX_MS = 7_200_000L
    }
}
