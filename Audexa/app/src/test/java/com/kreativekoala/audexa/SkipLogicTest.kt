package com.kreativekoala.audexa

import androidx.media3.common.C
import com.kreativekoala.audexa.service.SkipLogic
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SkipLogicTest {
    private val duration = 300_000L

    // The bug seen on the S22: forward from ~21 s went to 10 s (stale cache of 0), back from ~13 s went to 0.
    @Test fun forwardFromLivePositionAddsTen() {
        assertEquals(31_000L, SkipLogic.target(21_000L, duration, 10, isLive = false))
    }

    @Test fun backFromLivePositionSubtractsTen() {
        assertEquals(3_000L, SkipLogic.target(13_000L, duration, -10, isLive = false))
    }

    @Test fun backNeverGoesBelowZero() {
        assertEquals(0L, SkipLogic.target(4_000L, duration, -10, isLive = false))
        assertEquals(0L, SkipLogic.target(0L, duration, -10, isLive = false))
    }

    @Test fun forwardIsCappedAtDuration() {
        assertEquals(duration, SkipLogic.target(295_000L, duration, 10, isLive = false))
        assertEquals(duration, SkipLogic.target(duration, duration, 10, isLive = false))
    }

    @Test fun unknownDurationDoesNotCapForwardToZero() {
        assertEquals(30_000L, SkipLogic.target(20_000L, 0L, 10, isLive = false))
        assertEquals(30_000L, SkipLogic.target(20_000L, C.TIME_UNSET, 10, isLive = false))
    }

    @Test fun fifteenSecondSkipOfTheTopicScreenStillWorks() {
        assertEquals(75_000L, SkipLogic.target(60_000L, duration, 15, isLive = false))
        assertEquals(45_000L, SkipLogic.target(60_000L, duration, -15, isLive = false))
    }

    @Test fun liveRadioHasNothingToSkip() {
        assertNull(SkipLogic.target(21_000L, duration, 10, isLive = true))
        assertNull(SkipLogic.target(21_000L, duration, -10, isLive = true))
    }
}
