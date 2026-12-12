package com.kreativekoala.audexa.update

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class UpdatePromptPolicyTest {
    private val day = 24L * 60 * 60 * 1000
    private val now = 1_800_000_000_000L

    /** Everything favourable; each test flips one thing. */
    private fun decide(
        installerIsPlay: Boolean = true,
        updateAvailable: Boolean = true,
        flexibleAllowed: Boolean = true,
        stalenessDays: Int? = 5,
        versionCode: Int = 60,
        lastPromptedVersion: Int = 0,
        lastPromptedAtMillis: Long = 0L,
        nowMillis: Long = now,
        canInterrupt: Boolean = true
    ) = UpdatePromptPolicy.shouldPrompt(
        installerIsPlay, updateAvailable, flexibleAllowed, stalenessDays, versionCode,
        lastPromptedVersion, lastPromptedAtMillis, nowMillis, canInterrupt
    )

    @Test fun promptsWhenEveryRuleIsMet() = assertTrue(decide())

    @Test fun neverOutsideGooglePlay() = assertFalse(decide(installerIsPlay = false))

    @Test fun nothingToOfferNoPrompt() = assertFalse(decide(updateAvailable = false))

    @Test fun flexibleNotAllowedNoPrompt() = assertFalse(decide(flexibleAllowed = false))

    @Test fun playInstallerConstantIsTheStore() = assertEquals("com.android.vending", UpdatePromptPolicy.PLAY_INSTALLER)

    @Test fun tooFreshWaitsForTwoDays() {
        assertFalse(decide(stalenessDays = 0))
        assertFalse(decide(stalenessDays = 1))
        assertTrue(decide(stalenessDays = 2))
        assertTrue(decide(stalenessDays = 30))
    }

    @Test fun unknownStalenessStillPrompts() = assertTrue(decide(stalenessDays = null))

    @Test fun sameVersionNotAgainWithinSevenDays() {
        assertFalse(decide(lastPromptedVersion = 60, lastPromptedAtMillis = now - 1 * day))
        assertFalse(decide(lastPromptedVersion = 60, lastPromptedAtMillis = now - 7 * day + 1))
        assertFalse(decide(lastPromptedVersion = 60, lastPromptedAtMillis = now)) // just now
    }

    @Test fun sameVersionAgainAfterSevenDays() {
        assertTrue(decide(lastPromptedVersion = 60, lastPromptedAtMillis = now - 7 * day))
        assertTrue(decide(lastPromptedVersion = 60, lastPromptedAtMillis = now - 30 * day))
    }

    @Test fun aNewerVersionIsOfferedRightAwayEvenIfAnOlderOneWasJustOffered() {
        assertTrue(decide(versionCode = 61, lastPromptedVersion = 60, lastPromptedAtMillis = now - 1 * day))
    }

    @Test fun clockSetBackDoesNotBlockForever() {
        assertTrue(decide(lastPromptedVersion = 60, lastPromptedAtMillis = now + 30 * day))
    }

    @Test fun busyStateNoPrompt() = assertFalse(decide(canInterrupt = false))

    @Test fun busyBeatsEveryOtherFavourableRule() {
        assertFalse(decide(canInterrupt = false, stalenessDays = null, lastPromptedVersion = 0))
    }

    @Test fun immediateIsOffByDefault() {
        assertFalse(UpdatePromptPolicy.ALLOW_IMMEDIATE)
        assertFalse(UpdatePromptPolicy.useImmediate(UpdatePromptPolicy.ALLOW_IMMEDIATE, priority = 5, immediateAllowed = true))
    }

    @Test fun immediateNeedsSwitchHighPriorityAndPlayAllowingIt() {
        assertTrue(UpdatePromptPolicy.useImmediate(true, 4, true))
        assertTrue(UpdatePromptPolicy.useImmediate(true, 5, true))
        assertFalse(UpdatePromptPolicy.useImmediate(true, 3, true))
        assertFalse(UpdatePromptPolicy.useImmediate(true, 5, false))
        assertFalse(UpdatePromptPolicy.useImmediate(false, 5, true))
    }

    @Test fun completedOnlyAfterAnAcceptedUpdateAndTheNewVersionRuns() {
        assertFalse(UpdatePromptPolicy.updateCompleted(acceptedVersion = 0, runningVersionCode = 60))
        assertFalse(UpdatePromptPolicy.updateCompleted(acceptedVersion = 60, runningVersionCode = 59))
        assertTrue(UpdatePromptPolicy.updateCompleted(acceptedVersion = 60, runningVersionCode = 60))
        assertTrue(UpdatePromptPolicy.updateCompleted(acceptedVersion = 60, runningVersionCode = 62))
    }
}

class UpdateGuardTest {
    @Before @After fun reset() = UpdateGuard.resetForTest()

    @Test fun startsHeldSoNothingPromptsBeforeTheMainScreenIsReady() = assertTrue(UpdateGuard.isBusy())

    @Test fun freeOnceTheMainScreenReleasesIt() {
        UpdateGuard.set(UpdateGuard.APP_STATE, false)
        assertFalse(UpdateGuard.isBusy())
    }

    @Test fun generatingHoldsUntilItEnds() {
        UpdateGuard.set(UpdateGuard.APP_STATE, false)
        UpdateGuard.set(UpdateGuard.BRIEF, true)
        assertTrue(UpdateGuard.isBusy())
        UpdateGuard.set(UpdateGuard.BRIEF, false)
        assertFalse(UpdateGuard.isBusy())
    }

    @Test fun reasonsAreIndependent() {
        UpdateGuard.set(UpdateGuard.APP_STATE, false)
        UpdateGuard.set(UpdateGuard.BRIEF, true)
        UpdateGuard.set(UpdateGuard.EPISODE, true)
        UpdateGuard.set(UpdateGuard.BRIEF, false)
        assertTrue(UpdateGuard.isBusy())
        UpdateGuard.set(UpdateGuard.EPISODE, false)
        assertFalse(UpdateGuard.isBusy())
    }
}
