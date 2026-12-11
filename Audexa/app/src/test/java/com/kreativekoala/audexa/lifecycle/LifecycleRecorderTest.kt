package com.kreativekoala.audexa.lifecycle

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class LifecycleRecorderTest {
    private val day = MS_PER_DAY
    private fun recorder(store: LifecycleStore = InMemoryLifecycleStore()): LifecycleRecorder {
        var n = 0
        return LifecycleRecorder(store) { "00000000-0000-4000-8000-00000000000${++n}" }
    }

    @Test fun firstSessionHasNoGapAndSetsTheInstallIdAndFirstDay() {
        val r = recorder()
        assertNull(r.onSessionStart(10 * day + 5))
        val s = r.snapshot()
        assertEquals(1, s.sessions)
        assertEquals(10L, s.firstDay)
        assertEquals(10L, s.lastActiveDay)
        assertTrue(s.installId.startsWith("00000000-0000-4000-8000-"))
    }

    @Test fun gapIsDaysSinceTheUserWasLastActive() {
        val r = recorder()
        r.onSessionStart(10 * day)
        assertEquals(0L, r.onSessionStart(10 * day + 3_600_000))
        assertEquals(20L, r.onSessionStart(30 * day))
        assertEquals(3, r.snapshot().sessions)
    }

    @Test fun listeningWithoutOpeningTheAppCountsAsActive() {
        val r = recorder()
        r.onSessionStart(10 * day)
        r.onActive(40 * day) // a month of radio through the headset button
        assertEquals(1L, r.onSessionStart(41 * day)) // not a 31 day absence
    }

    @Test fun activityNeverMovesBackwards() {
        val r = recorder()
        r.onSessionStart(10 * day)
        r.onActive(5 * day)
        assertEquals(10L, r.snapshot().lastActiveDay)
    }

    @Test fun onlyKnownScreensAndErrorsAreRemembered() {
        val r = recorder()
        r.onScreen("topic/{topicJson}")
        assertEquals("topic", r.snapshot().lastScreen)
        r.onScreen("some_new_screen/with/args")
        assertEquals("topic", r.snapshot().lastScreen)
        r.onScreen("live_radio/https://x/y/Station")
        assertEquals("live_radio", r.snapshot().lastScreen)
        r.onError("stream_network")
        assertEquals("stream_network", r.snapshot().lastError)
        r.onError("Playback failed: ERROR_CODE_IO_BAD_HTTP_STATUS for https://example.com/x")
        assertEquals("stream_network", r.snapshot().lastError)
        r.onError(null)
        assertEquals("stream_network", r.snapshot().lastError)
    }

    @Test fun heartbeatIsDueOncePerUtcDay() {
        val r = recorder()
        r.onSessionStart(10 * day)
        assertTrue(r.heartbeatDue(10 * day + 1))
        r.markHeartbeatSent(10 * day + 1)
        assertFalse(r.heartbeatDue(10 * day + day - 1))
        assertTrue(r.heartbeatDue(11 * day))
    }

    @Test fun nothingIsDueBeforeAnInstallIdExists() {
        assertFalse(recorder().heartbeatDue(10 * day))
    }

    @Test fun failuresBackOffSixTwelveThenTwentyFourHours() {
        val r = recorder()
        r.onSessionStart(10 * day)
        val t = 10 * day
        val h = 3_600_000L
        r.markHeartbeatFailed(t)
        assertFalse(r.heartbeatDue(t + 5 * h)); assertTrue(r.heartbeatDue(t + 6 * h))
        r.markHeartbeatFailed(t + 6 * h)
        assertFalse(r.heartbeatDue(t + 6 * h + 11 * h)); assertTrue(r.heartbeatDue(t + 6 * h + 12 * h))
        r.markHeartbeatFailed(t + 100 * h)
        assertFalse(r.heartbeatDue(t + 100 * h + 23 * h)); assertTrue(r.heartbeatDue(t + 100 * h + 24 * h))
        r.markHeartbeatFailed(t + 200 * h)
        assertFalse(r.heartbeatDue(t + 200 * h + 23 * h)) // stays at 24 h, never shorter
    }

    @Test fun aSuccessClearsTheBackOff() {
        val r = recorder()
        r.onSessionStart(10 * day)
        r.markHeartbeatFailed(10 * day)
        r.markHeartbeatSent(10 * day + 7 * 3_600_000L)
        assertEquals(0, r.snapshot().failures)
        assertTrue(r.heartbeatDue(11 * day))
    }

    @Test fun wipeForgetsEverythingIncludingTheInstallId() {
        val store = InMemoryLifecycleStore()
        val r = recorder(store)
        r.onSessionStart(10 * day)
        val old = r.installId()
        r.wipe()
        assertEquals(LifecycleState(), r.snapshot())
        assertEquals(LifecycleState(), store.load())
        assertNotEquals(old, r.installId()) // a later opt-in starts an unrelated id
    }

    @Test fun stateSurvivesARestartThroughTheFileStore() {
        val dir = tmp.newFolder()
        val file = java.io.File(dir, "lifecycle_v1.json")
        val a = recorder(FileLifecycleStore(file))
        a.onSessionStart(10 * day); a.onScreen("home"); a.onError("episode_load")
        val b = recorder(FileLifecycleStore(file))
        assertEquals(a.snapshot(), b.snapshot())
        FileLifecycleStore(file).clear()
        assertFalse(file.exists())
    }

    @Test fun aDamagedFileGivesAFreshStateInsteadOfACrash() {
        val file = java.io.File(tmp.newFolder(), "lifecycle_v1.json")
        file.writeText("{not json")
        assertEquals(LifecycleState(), FileLifecycleStore(file).load())
    }

    @Rule @JvmField val tmp = TemporaryFolder()
}
