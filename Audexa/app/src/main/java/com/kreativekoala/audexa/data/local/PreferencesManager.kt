package com.kreativekoala.audexa.data.local

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.*
import androidx.datastore.preferences.preferencesDataStore
import com.kreativekoala.audexa.data.model.ContentLanguage
import com.kreativekoala.audexa.data.model.RadioStations
import com.kreativekoala.audexa.data.model.RemoteLanguages
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import javax.inject.Inject
import javax.inject.Singleton

private val Context.dataStore: DataStore<Preferences> by preferencesDataStore(name = "audexa_preferences")

@Singleton
class PreferencesManager @Inject constructor(
    @ApplicationContext private val context: Context
) {
    private val dataStore = context.dataStore

    // Keys
    private object Keys {
        val IS_LOGGED_IN = booleanPreferencesKey("is_logged_in")
        val USER_ID = stringPreferencesKey("user_id")
        val USER_EMAIL = stringPreferencesKey("user_email")
        val USER_NAME = stringPreferencesKey("user_name")
        val ACCESS_TOKEN = stringPreferencesKey("access_token")
        val HAS_LINKED_GOOGLE = booleanPreferencesKey("has_linked_google")
        val LINKED_EMAIL = stringPreferencesKey("linked_email")
        val LINKED_PROVIDER = stringPreferencesKey("linked_provider")
        val HAS_COMPLETED_ONBOARDING = booleanPreferencesKey("has_completed_onboarding")
        val BOOKMARKED_TOPICS = stringSetPreferencesKey("bookmarked_topics")
        val HIDDEN_TOPICS = stringSetPreferencesKey("hidden_topics")
        val PREFERRED_LANGUAGE = stringPreferencesKey("preferred_language")
        // Last list of server-enabled podcast languages ("cs:b,nl:b"), so a saved language survives app start before the network answers.
        val REMOTE_LANGUAGES = stringPreferencesKey("remote_podcast_languages")
        // "ko:1,zh:0": language-interest requests not sent yet (LanguageInterestRules.encode); who asks is worked out when they are sent
        val LANGUAGE_INTEREST_PENDING = stringPreferencesKey("language_interest_pending")
        // Languages the listener asked to hear about ("Tell me when it is available"), until the "now available" card was answered
        val LANGUAGE_INTEREST_OPTIN = stringPreferencesKey("language_interest_optin")
        // Radio stations the server offered at the last successful load (RadioStations.encode)
        val RADIO_STATIONS = stringPreferencesKey("remote_radio_stations")
        // Interface languages the user declined in the onboarding offer "Show the app in <language> too?" (tags, comma separated).
        val UI_LANGUAGE_OFFER_DECLINED = stringPreferencesKey("ui_language_offer_declined")
        // Set once when an unsupported saved content language was replaced at launch; read and cleared by takeLanguageFallbackNotice().
        val LANGUAGE_FALLBACK_FROM = stringPreferencesKey("language_fallback_from")
        val SELECTED_TOPICS = stringSetPreferencesKey("selected_topics")
        val APP_THEME = stringPreferencesKey("app_theme")
        val EMAIL_ENABLED = booleanPreferencesKey("email_enabled")
        val CALENDAR_ENABLED = booleanPreferencesKey("calendar_enabled")
        val VOICE_HOST1 = stringPreferencesKey("voice_host1")
        val VOICE_HOST2 = stringPreferencesKey("voice_host2")

        // Cached episode for today (to avoid regeneration)
        val CACHED_EPISODE_ID = stringPreferencesKey("cached_episode_id")
        val CACHED_EPISODE_AUDIO_URL = stringPreferencesKey("cached_episode_audio_url")
        val CACHED_EPISODE_DURATION = intPreferencesKey("cached_episode_duration")
        val CACHED_EPISODE_DATE = stringPreferencesKey("cached_episode_date")

        // Notification settings
        val NOTIFICATIONS_ENABLED = booleanPreferencesKey("notifications_enabled")
        val BRIEFING_TIME_HOUR = intPreferencesKey("briefing_time_hour")
        val BRIEFING_TIME_MINUTE = intPreferencesKey("briefing_time_minute")
        val BRIEFING_TIMEZONE = stringPreferencesKey("briefing_timezone")
        val FCM_TOKEN = stringPreferencesKey("fcm_token")
        val INCLUDE_TOPIC_UPDATES = booleanPreferencesKey("include_topic_updates")

        // Radio languages (comma-separated codes, e.g. "en,es,hi")
        val RADIO_LANGUAGES = stringPreferencesKey("radio_languages")

        // Subscription
        val IS_SUBSCRIBED = booleanPreferencesKey("is_subscribed")

        // App open tracking (for paywall gate)
        val APP_OPEN_COUNT = intPreferencesKey("app_open_count")

        // Playback
        val PLAYBACK_SPEED = floatPreferencesKey("playback_speed")
        val PLAYBACK_POSITIONS = stringPreferencesKey("playback_positions")
        val LISTENING_HISTORY = stringPreferencesKey("listening_history")

        // Radio topic reminders — dedupe set so a bookmarked topic that
        // rotates twice in one UTC day only notifies the user once. Entries
        // are "<YYYY-MM-DD>:<topicId>"; trimmed daily by RadioReminderManager
        // by virtue of yesterday's keys never matching today's lookups.
        val RADIO_REMINDERS_FIRED = stringSetPreferencesKey("radio_reminders_fired")

        // Morning briefing opt-in (see BriefingManager). OPT_IN_SHOWN makes the
        // post-first-play prompt a one-time ask; LAST_BRIEFING_DATE is the
        // local-date cap (max one briefing notification per day); INSTALL_ID is
        // a random anonymous id used only for funnel events.
        val BRIEFING_OPT_IN_SHOWN = booleanPreferencesKey("briefing_opt_in_shown")
        val LAST_BRIEFING_DATE = stringPreferencesKey("last_briefing_date")
        val BRIEFING_INSTALL_ID = stringPreferencesKey("briefing_install_id")
    }

    /**
     * Cached episode data for persistence
     */
    data class CachedEpisode(
        val id: String,
        val audioUrl: String,
        val durationSeconds: Int,
        val date: String  // YYYY-MM-DD format
    )

    // Auth state
    val isLoggedIn: Flow<Boolean> = dataStore.data.map { it[Keys.IS_LOGGED_IN] ?: false }
    val userId: Flow<String?> = dataStore.data.map { it[Keys.USER_ID] }
    val userEmail: Flow<String?> = dataStore.data.map { it[Keys.USER_EMAIL] }
    val userName: Flow<String?> = dataStore.data.map { it[Keys.USER_NAME] }
    val accessToken: Flow<String?> = dataStore.data.map { it[Keys.ACCESS_TOKEN] }

    // Linked accounts
    val hasLinkedGoogle: Flow<Boolean> = dataStore.data.map { it[Keys.HAS_LINKED_GOOGLE] ?: false }
    val linkedEmail: Flow<String?> = dataStore.data.map { it[Keys.LINKED_EMAIL] }
    val linkedProvider: Flow<String?> = dataStore.data.map { it[Keys.LINKED_PROVIDER] }

    // Onboarding
    val hasCompletedOnboarding: Flow<Boolean> = dataStore.data.map { 
        it[Keys.HAS_COMPLETED_ONBOARDING] ?: false 
    }

    // Topics
    val bookmarkedTopics: Flow<Set<String>> = dataStore.data.map { 
        it[Keys.BOOKMARKED_TOPICS] ?: emptySet() 
    }
    val hiddenTopics: Flow<Set<String>> = dataStore.data.map { 
        it[Keys.HIDDEN_TOPICS] ?: emptySet() 
    }
    val selectedTopics: Flow<Set<String>> = dataStore.data.map {
        it[Keys.SELECTED_TOPICS] ?: setOf("Technology", "News", "Business")
    }

    // Language
    // Always a language podcasts can be generated in (ContentLanguage), even if an older version saved ja/ko/hi/zh/tl.
    // Re-evaluated when the server's language list changes (RemoteLanguages.version).
    val preferredLanguage: Flow<String> = combine(dataStore.data, RemoteLanguages.version) { prefs, _ ->
        ContentLanguage.resolve(prefs[Keys.PREFERRED_LANGUAGE]).language.code
    }

    /** Puts the saved server language list into [RemoteLanguages] unless a fresher one is already there. Call before anything that resolves the saved language. */
    suspend fun loadRemoteLanguagesCache() {
        if (RemoteLanguages.isLoaded) return
        val saved = dataStore.data.first()[Keys.REMOTE_LANGUAGES] ?: return
        if (!RemoteLanguages.isLoaded) RemoteLanguages.update(RemoteLanguages.decode(saved))
    }

    suspend fun saveRemoteLanguagesCache(list: Collection<RemoteLanguages.Entry>) {
        dataStore.edit { it[Keys.REMOTE_LANGUAGES] = RemoteLanguages.encode(list) }
    }

    suspend fun languageInterestPending(): String? = dataStore.data.first()[Keys.LANGUAGE_INTEREST_PENDING]

    suspend fun setLanguageInterestPending(value: String) {
        dataStore.edit { it[Keys.LANGUAGE_INTEREST_PENDING] = value }
    }

    val languageInterestOptIn: Flow<Set<String>> = dataStore.data.map {
        it[Keys.LANGUAGE_INTEREST_OPTIN].orEmpty().split(',').filter { c -> c.isNotBlank() }.toSet()
    }

    suspend fun addLanguageInterestOptIn(code: String) {
        dataStore.edit { prefs ->
            val now = prefs[Keys.LANGUAGE_INTEREST_OPTIN].orEmpty().split(',').filter { it.isNotBlank() }.toSet() + code
            prefs[Keys.LANGUAGE_INTEREST_OPTIN] = now.sorted().joinToString(",")
        }
    }

    suspend fun removeLanguageInterestOptIn(code: String) {
        dataStore.edit { prefs ->
            val now = prefs[Keys.LANGUAGE_INTEREST_OPTIN].orEmpty().split(',').filter { it.isNotBlank() }.toSet() - code
            prefs[Keys.LANGUAGE_INTEREST_OPTIN] = now.sorted().joinToString(",")
        }
    }

    /** Puts the saved station list into [RadioStations] unless a fresher one is already there (works offline). */
    suspend fun loadRadioStationsCache() {
        if (RadioStations.isLoaded) return
        val saved = dataStore.data.first()[Keys.RADIO_STATIONS] ?: return
        if (!RadioStations.isLoaded) RadioStations.update(RadioStations.decode(saved))
    }

    suspend fun saveRadioStationsCache(list: Collection<RadioStations.Station>) {
        dataStore.edit { it[Keys.RADIO_STATIONS] = RadioStations.encode(list) }
    }

    // Interface language offer (onboarding): tags the user said no to, so the same offer is not shown again.
    val uiLanguageOfferDeclined: Flow<Set<String>> = dataStore.data.map {
        it[Keys.UI_LANGUAGE_OFFER_DECLINED].orEmpty().split(',').filter { t -> t.isNotBlank() }.toSet()
    }

    suspend fun addUiLanguageOfferDeclined(tag: String) {
        dataStore.edit { prefs ->
            val now = prefs[Keys.UI_LANGUAGE_OFFER_DECLINED].orEmpty().split(',').filter { it.isNotBlank() }.toSet() + tag
            prefs[Keys.UI_LANGUAGE_OFFER_DECLINED] = now.sorted().joinToString(",")
        }
    }

    /**
     * Rewrites an already saved unsupported content language (ja, ko, hi, zh, tl, ...) to the closest supported one and remembers
     * what it was, once, for [takeLanguageFallbackNotice]. Safe to call on every launch: it does nothing when the value is fine.
     */
    suspend fun migrateUnsupportedLanguage() {
        loadRemoteLanguagesCache() // a saved Czech/Dutch/... must not be reset to English just because the network has not answered yet
        dataStore.edit { prefs ->
            val m = ContentLanguage.migrationFor(prefs[Keys.PREFERRED_LANGUAGE]) ?: return@edit
            prefs[Keys.PREFERRED_LANGUAGE] = m.newCode
            prefs[Keys.LANGUAGE_FALLBACK_FROM] = m.from
        }
    }

    /** The language a migration replaced (for the one-line explanation), returned once and then cleared. */
    suspend fun takeLanguageFallbackNotice(): String? {
        var from: String? = null
        dataStore.edit { prefs ->
            from = prefs[Keys.LANGUAGE_FALLBACK_FROM]
            if (from != null) prefs.remove(Keys.LANGUAGE_FALLBACK_FROM)
        }
        return from
    }

    // Theme (system, dark, light)
    val appTheme: Flow<String> = dataStore.data.map {
        it[Keys.APP_THEME] ?: "system"
    }

    // Email/Calendar integration
    val emailEnabled: Flow<Boolean> = dataStore.data.map {
        it[Keys.EMAIL_ENABLED] ?: true  // Default to true
    }
    val calendarEnabled: Flow<Boolean> = dataStore.data.map {
        it[Keys.CALENDAR_ENABLED] ?: true  // Default to true
    }

    // Voice preferences
    val voiceHost1: Flow<String?> = dataStore.data.map {
        it[Keys.VOICE_HOST1]
    }
    val voiceHost2: Flow<String?> = dataStore.data.map {
        it[Keys.VOICE_HOST2]
    }

    // Notification preferences
    val notificationsEnabled: Flow<Boolean> = dataStore.data.map {
        it[Keys.NOTIFICATIONS_ENABLED] ?: true  // Default to true
    }
    val briefingTimeHour: Flow<Int> = dataStore.data.map {
        it[Keys.BRIEFING_TIME_HOUR] ?: 7  // Default to 7 AM
    }
    val briefingTimeMinute: Flow<Int> = dataStore.data.map {
        it[Keys.BRIEFING_TIME_MINUTE] ?: 0
    }
    val briefingTimezone: Flow<String> = dataStore.data.map {
        it[Keys.BRIEFING_TIMEZONE] ?: java.util.TimeZone.getDefault().id
    }
    val fcmToken: Flow<String?> = dataStore.data.map {
        it[Keys.FCM_TOKEN]
    }
    val includeTopicUpdates: Flow<Boolean> = dataStore.data.map {
        it[Keys.INCLUDE_TOPIC_UPDATES] ?: true  // Default to true
    }

    // Subscription (cached for offline/instant access)
    val isSubscribed: Flow<Boolean> = dataStore.data.map {
        it[Keys.IS_SUBSCRIBED] ?: false
    }

    // App open count (for paywall gate)
    val appOpenCount: Flow<Int> = dataStore.data.map {
        it[Keys.APP_OPEN_COUNT] ?: 0
    }

    suspend fun incrementAppOpenCount(): Int {
        var newCount = 0
        dataStore.edit { prefs ->
            val current = prefs[Keys.APP_OPEN_COUNT] ?: 0
            newCount = current + 1
            prefs[Keys.APP_OPEN_COUNT] = newCount
        }
        return newCount
    }

    // Radio languages. Default: English always, plus the user's podcast language when the server offers a radio station in it.
    // English-only users (and everyone before the server lists a second station) therefore see exactly what they saw before.
    // Re-evaluated when the server's station list changes (RadioStations.version).
    val radioLanguages: Flow<Set<String>> = combine(dataStore.data, RadioStations.version) { prefs, _ ->
        val stored = prefs[Keys.RADIO_LANGUAGES]
        if (stored != null) {
            stored.split(",").filter { it.isNotBlank() }.toSet()
        } else {
            com.kreativekoala.audexa.data.model.SupportedLanguage.defaultRadioCodes(prefs[Keys.PREFERRED_LANGUAGE])
        }
    }

    suspend fun setRadioLanguages(languages: Set<String>) {
        dataStore.edit { prefs ->
            prefs[Keys.RADIO_LANGUAGES] = languages.joinToString(",")
        }
    }

    suspend fun toggleRadioLanguage(code: String) {
        dataStore.edit { prefs ->
            val current = prefs[Keys.RADIO_LANGUAGES]?.split(",")?.filter { it.isNotBlank() }?.toMutableSet()
                ?: mutableSetOf("en")
            if (current.contains(code)) {
                if (current.size > 1) current.remove(code)  // Must keep at least one
            } else {
                current.add(code)
            }
            prefs[Keys.RADIO_LANGUAGES] = current.joinToString(",")
        }
    }

    // Setters
    suspend fun setLoggedIn(
        isLoggedIn: Boolean,
        userId: String? = null,
        email: String? = null,
        name: String? = null,
        token: String? = null
    ) {
        dataStore.edit { prefs ->
            prefs[Keys.IS_LOGGED_IN] = isLoggedIn
            if (userId != null) prefs[Keys.USER_ID] = userId
            if (email != null) prefs[Keys.USER_EMAIL] = email
            if (name != null) prefs[Keys.USER_NAME] = name
            if (token != null) prefs[Keys.ACCESS_TOKEN] = token
        }
    }

    suspend fun setLinkedAccount(
        hasLinked: Boolean,
        email: String? = null,
        provider: String? = null
    ) {
        dataStore.edit { prefs ->
            prefs[Keys.HAS_LINKED_GOOGLE] = hasLinked
            if (email != null) prefs[Keys.LINKED_EMAIL] = email
            if (provider != null) prefs[Keys.LINKED_PROVIDER] = provider
        }
    }

    suspend fun setOnboardingCompleted(completed: Boolean) {
        dataStore.edit { prefs ->
            prefs[Keys.HAS_COMPLETED_ONBOARDING] = completed
        }
    }

    suspend fun setBookmarkedTopics(topics: Set<String>) {
        dataStore.edit { prefs ->
            prefs[Keys.BOOKMARKED_TOPICS] = topics
        }
    }

    /**
     * Set of "<YYYY-MM-DD>:<topicId>" tokens for which we've already armed
     * a radio-topic notification today. Read by RadioReminderManager to skip
     * duplicates within the same UTC day. Older entries are harmless — they
     * never match today's lookup keys.
     */
    val radioRemindersFiredToday: Flow<Set<String>> = dataStore.data.map {
        it[Keys.RADIO_REMINDERS_FIRED] ?: emptySet()
    }

    // ── Morning briefing opt-in / cap / anonymous install id ──────────────────

    val briefingOptInShown: Flow<Boolean> = dataStore.data.map {
        it[Keys.BRIEFING_OPT_IN_SHOWN] ?: false
    }

    suspend fun setBriefingOptInShown() {
        dataStore.edit { prefs -> prefs[Keys.BRIEFING_OPT_IN_SHOWN] = true }
    }

    suspend fun getLastBriefingDate(): String? =
        dataStore.data.map { it[Keys.LAST_BRIEFING_DATE] }.first()

    suspend fun setLastBriefingDate(date: String) {
        dataStore.edit { prefs -> prefs[Keys.LAST_BRIEFING_DATE] = date }
    }

    /** Random per-install id (not tied to the account); created on first use. */
    suspend fun getOrCreateBriefingInstallId(): String {
        var id = ""
        dataStore.edit { prefs ->
            val existing = prefs[Keys.BRIEFING_INSTALL_ID]
            id = existing ?: java.util.UUID.randomUUID().toString().also {
                prefs[Keys.BRIEFING_INSTALL_ID] = it
            }
        }
        return id
    }

    suspend fun markRadioReminderScheduled(key: String) {
        dataStore.edit { prefs ->
            val current = prefs[Keys.RADIO_REMINDERS_FIRED] ?: emptySet()
            // Keep the set bounded — drop entries older than 2 days (key format
            // is YYYY-MM-DD:...). At ~10 bookmarks × 2 days = 20 keys, plenty.
            val today = java.util.Calendar.getInstance(java.util.TimeZone.getTimeZone("UTC"))
            val yesterday = (today.clone() as java.util.Calendar).apply {
                add(java.util.Calendar.DAY_OF_MONTH, -1)
            }
            fun dateKey(c: java.util.Calendar): String = "%04d-%02d-%02d".format(java.util.Locale.US,
                c.get(java.util.Calendar.YEAR),
                c.get(java.util.Calendar.MONTH) + 1,
                c.get(java.util.Calendar.DAY_OF_MONTH),
            )
            val keepPrefixes = setOf(dateKey(today), dateKey(yesterday))
            val pruned = current.filter { entry ->
                keepPrefixes.any { entry.startsWith("$it:") }
            }.toSet()
            prefs[Keys.RADIO_REMINDERS_FIRED] = pruned + key
        }
    }

    suspend fun setHiddenTopics(topics: Set<String>) {
        dataStore.edit { prefs ->
            prefs[Keys.HIDDEN_TOPICS] = topics
        }
    }

    suspend fun setSelectedTopics(topics: Set<String>) {
        dataStore.edit { prefs ->
            prefs[Keys.SELECTED_TOPICS] = topics
        }
    }

    suspend fun setPreferredLanguage(requested: String) {
        // Never save a language podcasts cannot be generated in.
        val language = ContentLanguage.resolve(requested).language.code
        val previous = preferredLanguage.first()
        dataStore.edit { prefs ->
            prefs[Keys.PREFERRED_LANGUAGE] = language
        }
        com.kreativekoala.audexa.analytics.Analytics.preferredLanguage = language
        if (previous != language) {
            com.kreativekoala.audexa.analytics.Analytics.track(
                "language_change",
                mapOf(
                    "language" to com.kreativekoala.audexa.analytics.AnalyticsEngine.cleanLang(language),
                    "from" to com.kreativekoala.audexa.analytics.AnalyticsEngine.cleanLang(previous)
                )
            )
        }
    }

    suspend fun setAppTheme(theme: String) {
        dataStore.edit { prefs ->
            prefs[Keys.APP_THEME] = theme
        }
    }

    suspend fun setEmailEnabled(enabled: Boolean) {
        dataStore.edit { prefs ->
            prefs[Keys.EMAIL_ENABLED] = enabled
        }
    }

    suspend fun setCalendarEnabled(enabled: Boolean) {
        dataStore.edit { prefs ->
            prefs[Keys.CALENDAR_ENABLED] = enabled
        }
    }

    suspend fun setVoiceHost1(voiceId: String) {
        dataStore.edit { prefs ->
            prefs[Keys.VOICE_HOST1] = voiceId
        }
    }

    suspend fun setVoiceHost2(voiceId: String) {
        dataStore.edit { prefs ->
            prefs[Keys.VOICE_HOST2] = voiceId
        }
    }

    suspend fun clearAll() {
        dataStore.edit { it.clear() }
    }

    // Episode caching for today (to avoid regeneration)
    suspend fun getCachedEpisode(): CachedEpisode? {
        return dataStore.data.map { preferences ->
            val id = preferences[Keys.CACHED_EPISODE_ID]
            val audioUrl = preferences[Keys.CACHED_EPISODE_AUDIO_URL]
            val duration = preferences[Keys.CACHED_EPISODE_DURATION]
            val date = preferences[Keys.CACHED_EPISODE_DATE]

            if (id != null && audioUrl != null && duration != null && date != null) {
                CachedEpisode(id, audioUrl, duration, date)
            } else {
                null
            }
        }.first()
    }

    suspend fun setCachedEpisode(
        id: String,
        audioUrl: String,
        durationSeconds: Int,
        date: String
    ) {
        dataStore.edit { prefs ->
            prefs[Keys.CACHED_EPISODE_ID] = id
            prefs[Keys.CACHED_EPISODE_AUDIO_URL] = audioUrl
            prefs[Keys.CACHED_EPISODE_DURATION] = durationSeconds
            prefs[Keys.CACHED_EPISODE_DATE] = date
        }
    }

    suspend fun clearCachedEpisode() {
        dataStore.edit { prefs ->
            prefs.remove(Keys.CACHED_EPISODE_ID)
            prefs.remove(Keys.CACHED_EPISODE_AUDIO_URL)
            prefs.remove(Keys.CACHED_EPISODE_DURATION)
            prefs.remove(Keys.CACHED_EPISODE_DATE)
        }
    }

    // Notification settings
    suspend fun setNotificationsEnabled(enabled: Boolean) {
        dataStore.edit { prefs ->
            prefs[Keys.NOTIFICATIONS_ENABLED] = enabled
        }
    }

    suspend fun setBriefingTime(hour: Int, minute: Int) {
        dataStore.edit { prefs ->
            prefs[Keys.BRIEFING_TIME_HOUR] = hour
            prefs[Keys.BRIEFING_TIME_MINUTE] = minute
        }
    }

    suspend fun setBriefingTimezone(timezone: String) {
        dataStore.edit { prefs ->
            prefs[Keys.BRIEFING_TIMEZONE] = timezone
        }
    }

    suspend fun setFcmToken(token: String) {
        dataStore.edit { prefs ->
            prefs[Keys.FCM_TOKEN] = token
        }
    }

    suspend fun setIncludeTopicUpdates(enabled: Boolean) {
        dataStore.edit { prefs ->
            prefs[Keys.INCLUDE_TOPIC_UPDATES] = enabled
        }
    }

    suspend fun setSubscribed(subscribed: Boolean) {
        dataStore.edit { prefs ->
            prefs[Keys.IS_SUBSCRIBED] = subscribed
        }
    }

    suspend fun getNotificationSettingsSync(): NotificationSettings {
        return dataStore.data.map { prefs ->
            NotificationSettings(
                enabled = prefs[Keys.NOTIFICATIONS_ENABLED] ?: true,
                hour = prefs[Keys.BRIEFING_TIME_HOUR] ?: 7,
                minute = prefs[Keys.BRIEFING_TIME_MINUTE] ?: 0,
                timezone = prefs[Keys.BRIEFING_TIMEZONE] ?: java.util.TimeZone.getDefault().id,
                includeTopicUpdates = prefs[Keys.INCLUDE_TOPIC_UPDATES] ?: true
            )
        }.first()
    }

    data class NotificationSettings(
        val enabled: Boolean,
        val hour: Int,
        val minute: Int,
        val timezone: String,
        val includeTopicUpdates: Boolean
    )

    // Playback speed
    val playbackSpeed: Flow<Float> = dataStore.data.map {
        it[Keys.PLAYBACK_SPEED] ?: 1.0f
    }

    suspend fun setPlaybackSpeed(speed: Float) {
        dataStore.edit { prefs ->
            prefs[Keys.PLAYBACK_SPEED] = speed
        }
    }

    // Playback position persistence (JSON map: {"episodeId": positionMs, ...})
    suspend fun savePlaybackPosition(episodeId: String, positionMs: Long) {
        dataStore.edit { prefs ->
            val json = prefs[Keys.PLAYBACK_POSITIONS] ?: "{}"
            val positions = parsePositionsJson(json).toMutableMap()
            positions[episodeId] = positionMs
            // Keep only last 50 entries to prevent bloat
            val trimmed = if (positions.size > 50) {
                positions.entries.toList().takeLast(50).associate { it.key to it.value }
            } else {
                positions
            }
            prefs[Keys.PLAYBACK_POSITIONS] = buildPositionsJson(trimmed)
        }
    }

    suspend fun getPlaybackPosition(episodeId: String): Long {
        return dataStore.data.map { prefs ->
            val json = prefs[Keys.PLAYBACK_POSITIONS] ?: "{}"
            parsePositionsJson(json)[episodeId] ?: 0L
        }.first()
    }

    suspend fun clearPlaybackPosition(episodeId: String) {
        dataStore.edit { prefs ->
            val json = prefs[Keys.PLAYBACK_POSITIONS] ?: "{}"
            val positions = parsePositionsJson(json).toMutableMap()
            positions.remove(episodeId)
            prefs[Keys.PLAYBACK_POSITIONS] = buildPositionsJson(positions)
        }
    }

    private fun parsePositionsJson(json: String): Map<String, Long> {
        return try {
            val map = mutableMapOf<String, Long>()
            val content = json.trim().removeSurrounding("{", "}")
            if (content.isBlank()) return map
            content.split(",").forEach { entry ->
                val parts = entry.split(":")
                if (parts.size == 2) {
                    val key = parts[0].trim().removeSurrounding("\"")
                    val value = parts[1].trim().toLongOrNull()
                    if (key.isNotBlank() && value != null) {
                        map[key] = value
                    }
                }
            }
            map
        } catch (_: Exception) { emptyMap() }
    }

    private fun buildPositionsJson(map: Map<String, Long>): String {
        val entries = map.entries.joinToString(",") { "\"${it.key}\":${it.value}" }
        return "{$entries}"
    }

    // Listening history (JSON array of recent plays, max 30)
    data class ListeningHistoryEntry(
        val episodeId: String,
        val episodeTitle: String,
        val topicId: String,
        val topicName: String,
        val playedAt: Long, // epoch millis
        val durationSeconds: Int
    )

    suspend fun addListeningHistoryEntry(entry: ListeningHistoryEntry) {
        dataStore.edit { prefs ->
            val json = prefs[Keys.LISTENING_HISTORY] ?: "[]"
            val history = parseHistoryJson(json).toMutableList()
            // Remove duplicate if exists
            history.removeAll { it.episodeId == entry.episodeId }
            // Add at front (most recent)
            history.add(0, entry)
            // Keep only last 30
            val trimmed = history.take(30)
            prefs[Keys.LISTENING_HISTORY] = buildHistoryJson(trimmed)
        }
    }

    suspend fun getListeningHistory(): List<ListeningHistoryEntry> {
        return dataStore.data.map { prefs ->
            val json = prefs[Keys.LISTENING_HISTORY] ?: "[]"
            parseHistoryJson(json)
        }.first()
    }

    private fun parseHistoryJson(json: String): List<ListeningHistoryEntry> {
        return try {
            val entries = mutableListOf<ListeningHistoryEntry>()
            val content = json.trim().removeSurrounding("[", "]")
            if (content.isBlank()) return entries
            // Simple JSON array of objects parser
            var depth = 0
            var current = StringBuilder()
            for (ch in content) {
                when (ch) {
                    '{' -> { depth++; current.append(ch) }
                    '}' -> {
                        depth--; current.append(ch)
                        if (depth == 0) {
                            parseHistoryEntry(current.toString())?.let { entries.add(it) }
                            current = StringBuilder()
                        }
                    }
                    ',' -> if (depth == 0) { /* skip separator */ } else current.append(ch)
                    else -> if (depth > 0) current.append(ch)
                }
            }
            entries
        } catch (_: Exception) { emptyList() }
    }

    private fun parseHistoryEntry(json: String): ListeningHistoryEntry? {
        return try {
            val content = json.trim().removeSurrounding("{", "}")
            val fields = mutableMapOf<String, String>()
            content.split(",").forEach { pair ->
                val colonIndex = pair.indexOf(":")
                if (colonIndex > 0) {
                    val key = pair.substring(0, colonIndex).trim().removeSurrounding("\"")
                    val value = pair.substring(colonIndex + 1).trim().removeSurrounding("\"")
                    fields[key] = value
                }
            }
            ListeningHistoryEntry(
                episodeId = fields["eid"] ?: return null,
                episodeTitle = fields["et"] ?: "",
                topicId = fields["tid"] ?: "",
                topicName = fields["tn"] ?: "",
                playedAt = fields["pa"]?.toLongOrNull() ?: 0L,
                durationSeconds = fields["ds"]?.toIntOrNull() ?: 0
            )
        } catch (_: Exception) { null }
    }

    private fun buildHistoryJson(list: List<ListeningHistoryEntry>): String {
        val entries = list.joinToString(",") { e ->
            "{\"eid\":\"${e.episodeId}\",\"et\":\"${e.episodeTitle.replace("\"", "'")}\",\"tid\":\"${e.topicId}\",\"tn\":\"${e.topicName.replace("\"", "'")}\",\"pa\":${e.playedAt},\"ds\":${e.durationSeconds}}"
        }
        return "[$entries]"
    }
}
