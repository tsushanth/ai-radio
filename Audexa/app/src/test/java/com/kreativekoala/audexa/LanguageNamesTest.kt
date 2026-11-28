package com.kreativekoala.audexa

import com.kreativekoala.audexa.data.model.LanguageNames
import com.kreativekoala.audexa.data.model.SupportedLanguage
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.Locale

/** The language page shows each language in itself and, underneath, in the language the app is shown in. */
class LanguageNamesTest {
    private val en = Locale.ENGLISH
    private val de = Locale.GERMAN
    private val ja = Locale.JAPANESE

    @Test fun namesFollowTheAppLanguage() {
        assertEquals("Spanish", LanguageNames.display("es", en))
        assertEquals("Spanisch", LanguageNames.display("es", de))
        assertEquals("スペイン語", LanguageNames.display("es", ja))
        assertEquals("Katalanisch", LanguageNames.display("ca", de))
        assertEquals("Kroatisch", LanguageNames.display("hr", de))
        assertEquals("Slowakisch", LanguageNames.display("sk", de))
        assertEquals("Slowenisch", LanguageNames.display("sl", de))
        assertEquals("Serbisch", LanguageNames.display("sr", de))
        assertEquals("Vietnamesisch", LanguageNames.display("vi", de))
        assertEquals("Malaiisch", LanguageNames.display("ms", de))
    }

    @Test fun filipinoAndNorwegianUseTheStandardTags() {
        assertEquals("Filipino", LanguageNames.display("fil", en))
        assertEquals("Filipino", LanguageNames.display("tl", en)) // old tag
        assertEquals(LanguageNames.display("nb", en), LanguageNames.display("no", en)) // "no" is Bokmal
        assertNotEquals("no", LanguageNames.display("no", en))
    }

    @Test fun anUnknownCodeShowsTheCodeNotNothing() {
        assertEquals("zzz", LanguageNames.display("zzz", en))
    }

    @Test fun theSecondLineIsLeftOutWhenItRepeatsTheNativeName() {
        assertNull(LanguageNames.secondLine(SupportedLanguage.ENGLISH, en)) // "English" under "English"
        assertEquals("Spanish", LanguageNames.secondLine(SupportedLanguage.SPANISH, en))
        assertEquals("Spanisch", LanguageNames.secondLine(SupportedLanguage.SPANISH, de))
        assertNull(LanguageNames.secondLine(SupportedLanguage.GERMAN, de)) // "Deutsch" under "Deutsch"
    }

    @Test fun everyLanguageTheAppListsHasAReadableNameInTheMainAppLanguages() {
        for (l in SupportedLanguage.entries) {
            for (loc in listOf(en, de, Locale.FRENCH, Locale("es"), Locale("pt", "BR"), ja)) {
                val name = LanguageNames.display(l.code, loc)
                assertNotEquals("${l.code} in ${loc.language} has no name", l.code, name)
            }
        }
    }
}
