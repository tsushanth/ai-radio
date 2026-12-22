package com.kreativekoala.audexa

import com.kreativekoala.audexa.ui.navigation.Screen
import com.kreativekoala.ratingkit.RatingPolicy

/**
 * Where and how often Audexa asks for a Play review (RatingKit). Pure so it can be unit tested.
 *
 * One finished listen (an episode to its end or 10 minutes of radio) is enough, on the first day: the 2-moment / 2-day
 * default meant almost nobody was ever asked (12-22 audit). Gaps between asks stay at RatingKit's 60 / 120 days, and
 * "Enjoying Audexa?" needs 3 listens on 3 days or 5 in total, so the review ask always comes first.
 */
object RatingAsk {
    val POLICY = RatingPolicy.Config(minMoments = 1, minDaysSinceFirstOpen = 0)

    /**
     * Screens where the review ask may run once nothing is playing: Home and a topic page, and the live radio player,
     * so that stopping the radio there (where most radio listening ends) is also a moment to ask.
     */
    fun asksOn(route: String?): Boolean =
        route == Screen.Home.route || route == Screen.TopicDetail.route || route == Screen.LiveRadio.route

    /** "Enjoying Audexa?" and WhatsNew are offered only on Home and topic pages; the radio player gets the review ask alone. */
    fun enjoyPlacementFor(route: String?): String? =
        if (route == Screen.Home.route || route == Screen.TopicDetail.route) EnjoyPrompt.placementFor(route) else null
}
