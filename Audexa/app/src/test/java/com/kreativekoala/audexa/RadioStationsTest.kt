package com.kreativekoala.audexa

import com.kreativekoala.audexa.data.model.PlaylistItem
import com.kreativekoala.audexa.data.model.RadioStations
import com.kreativekoala.audexa.data.model.RemoteLanguages
import com.kreativekoala.audexa.data.model.StationPlaylist
import com.kreativekoala.audexa.data.model.SupportedLanguage
import com.kreativekoala.audexa.data.model.queueAfter
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/** The radio is server-driven: English live always, other languages only while the server lists a station for them. */
class RadioStationsTest {
    @Before fun fresh() { RadioStations.clear(); RemoteLanguages.clear() }
    @After fun cleanUp() { RadioStations.clear(); RemoteLanguages.clear() }

    private val body = """{"success":true,"data":{"stations":[
        {"code":"en","name":"English","nativeName":"English","kind":"live","streamUrl":"https://radio.audexa.app/stream","statusUrl":"https://radio.audexa.app/api/status","enabled":true,"dir":"ltr"},
        {"code":"ca","name":"Catalan","nativeName":"Català","kind":"playlist","playlistUrl":"/api/config/stations/ca/playlist","enabled":true,"dir":"ltr"},
        {"code":"vi","name":"Vietnamese","nativeName":"x","kind":"playlist","enabled":false},
        {"code":"es","name":"Spanish","nativeName":"x","kind":"live","streamUrl":"http://insecure.example/stream","enabled":true},
        {"code":"hr","name":"Croatian","nativeName":"x","kind":"carrier-pigeon","enabled":true},
        {"code":"BAD CODE","kind":"playlist","enabled":true},
        {"code":"sk","name":"Slovak","nativeName":"x","kind":"playlist","enabled":true,"someNewField":{"a":1}}]}}"""

    @Test fun parsesTheServerAnswerAndDropsAnythingUnsafeOrUnknown() {
        val list = RadioStations.parse(body)!!
        assertEquals(listOf("en", "ca", "sk"), list.map { it.code })
        assertEquals(RadioStations.Kind.LIVE, list[0].kind)
        assertEquals("https://radio.audexa.app/stream", list[0].streamUrl)
        assertEquals(RadioStations.Kind.PLAYLIST, list[1].kind)
        assertNull(list[1].streamUrl)
    }

    @Test fun anythingThatIsNotAValidAnswerKeepsTheOldList() {
        assertNull(RadioStations.parse(null))
        assertNull(RadioStations.parse(""))
        assertNull(RadioStations.parse("<html>502</html>"))
        assertNull(RadioStations.parse("""{"success":false,"error":"x"}"""))
        assertEquals(emptyList<RadioStations.Station>(), RadioStations.parse("""{"success":true,"data":{"stations":[]}}"""))
    }

    @Test fun beforeAnyListIsLoadedTheRadioIsExactlyEnglishAsBefore() {
        assertFalse(RadioStations.isLoaded)
        assertEquals(listOf(SupportedLanguage.ENGLISH), SupportedLanguage.radioAvailable)
        assertEquals("https://radio.audexa.app/stream", SupportedLanguage.ENGLISH.radioStreamURL)
        assertFalse(SupportedLanguage.ENGLISH.hasPlaylistStation)
    }

    @Test fun aServerStationAppearsWithoutAReleaseAndEnglishNeverChanges() {
        RadioStations.update(RadioStations.parse(body)!!)
        assertEquals(listOf(SupportedLanguage.ENGLISH, SupportedLanguage.CATALAN, SupportedLanguage.SLOVAK), SupportedLanguage.radioAvailable)
        assertTrue(SupportedLanguage.CATALAN.hasPlaylistStation)
        assertFalse(SupportedLanguage.ENGLISH.hasPlaylistStation) // English is always the live mount
        assertEquals("https://radio.audexa.app/stream", SupportedLanguage.ENGLISH.radioStreamURL)
        assertFalse(SupportedLanguage.VIETNAMESE in SupportedLanguage.radioAvailable) // disabled by the server
        // A list that no longer names a language takes its station away again.
        RadioStations.update(emptyList())
        assertEquals(listOf(SupportedLanguage.ENGLISH), SupportedLanguage.radioAvailable)
    }

    @Test fun aLiveStationFromTheServerUsesItsOwnMount() {
        RadioStations.update(RadioStations.parse("""{"success":true,"data":{"stations":[
            {"code":"es","kind":"live","streamUrl":"https://radio.audexa.app/stream-es","enabled":true}]}}""")!!)
        assertEquals("https://radio.audexa.app/stream-es", SupportedLanguage.SPANISH.radioStreamURL)
        assertFalse(SupportedLanguage.SPANISH.hasPlaylistStation)
        assertTrue(SupportedLanguage.SPANISH in SupportedLanguage.radioAvailable)
    }

