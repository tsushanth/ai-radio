package com.kreativekoala.audexa.update

import java.util.concurrent.ConcurrentHashMap

/**
 * Screens and jobs that must not be interrupted by the update prompt (generating a brief or an episode, onboarding, paywall).
 * Each owner sets its own reason on and off; the prompt waits while any reason is on. Process-wide, thread-safe, no Android classes.
 */
object UpdateGuard {
    /** Held from process start until the main screen says it is past splash, sign-in, onboarding and the paywall (and not a first launch). */
    const val APP_STATE = "app_state"
    const val BRIEF = "brief_generating"
    const val EPISODE = "episode_generating"

    private val holds: MutableSet<String> = ConcurrentHashMap.newKeySet<String>().apply { add(APP_STATE) }

    fun set(reason: String, on: Boolean) {
        if (on) holds.add(reason) else holds.remove(reason)
    }

    fun isBusy(): Boolean = holds.isNotEmpty()

    fun resetForTest() {
        holds.clear()
        holds.add(APP_STATE)
    }
}
