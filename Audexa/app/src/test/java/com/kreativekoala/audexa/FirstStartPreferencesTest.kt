package com.kreativekoala.audexa

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.kreativekoala.audexa.analytics.Analytics
import com.kreativekoala.audexa.data.local.PreferencesManager
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** One test on purpose: the preferences file is a process-wide singleton, so the steps run in order on the same file. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class FirstStartPreferencesTest {
    private val before = Analytics.preferredLanguage
    @After fun restore() { Analytics.preferredLanguage = before }

    @Test fun freshInstallDefaultsAndSavedChoices() = runBlocking {
        val prefs = PreferencesManager(ApplicationProvider.getApplicationContext())
        assertEquals("en", prefs.preferredLanguage.first())

        // The linked-accounts screen and the Gmail link request both read this flag.
        assertEquals(false, prefs.calendarEnabled.first())
        prefs.setCalendarEnabled(true)
        assertEquals(true, prefs.calendarEnabled.first())
        prefs.setCalendarEnabled(false)
        assertEquals(false, prefs.calendarEnabled.first())

        val account = "reader@example.test"
        assertEquals(true, prefs.checkLinkIdentity(false, account))
        prefs.saveCalendarLink(account)
        assertEquals(true, prefs.checkLinkIdentity(true, account.uppercase()))
        assertEquals(false, prefs.checkLinkIdentity(true, "other@example.test"))
        assertEquals(false, prefs.hasLinkedGoogle.first())
        assertEquals(true, prefs.calendarEnabled.first())
        assertEquals(account, prefs.linkedEmail.first())
        prefs.setLinkedAccount(true, account, "google")
        assertEquals(true, prefs.hasLinkedGoogle.first())
        assertEquals(true, prefs.calendarEnabled.first())
        prefs.setCalendarEnabled(false)
        assertEquals(true, prefs.hasLinkedGoogle.first())
        prefs.saveCalendarLink(account)
        assertEquals(true, prefs.hasLinkedGoogle.first())
        assertEquals(true, prefs.calendarEnabled.first())
        prefs.setLinkedAccount(false)
        assertEquals(false, prefs.hasLinkedGoogle.first())
        assertEquals(true, prefs.calendarEnabled.first())

        prefs.savePhoneLanguageIfNoneChosen("fr-FR")
        assertEquals("en", prefs.preferredLanguage.first())

        prefs.savePhoneLanguageIfNoneChosen("es-MX")
        assertEquals("es", prefs.preferredLanguage.first())
        assertEquals("es", Analytics.preferredLanguage)

        // signing in again on a phone that is now German, after the listener picked English
        prefs.setPreferredLanguage("en")
        prefs.savePhoneLanguageIfNoneChosen("de-DE")
        assertEquals("en", prefs.preferredLanguage.first())
    }
}
