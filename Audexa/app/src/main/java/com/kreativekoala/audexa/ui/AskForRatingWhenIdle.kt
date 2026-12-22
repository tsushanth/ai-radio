package com.kreativekoala.audexa.ui

import androidx.activity.ComponentActivity
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.repeatOnLifecycle
import com.kreativekoala.ratingkit.RatingKit
import kotlinx.coroutines.delay

const val RATING_ASK_DELAY_MS = 1_500L

/**
 * While [idle] (a content screen, nothing playing, buffering or starting, nothing covering it) waits about 1.5 s and then asks for
 * a Play review if a finished listen is waiting and the policy agrees. Does nothing otherwise, so it is never a launch
 * prompt and never interrupts audio. The same idle moment then offers "Enjoying Audexa?" ([com.kreativekoala.audexa.EnjoyPrompt]),
 * recorded as [enjoyPlacement]; with a null placement (the radio player) only the review ask runs.
 */
@Composable
fun AskForRatingWhenIdle(idle: Boolean, enjoyPlacement: String?) {
    val activity = LocalContext.current as? ComponentActivity ?: return
    if (!idle) return
    LaunchedEffect(activity) {
        activity.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            delay(RATING_ASK_DELAY_MS)
            RatingKit.askIfPending(activity)
            if (enjoyPlacement != null) {
                // "Enjoying Audexa?" on the same idle screen, after the review ask; stays away if the review flow was requested.
                com.kreativekoala.audexa.EnjoyPrompt.maybeShow(activity, enjoyPlacement)
                // Same idle content-screen rule as the rating ask; at most one card per process, never with a rating ask.
                com.kreativekoala.whatsnew.WhatsNew.maybeShow(activity)
            }
        }
    }
}
