package com.kreativekoala.audexa.lifecycle

/** The user's answer to the notice that names the daily record (shown once the feature is switched on). */
enum class NoticeState { UNSET, ACCEPTED, DECLINED }

/**
 * The single place that decides whether any lifecycle code may run or send. Everything must hold:
 *  - an https endpoint and an app key are compiled in (both empty in the default build),
 *  - the build flag is on (default OFF; a debug override exists for test builds only),
 *  - the Profile "usage statistics" switch is on (the app's existing analytics choice),
 *  - the user accepted the notice that names the data sent to our own server.
 */
object LifecycleGate {
    /** The switch part only: would the feature run if the user had agreed? Decides whether the notice may be shown. */
    fun featureOn(baseUrl: String, appKey: String, debugOverride: Boolean?, buildDefault: Boolean): Boolean {
        if (LifecycleSender.validBase(baseUrl) == null || appKey.isBlank()) return false
        return debugOverride ?: buildDefault
    }

    fun active(featureOn: Boolean, statsSwitchOn: Boolean, notice: NoticeState): Boolean =
        featureOn && statsSwitchOn && notice == NoticeState.ACCEPTED

    /** The notice is asked once, and only while it could matter: feature on, stats switch on, nothing answered yet. */
    fun shouldAskNotice(featureOn: Boolean, statsSwitchOn: Boolean, notice: NoticeState): Boolean =
        featureOn && statsSwitchOn && notice == NoticeState.UNSET
}
