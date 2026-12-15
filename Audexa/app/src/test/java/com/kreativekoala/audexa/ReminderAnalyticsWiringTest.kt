package com.kreativekoala.audexa

import android.app.Activity
import android.app.Application
import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.kreativekoala.audexa.analytics.Analytics
import com.kreativekoala.audexa.analytics.ReminderEvents
import com.kreativekoala.audexa.data.local.PreferencesManager
import com.kreativekoala.audexa.service.NotificationService
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

/** sdk 33 on purpose: Analytics is a process-wide singleton and no other test uses this sandbox. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33], application = Application::class)
class ReminderAnalyticsWiringTest {
    private val app: Application get() = ApplicationProvider.getApplicationContext()

    private fun names(body: JsonObject) = body["events"]!!.jsonArray.map { it.jsonObject["name"]!!.jsonPrimitive.content }

    /** Reads one POST, records it, then answers 202. */
    private fun answerOne(socket: Socket, bodies: MutableList<JsonObject>) {
        val input = socket.getInputStream()
        val head = StringBuilder()
        while (!head.endsWith("\r\n\r\n")) head.append(input.read().toChar())
        val length = Regex("(?i)content-length: (\\d+)").find(head)!!.groupValues[1].toInt()
        bodies.add(Json.parseToJsonElement(input.readNBytes(length).decodeToString()).jsonObject)
        socket.getOutputStream().write("HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
    }

    @Test fun reminderIsSentWithoutAScreenAndIsNotAnAppOpen() {
        val bodies = CopyOnWriteArrayList<JsonObject>()
        val server = ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"))
        thread(isDaemon = true) {
            while (!server.isClosed) try { server.accept().use { answerOne(it, bodies) } } catch (_: IOException) {}
        }
        try {
            Analytics.init(app, "http://127.0.0.1:${server.localPort}/api", "1.0")
            // What the alarm does: the process starts, no activity.
            ReminderEvents.shown()
            Analytics.sendNow()
            assertEquals(listOf("reminder_shown"), names(bodies.single()))
            assertTrue("a debug build is a test device", bodies.single()["test_device"]!!.jsonPrimitive.boolean)

            val screen = Robolectric.buildActivity(Activity::class.java).create().start()
            Analytics.sendNow()
            assertEquals(listOf("app_open"), names(bodies.last()))
            // A rotation stops and starts the activity: not another visit.
            screen.stop().start()
            Analytics.sendNow()
            assertEquals(1, bodies.flatMap { names(it) }.count { it == "app_open" })
        } finally {
            server.close()
        }
    }

    @Test fun theOwnersLinkIsRemembered() {
        val prefs = app.getSharedPreferences("audexa_analytics", Context.MODE_PRIVATE)
        Analytics.markTestDevice(app, "https://audexa.app/live?lang=en")
        assertFalse(prefs.contains("test_device"))
        Analytics.markTestDevice(app, "https://audexa.app/live?test_device=1")
        Analytics.markTestDevice(app, "https://audexa.app/live")
        assertTrue(prefs.getBoolean("test_device", false))
        Analytics.markTestDevice(app, "https://audexa.app/live?test_device=0")
        assertFalse(prefs.getBoolean("test_device", true))
    }

    @Test fun aReminderIsOnlyVisibleWhenAndroidShowsIt() {
        val service = NotificationService(app, PreferencesManager(app))
        val manager = app.getSystemService(NotificationManager::class.java)
        service.createNotificationChannels()
        assertTrue(service.isDailyReminderVisible())
        shadowOf(manager).setNotificationsEnabled(false)
        assertFalse(service.isDailyReminderVisible())
        shadowOf(manager).setNotificationsEnabled(true)
        manager.deleteNotificationChannel(NotificationService.CHANNEL_ID_DAILY_BRIEF)
        manager.createNotificationChannel(
            android.app.NotificationChannel(NotificationService.CHANNEL_ID_DAILY_BRIEF, "x", NotificationManager.IMPORTANCE_NONE)
        )
        assertFalse(service.isDailyReminderVisible())
    }
}
