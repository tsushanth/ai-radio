package com.kreativekoala.audexa.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import com.kreativekoala.audexa.R
import com.kreativekoala.audexa.data.model.LanguageNames
import com.kreativekoala.audexa.data.model.SupportedLanguage

/**
 * The second line of a language row, in the language the app is shown in: the language's name there ("Spanish" on an English phone,
 * "Spanisch" on a German one; left out when it equals the native name already shown above it) plus the Beta / coming soon label.
 * Empty when there is nothing to add. Re-read whenever the app language changes.
 */
@Composable
fun languageSubtitle(language: SupportedLanguage): String {
    val locale = LocalConfiguration.current.locales[0]
    val label = when {
        !language.podcastAvailable -> stringResource(R.string.language_coming_soon)
        language.isBeta -> stringResource(R.string.language_beta)
        else -> null
    }
    return listOfNotNull(LanguageNames.secondLine(language, locale), label).joinToString(" · ")
}

/** "flag name" for a compact language control (a dropdown), with the name in the language the app is shown in. */
@Composable
fun languageLabel(language: SupportedLanguage): String {
    val locale = LocalConfiguration.current.locales[0]
    return "${language.flagEmoji} ${LanguageNames.display(language.code, locale)}"
}
