package com.kreativekoala.audexa

import com.kreativekoala.audexa.analytics.AnalyticsEngine
import com.kreativekoala.audexa.analytics.AnalyticsStore
import com.kreativekoala.audexa.analytics.AnalyticsTransport
import com.kreativekoala.audexa.analytics.DeviceIdentity
import com.kreativekoala.audexa.analytics.ReminderEvents
import com.kreativekoala.audexa.analytics.TestDevice
import com.kreativekoala.audexa.util.LiveShare
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class TestDeviceTest {
    private fun phone(sdk: Int, model: String, id: String, product: String = "x", hardware: String = "qcom") =
        DeviceIdentity(sdk, model, id, "maker/$product/$product:$sdk/$id/1:user/release-keys", hardware, product)

    @Test fun emulatorsAndTheTwoPlayRobotsAreTestDevices() {
        val robots = listOf(
            phone(30, "sdk_gphone_arm64", "RSR1.240422.006", "sdk_gphone_arm64", "ranchu"),
            phone(34, "Android SDK built for arm64", "UE1A.230829.036.A1", "sdk_phone_arm64", "ranchu"),
            phone(30, "OnePlus8Pro", "QKR1.191246.002"),
            phone(31, "SM-S928B", "UP1A.231005.007")
        )
        for (d in robots) assertTrue(d.toString(), TestDevice.isAutomated(d))
    }

    /** Models and builds seen in the radio log from phones that did play, plus the real phones the robots pretend to be. */
    @Test fun realPhonesAreNot() {
        val phones = listOf(
            phone(37, "Pixel 9 Pro", "CP4A.261205.008.B2", "caiman", "caiman"),
            phone(36, "SM-S901U", "BP2A.250605.031.A3"), phone(35, "SM-G991B", "AP3A.240905.015.A2"),
            phone(33, "SM-A325F", "TP1A.220624.014"), phone(31, "SM-A127F", "SP1A.210812.016"),
            phone(35, "ABR-NX1", "HONORABR-N31"), phone(34, "moto g53 5G", "U1TPS34.29-83-7-3-10-1-7"),
            phone(30, "M2002J9G", "RKQ1.200826.002"), phone(36, "TECNO KN3", "BP2A.250605.031.A3"),
            phone(30, "IN2023", "RP1A.201005.001", "OnePlus8Pro_EEA"), phone(29, "IN2023", "QKR1.191246.002", "OnePlus8Pro"),
            phone(34, "SM-S928B", "UP1A.231005.007"), phone(35, "SM-S928B", "AP3A.240905.015.A2")
        )
        for (d in phones) assertFalse(d.toString(), TestDevice.isAutomated(d))
    }

    @Test fun onlyTheOwnersLinkMarksOrClears() {
        assertEquals(true, TestDevice.markFromLink("https://audexa.app/live?test_device=1"))
        assertEquals(true, TestDevice.markFromLink("https://audexa.app/live?lang=en&test_device=1"))
        assertEquals(false, TestDevice.markFromLink("https://audexa.app/live?test_device=0"))
        for (link in listOf(
            null, "", "not a url", "https://audexa.app/live", LiveShare.buildShareUrl("en"),
            "https://audexa.app/live?test_device=", "https://audexa.app/live?test_device=true", "https://audexa.app/live?x_test_device=1",
            "https://evil.example/live?test_device=1", "https://audexa.app/episodes?test_device=1"
        )) assertNull(link, TestDevice.markFromLink(link))
    }

    @Test fun theFlagIsSentOnlyWhileMarked() {
        val sent = ArrayList<String>()
        val map = HashMap<String, String>()
        var marked = false
        var t = 1_000_000_000_000L
        val e = AnalyticsEngine(
            store = object : AnalyticsStore {
                override fun get(key: String) = map[key]
                override fun put(key: String, value: String) { map[key] = value }
                override fun remove(key: String) { map.remove(key) }
            },
            transport = AnalyticsTransport { sent.add(it); 202 },
            now = { t }, newId = { "00000000-0000-4000-8000-000000000001" }, appVersion = "1", testDevice = { marked }
        )
        e.track("reminder_shown"); e.flush(force = true)
        marked = true
        t += 60_000
        e.track("reminder_shown"); e.flush(force = true)
        val bodies = sent.map { Json.parseToJsonElement(it).jsonObject }
        assertFalse("test_device" in bodies[0].keys)
        assertTrue(bodies[1]["test_device"]!!.jsonPrimitive.boolean)
    }

    @Test fun reminderPermissionUsesTheServersCodes() {
        assertEquals(
            mapOf("result" to "allowed", "asked_by" to "reminder"),
            ReminderEvents.permissionProps(true, ReminderEvents.Asker.REMINDER)
        )
        assertEquals(listOf("reminder", "topic_alerts", "settings"), ReminderEvents.Asker.entries.map { it.code })
        assertEquals("denied", ReminderEvents.permissionProps(false, ReminderEvents.Asker.SETTINGS)["result"])
    }
}
