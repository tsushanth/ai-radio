package com.kreativekoala.audexa.service

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.kreativekoala.audexa.BuildConfig
import com.kreativekoala.audexa.MainActivity
import com.kreativekoala.audexa.R
import com.kreativekoala.audexa.data.local.PreferencesManager
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.Calendar
import java.util.TimeZone
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class NotificationService @Inject constructor(
    @ApplicationContext private val context: Context,
    private val preferencesManager: PreferencesManager
) {
    companion object {
        private const val TAG = "NotificationService"
        const val CHANNEL_ID_DAILY_BRIEF = "daily_brief_channel"
        const val CHANNEL_NAME_DAILY_BRIEF = "Daily Brief"
        const val NOTIFICATION_ID_DAILY_REMINDER = 1001
        private const val DAILY_REMINDER_REQUEST_CODE = 2001
        // Radio-topic reminders ("Cricket Updates is playing on Audexa Radio")
        // get their own channel so users can silence them independently of
        // the daily brief reminder.
        const val CHANNEL_ID_RADIO_TOPIC = "radio_topic_channel"
        // Base notification ID — derive per-topic IDs from a hash so a fresh
        // notification for the same topic replaces any stale one.
        private const val RADIO_TOPIC_NOTIFICATION_BASE = 3000
        const val INTENT_ACTION_OPEN_LIVE_RADIO = "com.kreativekoala.audexa.OPEN_LIVE_RADIO"
    }

    private val okHttpClient = OkHttpClient.Builder().build()

    /**
     * Create notification channels (required for Android O+)
     */
    fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val notificationManager = context.getSystemService(NotificationManager::class.java)

            val brief = NotificationChannel(
                CHANNEL_ID_DAILY_BRIEF,
                context.getString(R.string.daily_brief),
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = context.getString(R.string.daily_brief_channel_description)
                enableVibration(true)
                setShowBadge(true)
            }
            notificationManager.createNotificationChannel(brief)

            // Separate channel so users can mute radio-topic reminders without
            // killing the daily-brief alert.
            val radio = NotificationChannel(
                CHANNEL_ID_RADIO_TOPIC,
                context.getString(R.string.radio_topic_channel_name),
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = context.getString(R.string.radio_topic_channel_description)
                enableVibration(true)
                setShowBadge(true)
            }
            notificationManager.createNotificationChannel(radio)

            Log.d(TAG, "Notification channels created: $CHANNEL_ID_DAILY_BRIEF, $CHANNEL_ID_RADIO_TOPIC")
        }
    }

    /**
     * Check if notification permission is granted (Android 13+)
     */
    fun hasNotificationPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    /**
     * Schedule daily notification at the specified time
     */
    suspend fun scheduleDailyNotification(hour: Int, minute: Int, timezone: String) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager

        // Create intent for the notification
        val intent = Intent(context, DailyNotificationReceiver::class.java)
        val pendingIntent = PendingIntent.getBroadcast(
            context,
            DAILY_REMINDER_REQUEST_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        // Calculate next alarm time
        val calendar = Calendar.getInstance(TimeZone.getTimeZone(timezone)).apply {
            set(Calendar.HOUR_OF_DAY, hour)
            set(Calendar.MINUTE, minute)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)

            // If time has passed today, schedule for tomorrow
            if (timeInMillis <= System.currentTimeMillis()) {
                add(Calendar.DAY_OF_YEAR, 1)
            }
        }

        // Schedule repeating alarm
        alarmManager.setRepeating(
            AlarmManager.RTC_WAKEUP,
            calendar.timeInMillis,
            AlarmManager.INTERVAL_DAY,
            pendingIntent
        )

        // Save settings locally
        preferencesManager.setBriefingTime(hour, minute)
        preferencesManager.setBriefingTimezone(timezone)
        preferencesManager.setNotificationsEnabled(true)

        Log.d(TAG, "Daily notification scheduled for $hour:$minute in $timezone")
    }

    /**
     * Cancel scheduled daily notification
     */
    suspend fun cancelDailyNotification() {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val intent = Intent(context, DailyNotificationReceiver::class.java)
        val pendingIntent = PendingIntent.getBroadcast(
            context,
            DAILY_REMINDER_REQUEST_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        alarmManager.cancel(pendingIntent)
        preferencesManager.setNotificationsEnabled(false)

        Log.d(TAG, "Daily notification cancelled")
    }

    /**
     * Show the daily briefing notification with caller-supplied copy (built by
     * BriefingManager). Uses a fixed notification id so a second post replaces
     * rather than stacks. Returns true only if the notification was posted.
     */
    fun showDailyReminderNotification(title: String, body: String): Boolean {
        if (!hasNotificationPermission()) {
            Log.w(TAG, "Notification permission not granted")
            return false
        }

        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK
            putExtra("notification_type", BriefingManager.NOTIFICATION_TYPE)
        }

        val pendingIntent = PendingIntent.getActivity(
            context,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(context, CHANNEL_ID_DAILY_BRIEF)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        return try {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID_DAILY_REMINDER, notification)
            Log.d(TAG, "Daily reminder notification shown")
            true
        } catch (e: SecurityException) {
            Log.e(TAG, "Failed to show notification: ${e.message}")
            false
        }
    }

    /** Whether a posted daily reminder is really visible: the app's notifications or just this channel can be switched off in Android. */
    fun isDailyReminderVisible(): Boolean {
        val manager = NotificationManagerCompat.from(context)
        return manager.areNotificationsEnabled() &&
            manager.getNotificationChannelCompat(CHANNEL_ID_DAILY_BRIEF)?.importance != NotificationManagerCompat.IMPORTANCE_NONE
    }

    /**
     * Fires when a bookmarked topic is about to play on the radio. Tapping
     * the notification opens MainActivity with an action that the navigation
     * layer reads and routes to LiveRadioView.
     */
    fun showRadioTopicNotification(topicId: String, topicName: String) {
        if (!hasNotificationPermission()) {
            Log.w(TAG, "Notification permission not granted; skipping radio-topic notification")
            return
        }

        val intent = Intent(context, MainActivity::class.java).apply {
            action = INTENT_ACTION_OPEN_LIVE_RADIO
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("notification_type", "radio_topic")
            putExtra("topic_id", topicId)
        }
        // Use the topic-id hash as the request code so different topics produce
        // distinct PendingIntents.
        val pendingIntent = PendingIntent.getActivity(
            context,
            topicId.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val title = context.getString(R.string.radio_topic_notification_title)
        val body = context.getString(R.string.radio_topic_notification_body, topicName)

        val notification = NotificationCompat.Builder(context, CHANNEL_ID_RADIO_TOPIC)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        val notificationId = RADIO_TOPIC_NOTIFICATION_BASE + (topicId.hashCode() and 0xFFFF)
        try {
            NotificationManagerCompat.from(context).notify(notificationId, notification)
            Log.d(TAG, "Radio topic notification shown for '$topicName' (id=$topicId)")
        } catch (e: SecurityException) {
            Log.e(TAG, "Failed to show radio topic notification: ${e.message}")
        }
    }

    /**
     * Sync notification settings with backend
     */
    suspend fun syncSettingsWithBackend(
        userId: String,
        briefingTime: String,
        timezone: String,
        enabled: Boolean,
        deviceToken: String? = null
    ) = withContext(Dispatchers.IO) {
        try {
            val language = com.kreativekoala.audexa.util.TextLanguageSource.forRequest(preferencesManager.preferredLanguage.first())
            val json = JSONObject().apply {
                put("user_id", userId)
                put("briefing_time", briefingTime)
                put("timezone", timezone)
                put("notifications_enabled", enabled)
                // Server-written push text (Daily Brief ready / failed) follows this language
                put("language", language)
                if (deviceToken != null) {
                    put("device_token", deviceToken)
                    put("platform", "android")
                }
            }

            val request = Request.Builder()
                .url("${BuildConfig.API_BASE_URL}/notifications/settings")
                .post(json.toString().toRequestBody("application/json".toMediaType()))
                .build()

            okHttpClient.newCall(request).execute().use { response ->
                if (response.isSuccessful) {
                    Log.d(TAG, "Notification settings synced with backend: $briefingTime $timezone")
                } else {
                    Log.w(TAG, "Backend returned status ${response.code} for notification settings")
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed to sync notification settings with backend: ${e.message}")
        }
    }

    /**
     * Register device token with backend
     */
    suspend fun registerTokenWithBackend(userId: String, token: String) = withContext(Dispatchers.IO) {
        try {
            val language = com.kreativekoala.audexa.util.TextLanguageSource.forRequest(preferencesManager.preferredLanguage.first())
            val json = JSONObject().apply {
                put("user_id", userId)
                put("device_token", token)
                put("platform", "android")
                // Server-written push text (Daily Brief ready / failed) follows this language
                put("language", language)
            }

            val request = Request.Builder()
                .url("${BuildConfig.API_BASE_URL}/notifications/register")
                .post(json.toString().toRequestBody("application/json".toMediaType()))
                .build()

            okHttpClient.newCall(request).execute().use { response ->
                if (response.isSuccessful) {
                    preferencesManager.setFcmToken(token)
                    Log.d(TAG, "Device token registered with backend for user: $userId")
                } else {
                    Log.w(TAG, "Backend returned status ${response.code} for token registration")
                }
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed to register token with backend: ${e.message}")
        }
    }

    /**
     * Restore scheduled notification on app launch if it was enabled
     */
    suspend fun restoreScheduledNotificationIfNeeded() {
        val settings = preferencesManager.getNotificationSettingsSync()

        if (!settings.enabled) {
            Log.d(TAG, "Notifications disabled, not restoring")
            return
        }

        if (!hasNotificationPermission()) {
            Log.w(TAG, "Notification permission not granted, cannot restore")
            return
        }

        scheduleDailyNotification(settings.hour, settings.minute, settings.timezone)
        Log.d(TAG, "Restored daily notification schedule")
        syncLanguageIfChanged(settings.hour, settings.minute, settings.timezone)
    }

    /** The language the backend last got in this process; null until the first sync. */
    @Volatile
    private var lastSyncedLanguage: String? = null

    /**
     * Tell the backend the current listening language, so the server-written Daily Brief push is in it. Runs from the launch-time
     * restore, so a language change in Settings reaches the server on the next launch without a new settings screen. Skipped when
     * nobody is signed in or the language was already sent by this process.
     */
    private suspend fun syncLanguageIfChanged(hour: Int, minute: Int, timezone: String) {
        val language = com.kreativekoala.audexa.util.TextLanguageSource.forRequest(preferencesManager.preferredLanguage.first())
        if (language == lastSyncedLanguage) return
        val userId = preferencesManager.userEmail.first()
        if (userId.isNullOrEmpty()) return
        lastSyncedLanguage = language
        val briefingTime = String.format(java.util.Locale.US, "%02d:%02d", hour, minute)
        syncSettingsWithBackend(userId, briefingTime, timezone, true, preferencesManager.fcmToken.first())
    }

    /**
     * Update notification settings (local + backend)
     */
    suspend fun updateSettings(
        hour: Int,
        minute: Int,
        timezone: String,
        enabled: Boolean
    ) {
        if (enabled) {
            scheduleDailyNotification(hour, minute, timezone)
        } else {
            cancelDailyNotification()
        }

        // Sync with backend
        val userId = preferencesManager.userEmail.first()
        if (!userId.isNullOrEmpty()) {
            val briefingTime = String.format(java.util.Locale.US, "%02d:%02d", hour, minute)
            val token = preferencesManager.fcmToken.first()
            syncSettingsWithBackend(userId, briefingTime, timezone, enabled, token)
        }
    }
}
