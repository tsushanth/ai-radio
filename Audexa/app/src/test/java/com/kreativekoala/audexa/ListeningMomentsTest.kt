package com.kreativekoala.audexa

import com.kreativekoala.audexa.analytics.ratingPromptProps
import com.kreativekoala.audexa.service.ListeningMoments
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ListeningMomentsTest {
    private var recorded = 0
    private var scheduled: Pair<Runnable, Long>? = null
    private val moments = ListeningMoments(
        record = { recorded++ },
        schedule = { task, millis -> scheduled = task to millis },
        cancel = { task -> if (scheduled?.first === task) scheduled = null },
    )

    @Test fun aFinishedEpisodeIsRecordedWithNoScreenInvolved() {
        moments.onEnded("episode-1")
        assertEquals(1, recorded)
    }

    @Test fun theEndOfARadioStreamIsNotAMoment() {
        moments.onEnded("audexa-radio-en")
        assertEquals(0, recorded)
    }

    @Test fun tenUnbrokenMinutesOfRadioCount() {
        moments.onPlayingChanged(true, "audexa-radio-en")
        assertEquals(10 * 60 * 1000L, scheduled?.second)
        scheduled!!.first.run()
        assertEquals(1, recorded)
    }

    @Test fun pausingBreaksTheRadioStretch() {
        moments.onPlayingChanged(true, "audexa-radio-en")
        moments.onPlayingChanged(false, "audexa-radio-en")
        assertNull(scheduled)
    }

    @Test fun anEpisodeStartsNoRadioTimer() {
        moments.onPlayingChanged(true, "episode-1")
        assertNull(scheduled)
    }

    @Test fun stoppingCancels() {
        moments.onPlayingChanged(true, "audexa-radio-en")
        moments.stop()
        assertNull(scheduled)
    }

    @Test fun analyticsCarriesOnlyStepReasonAttemptAndShown() {
        assertEquals(mapOf<String, Any>("step" to "moment"), ratingPromptProps("rating_moment", mapOf("source" to "action", "moments" to "3")))
        assertEquals(
            mapOf<String, Any>("step" to "blocked", "reason" to "too_early"),
            ratingPromptProps("rating_blocked", mapOf("source" to "action", "reason" to "too_early")),
        )
        assertEquals(mapOf<String, Any>("step" to "ask", "attempt" to 1), ratingPromptProps("rating_ask", mapOf("attempt" to "1")))
        assertEquals(
            mapOf<String, Any>("step" to "flow", "likely_shown" to "true"),
            ratingPromptProps("rating_flow", mapOf("elapsed_ms" to "2100", "likely_shown" to "true")),
        )
    }
}
