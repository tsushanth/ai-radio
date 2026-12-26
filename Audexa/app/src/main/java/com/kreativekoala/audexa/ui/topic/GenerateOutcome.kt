package com.kreativekoala.audexa.ui.topic

import com.kreativekoala.audexa.data.model.TopicEpisode

/**
 * What a finished generate call actually gave the listener. The repository returns a *successful* response even when polling ended on
 * status "failed" or ran out of time while still "generating"; counting those as topic_generate_succeeded hid real failures (the user
 * got no audio and no message). Returns null when the episode can play, else the failure code sent with topic_generate_failed.
 */
object GenerateOutcome {
    const val FAILED = "generate_failed"
    const val TIMEOUT = "generate_timeout"

    fun failureCode(episode: TopicEpisode?): String? = when {
        episode != null && episode.status == "completed" && !episode.audioUrl.isNullOrBlank() -> null
        episode?.status == "failed" -> FAILED
        else -> TIMEOUT
    }
}