    @Test fun theSavedCopyRoundTripsAndJunkIsIgnored() {
        val list = listOf(
            RadioStations.Station("en", RadioStations.Kind.LIVE, "https://radio.audexa.app/stream"),
            RadioStations.Station("ca", RadioStations.Kind.PLAYLIST, null)
        )
        assertEquals(list, RadioStations.decode(RadioStations.encode(list)))
        assertEquals(emptyList<RadioStations.Station>(), RadioStations.decode("x y,,:p,es:l=http://nope,12:p,ca:z"))
        assertEquals(emptyList<RadioStations.Station>(), RadioStations.decode(null))
    }

    @Test fun versionChangesWithEveryUpdateSoScreensRefresh() {
        val v0 = RadioStations.version.value
        RadioStations.update(emptyList())
        assertTrue(RadioStations.version.value > v0)
    }

    @Test fun theHomeScreenDefaultKeepsEnglishAndAddsThePodcastLanguageOnlyWhenItHasAStation() {
        assertEquals(setOf("en"), SupportedLanguage.defaultRadioCodes("en"))
        assertEquals(setOf("en"), SupportedLanguage.defaultRadioCodes(null))
        assertEquals(setOf("en"), SupportedLanguage.defaultRadioCodes("ca")) // no station yet, and Catalan is off: nothing changes
        RemoteLanguages.update(listOf(RemoteLanguages.Entry("ca", true, false)))
        assertEquals(setOf("en"), SupportedLanguage.defaultRadioCodes("ca")) // Catalan podcasts yes, station no
        RadioStations.update(RadioStations.parse(body)!!)
        assertEquals(setOf("en", "ca"), SupportedLanguage.defaultRadioCodes("ca"))
        assertEquals(setOf("en"), SupportedLanguage.defaultRadioCodes("en")) // English users never get a second banner
    }

    // ------------------------------------------------------------------ playlist

    private val playlist = """{"success":true,"data":{"code":"ca","items":[
        {"episodeId":"world-update-2026-11-28-ca","topicId":"world-update","title":"El món avui","audioUrl":"https://cdn.example/a.mp3","durationSeconds":181.4,"date":"2026-11-28"},
        {"episodeId":"ai-ml-2026-11-28-ca","topicId":"ai-ml","title":"IA","audioUrl":"https://cdn.example/b.mp3","durationSeconds":null,"date":"2026-11-28"},
        {"episodeId":"bad-http","topicId":"x","title":"no","audioUrl":"http://cdn.example/c.mp3","durationSeconds":60,"date":"2026-11-28"},
        {"episodeId":"","topicId":"x","title":"no id","audioUrl":"https://cdn.example/d.mp3"},
        {"episodeId":"ai-ml-2026-11-28-ca","topicId":"ai-ml","title":"dup","audioUrl":"https://cdn.example/e.mp3"},
        {"episodeId":"js","topicId":"x","title":"no","audioUrl":"javascript:alert(1)"}]}}"""

    @Test fun playlistKeepsOnlyPlayableHttpsItemsInOrder() {
        val items = StationPlaylist.parse(playlist)!!
        assertEquals(listOf("world-update-2026-11-28-ca", "ai-ml-2026-11-28-ca"), items.map { it.episodeId })
        assertEquals(181, items[0].durationSeconds)
        assertNull(items[1].durationSeconds)
    }

    @Test fun playlistRejectsBadAnswers() {
        assertNull(StationPlaylist.parse(null))
        assertNull(StationPlaylist.parse("not json"))
        assertNull(StationPlaylist.parse("""{"success":false,"error":"station_unavailable"}"""))
        assertEquals(emptyList<PlaylistItem>(), StationPlaylist.parse("""{"success":true,"data":{"code":"ca","items":[]}}"""))
    }

    @Test fun stationCodesAreValidatedBeforeTheyGoIntoAnAddress() {
        for (ok in listOf("ca", "no", "fil")) assertTrue(ok, StationPlaylist.isValidCode(ok))
        for (bad in listOf("", "c", "CA", "../x", "ca/../x", "ca?x=1", "abcd", "c1")) assertFalse(bad, StationPlaylist.isValidCode(bad))
    }

    @Test fun playingAnItemQueuesTheOnesAfterItInOrder() {
        val items = StationPlaylist.parse(playlist)!!
        assertEquals(listOf("ai-ml-2026-11-28-ca"), items.queueAfter(0).map { it.id })
        assertEquals(emptyList<String>(), items.queueAfter(1).map { it.id })
        val q = items.queueAfter(0).single()
        assertEquals("https://cdn.example/b.mp3", q.audioUrl)
        assertEquals("ai-ml", q.topicId)
        assertNotNull(q.title)
    }
}
