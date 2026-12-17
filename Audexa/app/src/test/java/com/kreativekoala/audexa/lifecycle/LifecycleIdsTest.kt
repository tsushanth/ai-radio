package com.kreativekoala.audexa.lifecycle

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class LifecycleIdsTest {
    @Test fun everyScreenOfTheNavGraphHasAnIdSoNewScreensForceAnUpdateOfTheList() {
        val file = listOf(
            "src/main/java/com/kreativekoala/audexa/ui/navigation/NavGraph.kt",
            "app/src/main/java/com/kreativekoala/audexa/ui/navigation/NavGraph.kt",
            "Audexa/app/src/main/java/com/kreativekoala/audexa/ui/navigation/NavGraph.kt",
        ).map(::File).first { it.exists() }
        val routes = Regex(":\\s*Screen\\(\"([^\"]+)\"\\)").findAll(file.readText()).map { it.groupValues[1] }.toList()
        assertTrue("found ${routes.size} routes", routes.size >= 16)
        val missing = routes.filter { LifecycleIds.screenOf(it) == null }
        assertTrue("screens without a lifecycle id: $missing", missing.isEmpty())
        assertEquals(LifecycleIds.SCREENS, routes.map { it.substringBefore('/') }.toSet())
    }

    @Test fun routeArgumentsNeverSurvive() {
        assertEquals("topic", LifecycleIds.screenOf("topic/%7B%22id%22%3A%22secret%22%7D"))
        assertEquals("live_radio", LifecycleIds.screenOf("live_radio/{streamUrl}/{stationName}"))
        assertNull(LifecycleIds.screenOf("topic?x=1".replace("topic", "unknown")))
        assertNull(LifecycleIds.screenOf(null))
        assertNull(LifecycleIds.screenOf(""))
    }

    @Test fun playbackErrorsMapToTheFixedVocabulary() {
        assertEquals("stream_network", LifecycleIds.Errors.playback("stream", "ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT"))
        assertEquals("stream_other", LifecycleIds.Errors.playback("stream", "ERROR_CODE_IO_BAD_HTTP_STATUS"))
        assertEquals("episode_network", LifecycleIds.Errors.playback("episode", "ERROR_CODE_IO_UNSPECIFIED"))
        assertEquals("episode_other", LifecycleIds.Errors.playback("episode", "ERROR_CODE_DECODING_FAILED"))
        for (src in listOf("stream", "episode")) for (code in listOf("ERROR_CODE_IO_UNSPECIFIED", "whatever https://x.y/z", "")) {
            assertTrue(LifecycleIds.Errors.playback(src, code) in LifecycleIds.Errors.ALL)
        }
    }

    @Test fun everyIdFitsTheServersCharacterRules() {
        val ok = Regex("^[a-z0-9_.-]{1,32}$")
        (LifecycleIds.SCREENS + LifecycleIds.Errors.ALL).forEach { assertTrue(it, ok.matches(it)) }
    }
}
