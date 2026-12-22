package com.kreativekoala.audexa

import com.kreativekoala.audexa.ui.navigation.Screen
import com.kreativekoala.ratingkit.RatingPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class RatingAskTest {
    private val now = 1_800_000_000_000L

    @Test fun oneFinishedListenOnTheFirstDayIsEnough() {
        val state = RatingPolicy.State(firstOpenAt = now - 60_000L, moments = 1)
        assertEquals(RatingPolicy.Decision.Ask, RatingPolicy.decide(state, now, RatingAsk.POLICY, RatingPolicy.Trigger.MOMENT))
        val none = state.copy(moments = 0)
        assertTrue(RatingPolicy.decide(none, now, RatingAsk.POLICY, RatingPolicy.Trigger.MOMENT) is RatingPolicy.Decision.Wait)
    }

    @Test fun gapsAndCapStayAtTheLibraryDefaults() {
        val d = RatingPolicy.Config()
        assertEquals(d.maxAttempts, RatingAsk.POLICY.maxAttempts)
        assertEquals(d.gapsDays, RatingAsk.POLICY.gapsDays)
        assertEquals(d.errorQuietHours, RatingAsk.POLICY.errorQuietHours)
    }

    @Test fun asksOnHomeTopicAndTheRadioPlayerOnly() {
        assertTrue(RatingAsk.asksOn(Screen.Home.route))
        assertTrue(RatingAsk.asksOn(Screen.TopicDetail.route))
        assertTrue(RatingAsk.asksOn(Screen.LiveRadio.route))
        for (r in listOf(null, Screen.Auth.route, Screen.Onboarding.route, Screen.Subscription.route, Screen.Profile.route)) {
            assertFalse(r.toString(), RatingAsk.asksOn(r))
        }
    }

    /** The radio player gets the review ask alone: "Enjoying Audexa?" stays on Home / topic pages. */
    @Test fun enjoyNeverOnTheRadioPlayer() {
        assertNull(RatingAsk.enjoyPlacementFor(Screen.LiveRadio.route))
        assertEquals(EnjoyPrompt.PLACEMENT_HOME, RatingAsk.enjoyPlacementFor(Screen.Home.route))
        assertEquals(EnjoyPrompt.PLACEMENT_TOPIC, RatingAsk.enjoyPlacementFor(Screen.TopicDetail.route))
    }

    @Test fun appInitUsesThePolicyAndTheIdleScreenUsesTheRouteRule() {
        val src = File("src/main/java/com/kreativekoala/audexa")
        assertTrue(File(src, "AudexaApplication.kt").readText().contains("config = RatingAsk.POLICY"))
        val main = File(src, "MainActivity.kt").readText()
        assertTrue(main.contains("RatingAsk.asksOn(ratingRoute)"))
        assertTrue(main.contains("RatingAsk.enjoyPlacementFor(ratingRoute)"))
    }
}
