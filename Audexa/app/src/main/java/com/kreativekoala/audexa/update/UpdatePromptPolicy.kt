package com.kreativekoala.audexa.update

/**
 * Pure decision for the Google Play in-app update prompt (flexible). No Android classes, so it runs in plain JVM unit tests.
 * Same rules in every Kreative Koala app that offers the prompt.
 */
object UpdatePromptPolicy {
    const val PLAY_INSTALLER = "com.android.vending"

    /** A new version must have been out this many days (as Play reports it) before we ask. Unknown staleness counts as fresh enough. */
    const val MIN_STALENESS_DAYS = 2

    /** The same version code is offered at most once per this long. */
    const val REPROMPT_AFTER_MS = 7L * 24 * 60 * 60 * 1000

    /** Play update priority (0..5, set at release time) from which the app may use an IMMEDIATE update. Off by default, see [ALLOW_IMMEDIATE]. */
    const val IMMEDIATE_PRIORITY = 4

    /** Owner rule: IMMEDIATE stays off unless this is switched on in code. */
    const val ALLOW_IMMEDIATE = false

    /**
     * @param versionCode the version code Play offers (AppUpdateInfo.availableVersionCode)
     * @param lastPromptedVersion version code we last prompted for, 0 if never
     * @param lastPromptedAtMillis when we last prompted, 0 if never
     * @param stalenessDays days since the new version became available, null if Play does not say
     * @param canInterrupt false in states where a prompt would hurt (playing, generating, onboarding, paywall)
     */
    fun shouldPrompt(
        installerIsPlay: Boolean,
        updateAvailable: Boolean,
        flexibleAllowed: Boolean,
        stalenessDays: Int?,
        versionCode: Int,
        lastPromptedVersion: Int,
        lastPromptedAtMillis: Long,
        nowMillis: Long,
        canInterrupt: Boolean
    ): Boolean {
        if (!installerIsPlay) return false
        if (!updateAvailable || !flexibleAllowed) return false
        if (stalenessDays != null && stalenessDays < MIN_STALENESS_DAYS) return false
        if (alreadyPrompted(versionCode, lastPromptedVersion, lastPromptedAtMillis, nowMillis)) return false
        return canInterrupt
    }

    /** True when this version code was already offered within the last 7 days. A clock set back (negative age) does not block. */
    fun alreadyPrompted(versionCode: Int, lastPromptedVersion: Int, lastPromptedAtMillis: Long, nowMillis: Long): Boolean {
        if (lastPromptedVersion != versionCode) return false
        val age = nowMillis - lastPromptedAtMillis
        return age in 0 until REPROMPT_AFTER_MS
    }

    /** IMMEDIATE only when the code switch is on, Play marks the release high priority and allows that type. Never otherwise. */
    fun useImmediate(allowImmediate: Boolean, priority: Int, immediateAllowed: Boolean): Boolean =
        allowImmediate && priority >= IMMEDIATE_PRIORITY && immediateAllowed

    /** After an accepted update: true once the running version is at least the one the user accepted (the install finished). */
    fun updateCompleted(acceptedVersion: Int, runningVersionCode: Int): Boolean =
        acceptedVersion > 0 && runningVersionCode >= acceptedVersion
}
