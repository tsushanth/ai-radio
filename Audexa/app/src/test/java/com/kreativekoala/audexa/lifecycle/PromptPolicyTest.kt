package com.kreativekoala.audexa.lifecycle

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PromptPolicyTest {
    private val day = MS_PER_DAY
    private val t = 100 * day
    private val problem = FeedbackForms.TRIGGER_RADIO_UNREACHABLE

    @Test fun aFreshInstallMayBeAsked() {
        assertNull(PromptPolicy.check(problem, PromptHistory(), t, false))
        assertNull(PromptPolicy.check(FeedbackForms.TRIGGER_RETURN, PromptHistory(), t, false))
    }

    @Test fun onlyOnePromptPerSession() {
        assertEquals(PromptDenial.ALREADY_THIS_SESSION, PromptPolicy.check(problem, PromptHistory(), t, true))
    }

    @Test fun threeDaysBetweenAnyTwoPrompts() {
        val h = PromptPolicy.onShown(PromptHistory(), FeedbackForms.TRIGGER_PLAYBACK_ERROR, t)
        assertEquals(PromptDenial.TOO_SOON, PromptPolicy.check(problem, h, t + 3 * day - 1, false))
        assertNull(PromptPolicy.check(problem, h, t + 3 * day, false))
    }

    @Test fun dismissingSnoozesFourteenDays() {
        val h = PromptPolicy.onDismissed(PromptPolicy.onShown(PromptHistory(), problem, t), t)
        assertEquals(PromptDenial.SNOOZED, PromptPolicy.check(problem, h, t + 14 * day - 1, false))
        assertNull(PromptPolicy.check(FeedbackForms.TRIGGER_PLAYBACK_ERROR, h, t + 14 * day, false))
    }

    @Test fun dontAskAgainIsForever() {
        val h = PromptPolicy.onNever(PromptHistory())
        assertEquals(PromptDenial.NEVER_ASK, PromptPolicy.check(problem, h, t + 10_000 * day, false))
    }

    @Test fun eachTriggerHasALifetimeCap() {
        var h = PromptHistory()
        h = PromptPolicy.onShown(h, problem, t)
        h = PromptPolicy.onShown(h, problem, t + 10 * day)
        assertEquals(PromptDenial.TOO_MANY_SHOWS, PromptPolicy.check(problem, h, t + 40 * day, false))
        assertNull(PromptPolicy.check(FeedbackForms.TRIGGER_PLAYBACK_ERROR, h, t + 40 * day, false))
        val r = PromptPolicy.onShown(PromptHistory(), FeedbackForms.TRIGGER_RETURN, t)
        assertEquals(PromptDenial.TOO_MANY_SHOWS, PromptPolicy.check(FeedbackForms.TRIGGER_RETURN, r, t + 100 * day, false))
    }

    @Test fun unknownTriggersAreRefused() {
        assertEquals(PromptDenial.UNKNOWN_FORM, PromptPolicy.check("surprise", PromptHistory(), t, false))
    }

    @Test fun historyRoundTripsAndSurvivesGarbage() {
        val h = PromptPolicy.onNever(PromptPolicy.onDismissed(PromptPolicy.onShown(PromptHistory(), problem, t), t))
        assertEquals(h, PromptHistory.fromJson(h.toJson()))
        assertEquals(PromptHistory(), PromptHistory.fromJson("{oops"))
        assertEquals(PromptHistory(), PromptHistory.fromJson(null))
    }
}
