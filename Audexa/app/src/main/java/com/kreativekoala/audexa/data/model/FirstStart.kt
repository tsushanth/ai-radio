package com.kreativekoala.audexa.data.model

/**
 * What a new listener gets before choosing anything. "Start" skips the onboarding pages, which were the only place the phone's
 * language was read, so since 12.8.0 every guest got English podcasts and the English live radio, whatever the phone's language.
 *
 * Only the languages whose episodes are made every day count here. For any other language (French, Italian, the Beta ones) most
 * episodes do not exist until somebody asks, so those phones keep starting in English, as before.
 *
 * Pure Kotlin (no Android classes) so it runs in JVM unit tests.
 */
object FirstStart {
    /** Same list as BATCH_EXTRA_LANGUAGES on the server: about 30 new episodes a day in each. */
    val DAILY_LANGUAGES = setOf("es", "pt", "de")

    /** The podcast language to save at the first start, or null to leave things as they are (something is saved, or no daily episodes). */
    fun languageToSave(saved: String?, phoneTag: String?): String? {
        if (saved != null) return null
        return ContentLanguage.normalize(phoneTag).takeIf { it in DAILY_LANGUAGES }
    }

    /** True when the first audio should be the language's own station instead of the English live radio. */
    fun startsWithOwnStation(language: String?): Boolean = ContentLanguage.normalize(language) in DAILY_LANGUAGES
}
