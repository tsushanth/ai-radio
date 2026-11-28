package com.kreativekoala.audexa.data.model

import java.util.Locale

/**
 * Language names for the language pages, in the language the user reads the app in. Pure JVM (java.util.Locale), so it runs in unit tests.
 *
 * Every row shows the language in itself ([SupportedLanguage.nativeName]: a user who cannot read the current interface language can still
 * find theirs) and, underneath, its name in the interface language. English names are never shown on a non-English phone.
 */
object LanguageNames {
    /** The name of the language with tag [code] ("es", "fil", "no", "sr") written in [inLocale]; the bare code when Java has no name for it. */
    fun display(code: String, inLocale: Locale): String {
        // The podcast code for Norwegian is "no"; Java's name for "no" is plain "Norwegian", for "nb" "Norwegian Bokmal". Use Bokmal.
        val tag = when (code.lowercase()) {
            "no" -> "nb"
            "tl" -> "fil"
            else -> code
        }
        val name = Locale.forLanguageTag(tag).getDisplayLanguage(inLocale)
        val clean = name.takeIf { it.isNotBlank() && !it.equals(tag, ignoreCase = true) } ?: return code
        return clean.replaceFirstChar { it.titlecase(inLocale) }
    }

    /** The second line of a language row: the name in the interface language, or nothing when it is the same as the native name shown above it. */
    fun secondLine(language: SupportedLanguage, inLocale: Locale): String? {
        val name = display(language.code, inLocale)
        return name.takeUnless { it.equals(language.nativeName, ignoreCase = true) }
    }
}
