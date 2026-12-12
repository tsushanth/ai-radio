package com.kreativekoala.audexa.ui.profile

import com.kreativekoala.audexa.BuildConfig
import org.junit.Assert.assertEquals
import org.junit.Test

class AppVersionLabelTest {
    @Test
    fun defaultLabelComesFromBuildConfig() {
        assertEquals(
            "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})",
            appVersionLabel()
        )
    }

    @Test
    fun formatsNameAndCode() {
        assertEquals("12.14.2 (59)", appVersionLabel("12.14.2", 59))
    }
}
