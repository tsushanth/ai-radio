package com.kreativekoala.audexa

import com.kreativekoala.audexa.data.model.RemoteStations
import com.kreativekoala.audexa.data.model.SupportedLanguage
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class RemoteStationsTest {
    @Before fun fresh() = RemoteStations.clear()
    @After fun cleanUp() = RemoteStations.clear()

    private val stations = """{"success":true,"data":{"stations":[
        {"code":"en","name":"English","kind":"live","streamUrl":"https://radio.audexa.app/stream","enabled":true},
        {"code":"es","name":"Spanish","kind":"playlist","playlistUrl":"/api/config/stations/es/playlist","enabled":true},
        {"code":"pt","name":"Brazilian Portuguese","kind":"playlist","enabled":true},
        {"code":"de","kind":"playlist","enabled":false},
        {"code":"BAD CODE","kind":"playlist","enabled":true}]}}"""

    @Test fun parsesOnlyEnabledPlaylistStationsWithValidCodes() {
        assertEquals(setOf("es", "pt"), RemoteStations.parseStations(stations))
    }

    @Test fun anythingThatIsNotAValidAnswerKeepsTheOldList() {
        assertNull(RemoteStations.parseStations(null))
        assertNull(RemoteStations.parseStations(""))
        assertNull(RemoteStations.parseStations("<html>502</html>"))
        assertNull(RemoteStations.parseStations("""{"success":false,"error":"x"}"""))
        assertEquals(emptySet<String>(), RemoteStations.parseStations("""{"success":true,"data":{"stations":[]}}"""))
    }

    @Test fun onlyEnglishIsOfferedUntilTheServerListIsLoaded() {
        assertEquals(listOf(SupportedLanguage.ENGLISH), SupportedLanguage.radioAvailable)
        RemoteStations.update(setOf("es", "pt", "de"))
        assertEquals(
            listOf(SupportedLanguage.ENGLISH, SupportedLanguage.SPANISH, SupportedLanguage.GERMAN, SupportedLanguage.PORTUGUESE),
            SupportedLanguage.radioAvailable
        )
        assertTrue(RemoteStations.hasPlaylist("ES"))
        assertFalse(RemoteStations.hasPlaylist("fr"))
    }

    @Test fun updateBumpsTheVersionSoScreensRecompute() {
        val before = RemoteStations.version.value
        RemoteStations.update(setOf("es"))
        assertTrue(RemoteStations.version.value > before)
    }

    @Test fun playlistKeepsOrderAndDropsUnplayableItems() {
        val body = """{"success":true,"data":{"code":"de","items":[
            {"episodeId":"a-2026-12-02-de","topicId":"a","title":"A","audioUrl":"https://x.example/a.mp3","durationSeconds":156,"date":"2026-12-02"},
            {"episodeId":"b-2026-12-02-de","topicId":"b","title":"B","audioUrl":"http://x.example/b.mp3","durationSeconds":100},
            {"episodeId":"","topicId":"c","title":"C","audioUrl":"https://x.example/c.mp3"},
            {"episodeId":"d-2026-12-02-de","topicId":"d","title":"D","audioUrl":"https://x.example/d.mp3","durationSeconds":176}]}}"""
        val items = RemoteStations.parsePlaylist(body)!!
        assertEquals(listOf("a-2026-12-02-de", "d-2026-12-02-de"), items.map { it.episodeId })
        assertEquals(156, items[0].durationSeconds)
        assertNull(RemoteStations.parsePlaylist("""{"success":false,"error":"station_unavailable"}"""))
        assertNull(RemoteStations.parsePlaylist("nope"))
        assertEquals(emptyList<RemoteStations.PlaylistItem>(), RemoteStations.parsePlaylist("""{"success":true,"data":{"items":[]}}"""))
    }

    @Test fun defaultStationsPutTheListenersLanguageFirstAndKeepEnglish() {
        val available = setOf("en", "es", "pt", "de")
        assertEquals(listOf("es", "en"), RemoteStations.defaultRadioLanguages("es", available).toList())
        assertEquals(listOf("pt", "en"), RemoteStations.defaultRadioLanguages("pt-BR", available).toList())
        assertEquals(listOf("de", "en"), RemoteStations.defaultRadioLanguages("de_DE", available).toList())
        assertEquals(listOf("en"), RemoteStations.defaultRadioLanguages("en", available).toList())
        assertEquals(listOf("en"), RemoteStations.defaultRadioLanguages("fr", available).toList())   // no station for fr
        assertEquals(listOf("en"), RemoteStations.defaultRadioLanguages(null, available).toList())
        assertEquals(listOf("en"), RemoteStations.defaultRadioLanguages("es", setOf("en")).toList()) // list not loaded yet
    }

    // Bodies copied from the live server on 2026-12-02 (ai-radio-backend v64), so the parser is checked against the real shape.
    private val liveStations = """{"success":true,"data":{"stations":[{"code":"en","name":"English","nativeName":"English","kind":"live","streamUrl":"https://radio.audexa.app/stream","statusUrl":"https://radio.audexa.app/api/status","enabled":true,"dir":"ltr"},{"code":"es","name":"Spanish","nativeName":"Español","kind":"playlist","playlistUrl":"/api/config/stations/es/playlist","enabled":true,"dir":"ltr"},{"code":"pt","name":"Brazilian Portuguese","nativeName":"Português","kind":"playlist","playlistUrl":"/api/config/stations/pt/playlist","enabled":true,"dir":"ltr"},{"code":"de","name":"German","nativeName":"Deutsch","kind":"playlist","playlistUrl":"/api/config/stations/de/playlist","enabled":true,"dir":"ltr"}]}}"""
    private val livePlaylist = """{"success":true,"data":{"code":"pt","items":[{"episodeId":"simulate-this-2026-12-02-pt","topicId":"simulate-this","title":"Simule isto - quarta-feira, 2 de dezembro","audioUrl":"https://lxtuvvsrtpoqgikbpasm.supabase.co/storage/v1/object/public/topic-podcasts/simulate-this/2026-12-02-pt.mp3","durationSeconds":187,"date":"2026-12-02"},{"episodeId":"eli5-2026-12-02-pt","topicId":"eli5","title":"Explique fácil - quarta-feira, 2 de dezembro","audioUrl":"https://lxtuvvsrtpoqgikbpasm.supabase.co/storage/v1/object/public/topic-podcasts/eli5/2026-12-02-pt.mp3","durationSeconds":164,"date":"2026-12-02"}]}}"""

    @Test fun parsesTheLiveServerAnswers() {
        assertEquals(setOf("es", "pt", "de"), RemoteStations.parseStations(liveStations))
        val items = RemoteStations.parsePlaylist(livePlaylist)!!
        assertEquals(listOf("simulate-this-2026-12-02-pt", "eli5-2026-12-02-pt"), items.map { it.episodeId })
        assertEquals("simulate-this", items[0].topicId)
        assertTrue(items[0].audioUrl.startsWith("https://"))
        assertEquals(187, items[0].durationSeconds)
    }
}
