package com.kreativekoala.audexa.data.model

/**
 * A pick of a language that has no podcasts yet ("coming soon") is demand, not a switch: the language in use stays as it is. It is
 * counted with the existing anonymous `language_change` event (the server accepts only `language` and `from` for it, so there is no
 * extra property): `language` is the language asked for, `from` the language still in use. Pure Kotlin, so it runs in unit tests.
 */
object LanguageInterest {
    const val EVENT = "language_change"

    /** The event properties, or null when [requested] has podcasts (that is a real switch, reported by the preference change). */
    fun props(requested: SupportedLanguage, inUse: String?, clean: (String?) -> String): Map<String, Any>? {
        if (requested.podcastAvailable) return null
        return mapOf("language" to clean(requested.code), "from" to clean(inUse))
    }

    fun track(requested: SupportedLanguage, inUse: String?) {
        val props = props(requested, inUse) { com.kreativekoala.audexa.analytics.AnalyticsEngine.cleanLang(it) } ?: return
        com.kreativekoala.audexa.analytics.Analytics.track(EVENT, props)
    }
}
