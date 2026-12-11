package com.kreativekoala.audexa.lifecycle

/**
 * Where the notice stands.
 *  - UNSET: not shown yet.
 *  - SHOWN: the informational notice has been put on screen (outside the EEA, UK and Switzerland this is enough to start).
 *  - DISMISSED: the person closed the informational notice.
 *  - ACCEPTED / DECLINED: the person tapped Allow / Not now on the consent notice (EEA, UK, Switzerland or unknown country).
 */
enum class NoticeState { UNSET, SHOWN, DISMISSED, ACCEPTED, DECLINED }

enum class NoticeKind { NONE, INFO, CONSENT }

/**
 * Countries where the heartbeat stays OFF until the person taps Allow: the EU, the other EEA states (IS, LI, NO), the UK and
 * its Crown Dependencies and Gibraltar, Switzerland, and the EU's overseas regions (they carry their own country codes).
 * Fail closed: when no country signal exists at all the device is treated as restricted.
 */
object RegionPolicy {
    val RESTRICTED: Set<String> = setOf(
        // EU
        "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL",
        "PL", "PT", "RO", "SK", "SI", "ES", "SE",
        // other EEA, UK (+ Crown Dependencies, Gibraltar), Switzerland
        "IS", "LI", "NO", "GB", "IM", "JE", "GG", "GI", "CH",
        // EU overseas regions and Aland
        "GF", "GP", "MQ", "RE", "YT", "MF", "BL", "PM", "AX",
    )

    /** [signals]: SIM country, network country and the phone's locale region, in any order; blanks are ignored. Any restricted one wins. */
    fun restricted(vararg signals: String?): Boolean {
        val known = signals.mapNotNull { it?.trim()?.uppercase()?.takeIf { s -> s.length == 2 } }
        return known.isEmpty() || known.any { it in RESTRICTED }
    }
}

/**
 * The single place that decides whether any lifecycle code may run or send. Everything must hold:
 *  - an https endpoint and an app key are compiled in (both empty in the default build),
 *  - the build flag is on (default OFF; a debug override exists for test builds only),
 *  - the Profile "usage statistics" switch is on (default on),
 *  - the person has not declined, and
 *  - consent: outside the restricted countries the informational notice must have been shown (no tap needed);
 *    inside them (or when the country is unknown) the person must have tapped Allow.
 */
object LifecycleGate {
    /** The switch part only: would the feature run if the person had agreed? Decides whether a notice may be shown. */
    fun featureOn(baseUrl: String, appKey: String, debugOverride: Boolean?, buildDefault: Boolean): Boolean {
        if (LifecycleSender.validBase(baseUrl) == null || appKey.isBlank()) return false
        return debugOverride ?: buildDefault
    }

    fun active(featureOn: Boolean, statsSwitchOn: Boolean, notice: NoticeState, restricted: Boolean): Boolean {
        if (!featureOn || !statsSwitchOn) return false
        return when (notice) {
            NoticeState.ACCEPTED -> true
            NoticeState.DECLINED -> false
            NoticeState.UNSET -> false
            NoticeState.SHOWN, NoticeState.DISMISSED -> !restricted
        }
    }

    /** Which notice, if any, is due. Asked only while it could matter. Never after a decline or an accept. */
    fun noticeToShow(featureOn: Boolean, statsSwitchOn: Boolean, notice: NoticeState, restricted: Boolean): NoticeKind {
        if (!featureOn || !statsSwitchOn) return NoticeKind.NONE
        return when (notice) {
            NoticeState.ACCEPTED, NoticeState.DECLINED -> NoticeKind.NONE
            NoticeState.UNSET, NoticeState.SHOWN -> if (restricted) NoticeKind.CONSENT else NoticeKind.INFO
            NoticeState.DISMISSED -> if (restricted) NoticeKind.CONSENT else NoticeKind.NONE
        }
    }
}
