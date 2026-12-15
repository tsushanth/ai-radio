package com.kreativekoala.audexa.analytics

import android.content.Context
import android.os.Build
import android.provider.Settings
import com.kreativekoala.audexa.BuildConfig
import com.kreativekoala.audexa.util.LiveShare
import java.net.URI

/** The parts of [Build] that tell an emulator or a robot from a phone. */
data class DeviceIdentity(
    val sdk: Int, val model: String, val buildId: String, val fingerprint: String, val hardware: String, val product: String
)

/**
 * Whether this is a test device. Its events carry `test_device: true`, so the server leaves the whole install out of every
 * summary. Nothing about the device itself is sent. When in doubt the answer is no: a listener must never be dropped.
 */
object TestDevice {
    fun detect(context: Context): Boolean =
        BuildConfig.DEBUG || inTestLab(context) || isAutomated(
            DeviceIdentity(
                Build.VERSION.SDK_INT, Build.MODEL.orEmpty(), Build.ID.orEmpty(), Build.FINGERPRINT.orEmpty(),
                Build.HARDWARE.orEmpty(), Build.PRODUCT.orEmpty()
            )
        )

    /** Firebase Test Lab (which also runs Play pre-launch reports) sets this system setting on its devices. */
    private fun inTestLab(context: Context): Boolean =
        try { Settings.System.getString(context.contentResolver, "firebase.test.lab") == "true" } catch (_: Exception) { false }

    internal fun isAutomated(d: DeviceIdentity): Boolean = isEmulator(d) || isKnownRobot(d)

    /** The Android SDK's own emulator images only. */
    private fun isEmulator(d: DeviceIdentity): Boolean =
        d.hardware == "goldfish" || d.hardware == "ranchu" ||
            d.model.startsWith("sdk_gphone") || d.model.startsWith("Android SDK built for") ||
            d.product.startsWith("sdk_gphone") || d.fingerprint.startsWith("generic/")

    /**
     * Two device identities that run the app minutes after each upload to Google Play (radio server log, 26 Nov to 15 Dec 2026).
     * Neither exists as a phone: "OnePlus8Pro" is not a retail model name and the build is Android 10 while the system says 11;
     * the Galaxy S24 Ultra never ran Android 12, and that build is Android 14. The whole combination has to match.
     */
    private fun isKnownRobot(d: DeviceIdentity): Boolean =
        (d.model == "OnePlus8Pro" && d.buildId == "QKR1.191246.002" && d.sdk == 30) ||
            (d.model == "SM-S928B" && d.buildId.startsWith("UP1A.") && d.sdk in 31..32)

    /**
     * The owner's switch for a real phone, the same as on the web: opening https://audexa.app/live?test_device=1 marks it,
     * ?test_device=0 clears it. Null for every other link.
     */
    fun markFromLink(url: String?): Boolean? {
        if (LiveShare.parseLiveLink(url) == null) return null
        return when (URI(url!!).rawQuery?.split('&')?.firstOrNull { it.startsWith("test_device=") }) {
            "test_device=1" -> true
            "test_device=0" -> false
            else -> null
        }
    }
}
