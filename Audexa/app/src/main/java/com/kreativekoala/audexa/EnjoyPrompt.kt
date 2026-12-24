package com.kreativekoala.audexa

import android.app.Activity
import com.kreativekoala.enjoy.Enjoy

/**
 * App glue for "Enjoying Audexa?" (RatingKit-Android `:enjoy`). The module owns eligibility: after any finished listen in
 * this app session (an episode to its end or 10 minutes of radio, AudioManager's ListeningMoments), from the first one, at
 * most once per session; Yes waits 14 days, No 3 days, a dismissal only until the next session. It keeps apart from the
 * Play review ask and the WhatsNew card (never in the same session).
 *
 * Called only from [com.kreativekoala.audexa.ui.AskForRatingWhenIdle] (Home or a topic page, nothing playing, buffering
 * or starting, no paywall or splash), always after `RatingKit.askIfPending`. The answer never decides whether Play's
 * review card shows. Answers go to https://kreativekoala.llc/api/feedback (HttpSink) with package, version, locale,
 * answer, placement and the optional text.
 */
object EnjoyPrompt {
    private val ANALYTICS_KEYS = setOf("placement", "has_text", "via", "step", "how")

    const val PLACEMENT_HOME = "home"
    const val PLACEMENT_TOPIC = "topic_detail"

    /** Placement id for the idle screen's route (Home or a topic page). */
    fun placementFor(route: String?): String =
        if (route == com.kreativekoala.audexa.ui.navigation.Screen.TopicDetail.route) PLACEMENT_TOPIC else PLACEMENT_HOME

    fun maybeShow(activity: Activity, placement: String) {
        Enjoy.maybeShow(activity, placement)
    }

    /**
     * The module sends string params; `has_text` goes to analytics as a boolean. Never carries the typed text. Only the keys the
     * analytics server accepts for enjoy_* pass (it rejects an event with any other key): the No step's `reasons` go with the
     * answer to kreativekoala.llc/api/feedback, not to analytics.
     */
    fun analyticsParams(params: Map<String, String>): Map<String, Any> =
        params.filterKeys { it in ANALYTICS_KEYS }.mapValues { (k, v) -> if (k == "has_text") v.toBoolean() else v }
}
