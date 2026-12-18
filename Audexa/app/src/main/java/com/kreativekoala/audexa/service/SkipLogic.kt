package com.kreativekoala.audexa.service

import androidx.media3.common.C

/**
 * Skip-back / skip-forward target position. Pure, so it runs in plain JVM unit tests.
 *
 * Why: the mini player used to add its 10 s to AudioManager's cached position, which only the TopicDetail and Ask screens
 * refresh (updatePosition). Anywhere else the cache was stale (forward from ~21 s landed on 10 s, back from ~13 s on 0), so the
 * caller now passes the player's live position.
 */
object SkipLogic {
    /**
     * @param positionMs the player's current position right now (not a cached copy)
     * @param durationMs the track length; C.TIME_UNSET or 0 or less means unknown, then forward is not capped
     * @param deltaSeconds positive to skip forward, negative to skip back
     * @return where to seek to, or null when there is nothing to seek (live stream)
     */
    fun target(positionMs: Long, durationMs: Long, deltaSeconds: Int, isLive: Boolean): Long? {
        if (isLive) return null
        val raw = positionMs + deltaSeconds * 1000L
        val capped = if (durationMs > 0 && durationMs != C.TIME_UNSET) raw.coerceAtMost(durationMs) else raw
        return capped.coerceAtLeast(0L)
    }
}
