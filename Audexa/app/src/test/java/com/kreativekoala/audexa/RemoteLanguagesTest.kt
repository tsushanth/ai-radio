package com.kreativekoala.audexa

import com.kreativekoala.audexa.data.model.ContentLanguage
import com.kreativekoala.audexa.data.model.RadioStations
import com.kreativekoala.audexa.data.model.RemoteLanguages
import com.kreativekoala.audexa.data.model.SupportedLanguage
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class RemoteLanguagesTest {
    @Before fun fresh() { RemoteLanguages.clear(); RadioStations.clear() }
    @After fun cleanUp() { RemoteLanguages.clear(); RadioStations.clear() }

    private val body = """{"success":true,"data":{"languages":[
        {"code":"cs","name":"Czech","nativeName":"Cestina","status":"beta","beta":true,"wave":1},
        {"code":"ja","name":"Japanese","nativeName":"x","status":"paused","beta":true,"wave":2},
        {"code":"nl","name":"Dutch","nativeName":"x","status":"on","beta":false,"wave":1},
        {"code":"BAD CODE","status":"on"}]}}"""

    @Test fun parsesTheServerAnswerAndDropsBadCodes() {
        val list = RemoteLanguages.parse(body)!!
        assertEquals(listOf("cs", "ja", "nl"), list.map { it.code })
        assertTrue(list[0].beta); assertFalse(list[2].beta)
        assertTrue(list[1].paused)
    }

    @Test fun anythingThatIsNotAValidAnswerKeepsTheOldList() {
        assertNull(RemoteLanguages.parse(null))
        assertNull(RemoteLanguages.parse(""))
        assertNull(RemoteLanguages.parse("<html>502</html>"))
        assertNull(RemoteLanguages.parse("""{"success":false,"error":"x"}"""))
        assertEquals(emptyList<RemoteLanguages.Entry>(), RemoteLanguages.parse("""{"success":true,"data":{"languages":[]}}"""))
    }

    @Test fun nothingRemoteIsOfferedUntilAListIsLoaded() {
        assertFalse(RemoteLanguages.isLoaded)
        // The six built in come first, then the original "coming soon" rows (they record demand); no server language yet.
        val rows = SupportedLanguage.pickerLanguages()
        assertEquals(SupportedLanguage.PODCAST_LANGUAGES.toList(), rows.take(6))
        assertEquals(SupportedLanguage.entries.filter { it !in SupportedLanguage.REMOTE_ONLY && !it.podcastAvailable }, rows.drop(6))
        assertEquals(SupportedLanguage.PODCAST_LANGUAGES.toList(), SupportedLanguage.pickerLanguages(includeComingSoon = false))
        assertFalse(SupportedLanguage.CZECH.podcastAvailable)
        assertFalse(SupportedLanguage.JAPANESE.podcastAvailable) // unchanged from before this feature
        assertTrue(ContentLanguage.resolve("cs").substituted)
    }

    @Test fun enabledLanguagesBecomeSelectableWithTheirBetaLabel() {
        RemoteLanguages.update(RemoteLanguages.parse(body)!!)
        assertTrue(SupportedLanguage.CZECH.podcastAvailable && SupportedLanguage.CZECH.isBeta)
        assertTrue(SupportedLanguage.DUTCH.podcastAvailable && !SupportedLanguage.DUTCH.isBeta)
        assertTrue(SupportedLanguage.JAPANESE.podcastAvailable) // an existing "coming soon" row switches on too
        assertFalse(SupportedLanguage.POLISH.podcastAvailable)
        val rows = SupportedLanguage.pickerLanguages()
        assertTrue(SupportedLanguage.CZECH in rows && SupportedLanguage.DUTCH in rows && SupportedLanguage.JAPANESE in rows)
        assertFalse(SupportedLanguage.POLISH in rows)
        // Rows with podcasts first, the coming soon ones (zh hi ko fil here) after them, still listed so a pick records demand.
        val firstComingSoon = rows.indexOfFirst { !it.podcastAvailable }
        assertTrue(rows.drop(firstComingSoon).none { it.podcastAvailable })
        // ja is on in this list; hi is not
        assertEquals(listOf(SupportedLanguage.CHINESE, SupportedLanguage.HINDI, SupportedLanguage.KOREAN, SupportedLanguage.TAGALOG), rows.drop(firstComingSoon))
        assertTrue(SupportedLanguage.pickerLanguages(includeComingSoon = false).all { it.podcastAvailable })
        assertFalse(ContentLanguage.resolve("cs").substituted)
        assertEquals("nl", ContentLanguage.resolve("nl-NL").language.code)
        assertTrue(ContentLanguage.resolve("pl").substituted)
        assertEquals("en", ContentLanguage.resolve("pl").language.code)
    }

    @Test fun builtInLanguagesNeverDependOnTheServer() {
        RemoteLanguages.update(emptyList())
        for (c in listOf("en", "es", "fr", "de", "pt", "it")) assertFalse(ContentLanguage.resolve(c).substituted)
    }

    @Test fun aSavedLanguageSurvivesAppStartThroughTheSavedList() {
        // First run: the server lists Czech, the phone keeps a copy.
        val saved = RemoteLanguages.encode(RemoteLanguages.parse(body)!!)
        RemoteLanguages.clear()
        // App start before the network answers: without the copy the saved "cs" would be reset to English.
        assertEquals("en", ContentLanguage.resolve("cs").language.code)
        assertNull(ContentLanguage.migrationFor("cs")) // and it is never rewritten, loaded or not
        RemoteLanguages.update(RemoteLanguages.decode(saved))
        assertEquals("cs", ContentLanguage.resolve("cs").language.code)
        assertNull(ContentLanguage.migrationFor("cs"))
        assertTrue(SupportedLanguage.CZECH.isBeta)
    }

    @Test fun aLanguageTheServerSwitchesOffKeepsTheSavedChoiceAndComesBackWhenItIsOnAgain() {
        RemoteLanguages.update(RemoteLanguages.parse(body)!!)
        // A server hiccup answers with an empty list: the saved "cs" must not be erased.
        RemoteLanguages.update(RemoteLanguages.parse("""{"success":true,"data":{"languages":[]}}""")!!)
        assertNull(ContentLanguage.migrationFor("cs"))
        assertEquals("en", ContentLanguage.resolve("cs").language.code) // English meanwhile
        RemoteLanguages.update(RemoteLanguages.parse(body)!!)
        assertEquals("cs", ContentLanguage.resolve("cs").language.code)
    }

    @Test fun theEightNewLanguagesAreRemoteOnlyAndAppearWhenTheServerListsThem() {
        val newCodes = listOf("vi", "ms", "ca", "hr", "no", "sk", "sl", "sr")
        for (c in newCodes) {
            val l = SupportedLanguage.fromCode(c)
            assertEquals(c, l.code)
            assertTrue("$c is remote only", l in SupportedLanguage.REMOTE_ONLY)
            assertFalse("$c hidden until listed", l in SupportedLanguage.pickerLanguages())
            assertTrue(l.radioStationName.startsWith("Audexa Radio "))
        }
        val list = RemoteLanguages.parse("""{"success":true,"data":{"languages":[""" + newCodes.joinToString(",") { """{"code":"$it","status":"beta","beta":true}""" } + "]}}")!!
        RemoteLanguages.update(list)
        for (c in newCodes) {
            val l = SupportedLanguage.fromCode(c)
            assertTrue(c, l in SupportedLanguage.pickerLanguages() && l.isBeta && l.podcastAvailable)
            assertEquals(c, ContentLanguage.resolve(c).language.code)
        }
        assertEquals("no", ContentLanguage.resolve("nb-NO").language.code) // a Norwegian phone
    }

    @Test fun versionChangesWithEveryUpdateSoScreensRefresh() {
        val v0 = RemoteLanguages.version.value
        RemoteLanguages.update(emptyList())
        assertTrue(RemoteLanguages.version.value > v0)
    }

    @Test fun savedListRoundTripAndJunkIsIgnored() {
        val list = listOf(RemoteLanguages.Entry("cs", true, false), RemoteLanguages.Entry("nl", false, false))
        assertEquals(list, RemoteLanguages.decode(RemoteLanguages.encode(list)))
        assertEquals(emptyList<RemoteLanguages.Entry>(), RemoteLanguages.decode("x y,,:b,12:"))
        assertEquals(emptyList<RemoteLanguages.Entry>(), RemoteLanguages.decode(null))
    }

    @Test fun everyRemoteLanguageHasAStationNameAndNoRadioUntilTheServerListsOne() {
        RadioStations.clear()
        for (l in SupportedLanguage.REMOTE_ONLY) assertTrue(l.radioStationName.startsWith("Audexa Radio"))
        assertEquals(listOf(SupportedLanguage.ENGLISH), SupportedLanguage.radioAvailable)
    }
}
