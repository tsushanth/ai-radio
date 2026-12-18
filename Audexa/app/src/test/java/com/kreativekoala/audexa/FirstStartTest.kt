package com.kreativekoala.audexa

import com.kreativekoala.audexa.data.model.FirstStart
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class FirstStartTest {
    @Test fun aSpanishPortugueseOrGermanPhoneStartsInItsOwnLanguage() {
        assertEquals("es", FirstStart.languageToSave(null, "es-MX"))
        assertEquals("es", FirstStart.languageToSave(null, "es-419"))
        assertEquals("pt", FirstStart.languageToSave(null, "pt-BR"))
        assertEquals("pt", FirstStart.languageToSave(null, "pt-PT"))
        assertEquals("de", FirstStart.languageToSave(null, "de_AT"))
    }

    @Test fun everyOtherPhoneIsLeftAsBefore() {
        for (tag in listOf("en-US", "fr-FR", "it-IT", "cs-CZ", "ja-JP", "", "junk!", null)) assertNull("$tag", FirstStart.languageToSave(null, tag))
    }

    @Test fun aSavedLanguageIsNeverReplaced() {
        assertNull(FirstStart.languageToSave("en", "es-MX"))
        assertNull(FirstStart.languageToSave("de", "pt-BR"))
    }

    @Test fun onlyLanguagesWithDailyEpisodesOpenTheirOwnStation() {
        for (code in listOf("es", "pt", "de", "pt-BR")) assertTrue(code, FirstStart.startsWithOwnStation(code))
        for (code in listOf("en", "fr", "cs", "", null)) assertFalse("$code", FirstStart.startsWithOwnStation(code))
    }
}
