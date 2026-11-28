package com.kreativekoala.audexa

import com.kreativekoala.audexa.analytics.AnalyticsStore
import com.kreativekoala.audexa.analytics.GenerateTracker
import com.kreativekoala.audexa.data.repository.GenerateFailure
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GenerateTrackerTest {
    private class MapStore : AnalyticsStore {
        val map = HashMap<String, String>()
        override fun get(key: String) = map[key]
        override fun put(key: String, value: String) { map[key] = value }
        override fun remove(key: String) { map.remove(key) }
    }

    private var elapsed = 5_000L
    private var wall = 1_700_000_000_000L
    private val store = MapStore()
    private val events = ArrayList<Pair<String, Map<String, Any>>>()
    private val tracker = GenerateTracker(store, { n, p -> events += n to p }, { elapsed }, { wall })

    private fun names() = events.map { it.first }

    @Test fun requestedIsFollowedByExactlyOneOutcome() {
        val run = tracker.begin("ai-ml", "pt")!!
        elapsed += 66_049
        run.succeeded()
        run.succeeded()
        run.failed(GenerateFailure("timeout", "request"))
        run.abandoned()
        assertEquals(listOf("topic_generate_requested", "topic_generate_succeeded"), names())
        assertEquals(mapOf("topic_id" to "ai-ml", "language" to "pt", "elapsed_ms" to 66_000), events[1].second)
        assertNull(store.get(GenerateTracker.KEY_PENDING))
    }

    @Test fun aFailureCarriesCauseStageStatusAndElapsedTimeAndFeedsTheErrorCounter() {
        val run = tracker.begin("anime-manga", "ja")!!
        elapsed += 380
        run.failed(GenerateFailure("topic_not_offered", "request", 400))
        assertEquals(listOf("topic_generate_requested", "topic_generate_failed", "error_shown"), names())
        assertEquals(
            mapOf(
                "topic_id" to "anime-manga", "language" to "ja", "elapsed_ms" to 400, "code" to "generate_failed",
                "cause" to "topic_not_offered", "stage" to "request", "http_status" to 400
            ),
            events[1].second
        )
        assertEquals(
            mapOf("code" to "topic_not_offered", "source" to "generate", "stage" to "request", "http_status" to 400, "elapsed_ms" to 400),
            events[2].second
        )
    }

    @Test fun leavingWhileTheServerIsMakingItIsAbandonedInTheQueueStage() {
        val run = tracker.begin("daily-news", "pt")!!
        elapsed += 30_000
        run.queued()
        elapsed += 2_000
        run.abandoned("left_screen")
        assertEquals("topic_generate_abandoned", events.last().first)
        assertEquals(mapOf("topic_id" to "daily-news", "language" to "pt", "elapsed_ms" to 32_000, "stage" to "queue", "cause" to "left_screen"), events.last().second)
    }

    @Test fun leavingBeforeTheServerAnsweredIsTheRequestStage() {
        tracker.begin("daily-news", "pt")!!.abandoned()
        assertEquals("request", events.last().second["stage"])
    }

    @Test fun aKilledProcessIsReportedOnceAtTheNextStart() {
        tracker.begin("space-nasa", "hi")
        wall += 83_000
        // the process died; a new one starts with the same store
        val next = GenerateTracker(store, { n, p -> events += n to p }, { 0L }, { wall })
        next.recoverOrphan()
        next.recoverOrphan()
        assertEquals(listOf("topic_generate_requested", "topic_generate_abandoned"), names())
        assertEquals(
            mapOf("topic_id" to "space-nasa", "language" to "hi", "stage" to "client", "cause" to "process_ended", "elapsed_ms" to 83_000),
            events.last().second
        )
    }

    @Test fun aGenerationThatEndedLeavesNothingToRecover() {
        tracker.begin("gaming", "fr")!!.succeeded()
        events.clear()
        tracker.recoverOrphan()
        assertTrue(events.isEmpty())
    }

    @Test fun anIdThatIsNotACatalogueIdCountsNothing() {
        assertNull(tracker.begin("has space/and text", "en"))
        assertTrue(events.isEmpty())
    }

    @Test fun optingOutForgetsThePendingGeneration() {
        tracker.begin("gaming", "fr")
        tracker.clearPending()
        tracker.recoverOrphan()
        assertEquals(listOf("topic_generate_requested"), names())
    }
}
