package com.kreativekoala.audexa

import com.kreativekoala.audexa.ui.profile.versionLabel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class VersionLabelTest {
    @Test fun showsTheBuildVersionName() {
        assertEquals(BuildConfig.VERSION_NAME, versionLabel())
    }

    @Test fun isNotTheOldHardcodedPlaceholder() {
        assertNotEquals("1.0.0", versionLabel())
        assertTrue(versionLabel().matches(Regex("""\d+\.\d+\.\d+.*""")))
    }

    @Test fun trimsAndFallsBackWhenMissing() {
        assertEquals("12.14.3", versionLabel(" 12.14.3 "))
        assertEquals("-", versionLabel(null))
        assertEquals("-", versionLabel("  "))
    }
}
