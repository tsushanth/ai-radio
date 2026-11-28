package com.kreativekoala.audexa.data.repository

import com.kreativekoala.audexa.data.local.PreferencesManager
import com.kreativekoala.audexa.data.model.LanguageInterestSync
import com.kreativekoala.audexa.data.model.SendOutcome
import com.kreativekoala.audexa.data.model.SupportedLanguage
import com.kreativekoala.audexa.data.remote.ApiService
import com.kreativekoala.audexa.data.remote.SupabaseSessionTokens
import com.kreativekoala.audexa.service.NotificationService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Tells the backend that a listener asked for a language that has no podcasts yet, and remembers a "tell me when it is available" on
 * the phone so the app can say so when the language goes live. Never throws. The sending and queueing rules are in [LanguageInterestSync].
 */
@Singleton
class LanguageInterestRepository @Inject constructor(
    private val api: ApiService,
    private val preferences: PreferencesManager,
    private val sessionTokens: SupabaseSessionTokens,
    private val notifications: NotificationService,
) {
    private val sync = LanguageInterestSync(
        hasSessionToken = { withContext(Dispatchers.IO) { sessionTokens.currentToken() != null } },
        installId = { preferences.getOrCreateBriefingInstallId() },
        post = { request -> api.postLanguageInterest(request).also { it.errorBody()?.close() }.code() },
        loadPending = { preferences.languageInterestPending() },
        savePending = { preferences.setLanguageInterestPending(it) },
        analyticsEnabled = { com.kreativekoala.audexa.analytics.Analytics.isEnabled() },
    )

    /** A plain pick: analytics only (notify = false). */
    suspend fun recordPick(language: SupportedLanguage): SendOutcome = runCatching { sync.record(language, notify = false) }.getOrDefault(SendOutcome.RETRY_LATER)

    /** "Tell me when it is available": remembered on the phone first (so the card works offline), then sent (notify = true). */
    suspend fun optIn(language: SupportedLanguage): SendOutcome {
        runCatching { preferences.addLanguageInterestOptIn(language.code) }
        return runCatching { sync.record(language, notify = true) }.getOrDefault(SendOutcome.RETRY_LATER)
    }

    /** Sends what could not be sent earlier. Called at app start. */
    suspend fun flushPending() {
        runCatching { sync.flush() }
    }

    /** True when the device has a push token that the existing registration path can use. */
    suspend fun pushTokenAvailable(): Boolean = !preferences.fcmToken.first().isNullOrBlank()

    /**
     * The existing push registration path ([NotificationService.registerTokenWithBackend]), used only for a signed-in listener who has a
     * token. The app has no push SDK today, so there is no token yet and this does nothing until one exists.
     */
    suspend fun registerPushIfPossible() {
        val token = preferences.fcmToken.first()?.takeIf { it.isNotBlank() } ?: return
        val user = preferences.userEmail.first()?.takeIf { it.isNotBlank() } ?: return
        runCatching { notifications.registerTokenWithBackend(user, token) }
    }

    fun hasNotificationPermission(): Boolean = notifications.hasNotificationPermission()
}
