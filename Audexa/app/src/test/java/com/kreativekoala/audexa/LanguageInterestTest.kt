package com.kreativekoala.audexa

import com.kreativekoala.audexa.analytics.AnalyticsEngine
import com.kreativekoala.audexa.data.model.ContentLanguage
import com.kreativekoala.audexa.data.model.LanguageInterest
import com.kreativekoala.audexa.data.model.RemoteLanguages
import com.kreativekoala.audexa.data.model.SupportedLanguage
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test

/** Picking a "coming soon" language is demand: counted with language_change, and the language in use never changes. */
class LanguageInterestTest {
    @Before fun fresh() = RemoteLanguages.clear()
    @After fun cleanUp() = RemoteLanguages.clear()

    @Test fun aComingSoonPickIsALanguageChangeEventWithTheLanguageAskedForAndTheOneInUse() {
        val props = LanguageInterest.props(SupportedLanguage.KOREAN, "es") { AnalyticsEngine.cleanLang(it) }!!
        assertEquals("language_change", LanguageInterest.EVENT)
        assertEquals(mapOf("language" to "ko", "from" to "es"), props)
        // Only the two properties the server accepts for language_change.
        assertEquals(setOf("language", "from"), props.keys)
    }

    @Test fun filipinoIsReportedWithItsThreeLetterTag() {
        assertEquals("fil", LanguageInterest.props(SupportedLanguage.TAGALOG, "en") { AnalyticsEngine.cleanLang(it) }!!["language"])
    }

    @Test fun aLanguageWithPodcastsIsARealSwitchNotInterest() {
        assertNull(LanguageInterest.props(SupportedLanguage.SPANISH, "en") { AnalyticsEngine.cleanLang(it) })
        RemoteLanguages.update(listOf(RemoteLanguages.Entry("ja", true, false)))
        assertNull(LanguageInterest.props(SupportedLanguage.JAPANESE, "en") { AnalyticsEngine.cleanLang(it) })
    }

    @Test fun aComingSoonLanguageIsNeverSavedOrResolvedAsItself() {
        val comingSoon = SupportedLanguage.pickerLanguages().filter { !it.podcastAvailable }
        // With no server list loaded, the original eleven minus the six built in.
        assertEquals(listOf(SupportedLanguage.JAPANESE, SupportedLanguage.CHINESE, SupportedLanguage.HINDI, SupportedLanguage.KOREAN, SupportedLanguage.TAGALOG), comingSoon)
        for (l in comingSoon) {
            val r = ContentLanguage.resolve(l.code)
            assertEquals(true, r.substituted)
            assertEquals(false, r.language == l)
        }
    }
}
