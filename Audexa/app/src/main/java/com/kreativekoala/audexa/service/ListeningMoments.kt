package com.kreativekoala.audexa.service

/**
 * What counts towards the Play review ask: a podcast episode played to its end, or [RADIO_MILLIS] of unbroken live
 * radio. Pure Kotlin (the clock and the recorder are passed in) so it can be unit tested. Recording never asks: the ask
 * happens later, on a screen that stays, while nothing is playing (see ui/AskForRatingWhenIdle).
 */
class ListeningMoments(
    private val record: () -> Unit,
    private val schedule: (Runnable, Long) -> Unit,
    private val cancel: (Runnable) -> Unit,
) {
    private val radioHeard = Runnable { record() }

    fun onPlayingChanged(playing: Boolean, mediaId: String?) {
        cancel(radioHeard)
        if (playing && isRadio(mediaId)) schedule(radioHeard, RADIO_MILLIS)
    }

    fun onEnded(mediaId: String?) {
        if (!isRadio(mediaId)) record()
    }

    fun stop() = cancel(radioHeard)

    companion object {
        const val RADIO_MILLIS = 10 * 60 * 1000L
        fun isRadio(mediaId: String?): Boolean = mediaId?.startsWith("audexa-radio-") == true
    }
}
