package com.kreativekoala.audexa.data.model

enum class SupportedLanguage(
    val code: String,
    val displayName: String,
    val nativeName: String,
    val flagEmoji: String
) {
    ENGLISH("en", "English", "English", "🇺🇸"),
    SPANISH("es", "Spanish", "Español", "🇪🇸"),
    FRENCH("fr", "French", "Français", "🇫🇷"),
    GERMAN("de", "German", "Deutsch", "🇩🇪"),
    PORTUGUESE("pt", "Portuguese", "Português", "🇧🇷"),
    JAPANESE("ja", "Japanese", "日本語", "🇯🇵"),
    CHINESE("zh", "Chinese", "中文", "🇨🇳"),
    HINDI("hi", "Hindi", "हिन्दी", "🇮🇳"),
    KOREAN("ko", "Korean", "한국어", "🇰🇷"),
    ITALIAN("it", "Italian", "Italiano", "🇮🇹"),
    /** Filipino/Tagalog. The standard tag (Android, Play, ISO 639-2) is "fil"; older app versions stored the ISO 639-1 "tl". */
    TAGALOG("fil", "Tagalog", "Tagalog", "🇵🇭"),

    // Podcast languages the server turns on and off (see RemoteLanguages). They appear in the pickers only while the server lists them.
    CZECH("cs", "Czech", "Čeština", "🇨🇿"),
    GREEK("el", "Greek", "Ελληνικά", "🇬🇷"),
    FINNISH("fi", "Finnish", "Suomi", "🇫🇮"),
    HUNGARIAN("hu", "Hungarian", "Magyar", "🇭🇺"),
    INDONESIAN("id", "Indonesian", "Bahasa Indonesia", "🇮🇩"),
    DUTCH("nl", "Dutch", "Nederlands", "🇳🇱"),
    POLISH("pl", "Polish", "Polski", "🇵🇱"),
    ROMANIAN("ro", "Romanian", "Română", "🇷🇴"),
    RUSSIAN("ru", "Russian", "Русский", "🇷🇺"),
    SWEDISH("sv", "Swedish", "Svenska", "🇸🇪"),
    TURKISH("tr", "Turkish", "Türkçe", "🇹🇷"),
    UKRAINIAN("uk", "Ukrainian", "Українська", "🇺🇦"),

    // Languages the server can also switch on that the app did not list before (2026-11-28). Same rule: hidden until the server lists them.
    // Catalan and Arabic have no single-country flag, so they show a globe (the server sends the same: "flag": null).
    VIETNAMESE("vi", "Vietnamese", "Tiếng Việt", "🇻🇳"),
    MALAY("ms", "Malay", "Bahasa Melayu", "🇲🇾"),
    CATALAN("ca", "Catalan", "Català", "🌐"),
    CROATIAN("hr", "Croatian", "Hrvatski", "🇭🇷"),
    /** Norwegian Bokmal: the server tag is "no"; the interface language for it is "nb" (see UiLanguages). */
    NORWEGIAN("no", "Norwegian", "Norsk", "🇳🇴"),
    SLOVAK("sk", "Slovak", "Slovenčina", "🇸🇰"),
    SLOVENIAN("sl", "Slovenian", "Slovenščina", "🇸🇮"),
    /** Serbian in the Latin script (what the server writes and speaks). */
    SERBIAN("sr", "Serbian", "Srpski", "🇷🇸"),
    ARABIC("ar", "Arabic", "العربية", "🌐"),
    THAI("th", "Thai", "ไทย", "🇹🇭");

    /** Podcast episodes can be generated in this language: built in (Piper voices) or switched on by the server. */
    val podcastAvailable: Boolean
        get() = this in PODCAST_LANGUAGES || RemoteLanguages.isEnabled(code)

    /** The server marks this language as Beta (shown as a small label in the pickers). */
    val isBeta: Boolean
        get() = RemoteLanguages.isBeta(code)

    val displayWithFlag: String
        get() = "$flagEmoji $displayName"

    /** The server offers a radio station in this language right now (English always: it is the built-in live station). */
    val hasRadioStation: Boolean
        get() = this == ENGLISH || RadioStations.forCode(code) != null

    /** The station the server offers for this language is a playlist of today's episodes (not a live mount). English is always live. */
    val hasPlaylistStation: Boolean
        get() = this != ENGLISH && RadioStations.forCode(code)?.kind == RadioStations.Kind.PLAYLIST

    /** Station name for Audexa Radio in this language */
    val radioStationName: String
        get() = when (this) {
            ENGLISH -> "Audexa Radio"
            SPANISH -> "Audexa Radio Español"
            HINDI -> "Audexa Radio हिन्दी"
            PORTUGUESE -> "Audexa Radio Português"
            FRENCH -> "Audexa Radio Français"
            GERMAN -> "Audexa Radio Deutsch"
            JAPANESE -> "Audexa Radio 日本語"
            KOREAN -> "Audexa Radio 한국어"
            CHINESE -> "Audexa Radio 中文"
            ITALIAN -> "Audexa Radio Italiano"
            TAGALOG -> "Audexa Radio Tagalog"
            else -> "Audexa Radio $nativeName"
        }

    /**
     * Stream URL for this language's LIVE radio station. English is always the built-in mount; another language uses the mount the
     * server lists for it (kind "live"), and the old "stream-<code>" guess only when the server lists nothing.
     */
    val radioStreamURL: String
        get() = when (this) {
            ENGLISH -> "https://radio.audexa.app/stream"
            // The server mount for Tagalog was always named stream-tl; only the app-side tag changed to fil.
            TAGALOG -> "https://radio.audexa.app/stream-tl"
            else -> RadioStations.forCode(code)?.streamUrl ?: "https://radio.audexa.app/stream-$code"
        }

    companion object {
        val PODCAST_LANGUAGES = setOf(ENGLISH, SPANISH, FRENCH, GERMAN, PORTUGUESE, ITALIAN)

        /** Languages that exist only because the server can switch them on: hidden from every picker until [RemoteLanguages] lists them. */
        val REMOTE_ONLY = setOf(
            CZECH, GREEK, FINNISH, HUNGARIAN, INDONESIAN, DUTCH, POLISH, ROMANIAN, RUSSIAN, SWEDISH, TURKISH, UKRAINIAN,
            VIETNAMESE, MALAY, CATALAN, CROATIAN, NORWEGIAN, SLOVAK, SLOVENIAN, SERBIAN, ARABIC, THAI
        )

        /**
         * Languages the server can switch on or off (its registry): the remote-only ones plus Japanese, Hindi and Chinese. A saved choice
         * of one of these is never rewritten while the server has it off (see [ContentLanguage.migrationFor]).
         */
        val SERVER_SWITCHABLE = REMOTE_ONLY + setOf(JAPANESE, HINDI, CHINESE)

        /**
         * The rows of every language picker: first the languages that have podcasts right now (the six built in plus the ones the server
         * lists), then, with [includeComingSoon], the original eleven that have none, greyed "coming soon". Those rows exist to record
         * demand: picking one never changes the language in use (see [LanguageInterest]).
         */
        fun pickerLanguages(includeComingSoon: Boolean = true): List<SupportedLanguage> {
            val (available, rest) = entries.partition { it.podcastAvailable }
            return available + if (includeComingSoon) rest.filter { it !in REMOTE_ONLY } else emptyList()
        }

        /**
         * Old, regional or alternative codes that mean one of our codes: Tagalog "tl" -> "fil"; Norwegian Bokmal "nb" and Nynorsk "nn"
         * (what Norwegian phones report) -> "no", the server's tag; Java's old "in" -> "id".
         */
        fun canonicalCode(code: String): String = LEGACY_CODES[code.lowercase()] ?: code

        private val LEGACY_CODES = mapOf("tl" to "fil", "nb" to "no", "nn" to "no", "in" to "id")

        fun fromCode(code: String): SupportedLanguage {
            val c = canonicalCode(code)
            return entries.find { it.code == c } ?: ENGLISH
        }

        /** The radio stations on the home screen before the user picks any: English always, plus the podcast language when the server has a station for it. */
        fun defaultRadioCodes(preferredCode: String?): Set<String> {
            val preferred = ContentLanguage.resolve(preferredCode).language
            return if (preferred != ENGLISH && preferred.hasRadioStation) setOf("en", preferred.code) else setOf("en")
        }

        /**
         * Languages that have a radio station right now. English is always there (the built-in live mount); another language is
         * there only while the server lists a station for it (GET /api/config/stations: a live mount or a playlist of today's
         * episodes). Until the list has been loaded this is English only, exactly as before.
         */
        val radioAvailable: List<SupportedLanguage>
            get() = entries.filter { it.hasRadioStation }
    }
}
