package com.kreativekoala.audexa

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import android.util.Log
import com.revenuecat.purchases.LogLevel
import com.revenuecat.purchases.Purchases
import com.revenuecat.purchases.PurchasesConfiguration
import com.kreativekoala.paywallkit.manager.ExperimentManager
import com.kreativekoala.paywallkit.manager.PromoCodeManager
import com.kreativekoala.audexa.analytics.Analytics
import com.kreativekoala.audexa.analytics.ratingPromptProps
import com.kreativekoala.audexa.data.local.PreferencesManager
import dagger.hilt.android.HiltAndroidApp
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import javax.inject.Inject

@HiltAndroidApp
class AudexaApplication : Application() {

    @Inject lateinit var preferencesManager: PreferencesManager
    @Inject lateinit var remoteLanguages: com.kreativekoala.audexa.data.repository.RemoteLanguagesRepository
    @Inject lateinit var remoteStations: com.kreativekoala.audexa.data.repository.RemoteStationsRepository

    override fun onCreate() {
        super.onCreate()
        // Device facts on every lifecycle heartbeat and signal (robot filtering, owner 2026-12-25). Evaluated on the sender's thread.
        com.kreativekoala.audexa.lifecycle.LifecycleSender.extras = { com.kreativekoala.ratingkit.DeviceTags.fields(this) }
        com.kreativekoala.audexa.monitoring.FailureReporter.init(
            this, "audexa", FAILURE_REPORTER_KEY,
            runCatching { packageManager.getPackageInfo(packageName, 0).versionName }.getOrNull() ?: "unknown"
        )
        // Anonymous product analytics (first party; the user can switch it off in Profile). See docs/DATA-COLLECTION.md.
        val versionName = runCatching { packageManager.getPackageInfo(packageName, 0).versionName }.getOrNull() ?: "unknown"
        Analytics.init(this, BuildConfig.API_BASE_URL, versionName)
        // Install lifecycle record + "is something not working?" question. Inert unless an endpoint, key and the build flag are compiled in.
        com.kreativekoala.audexa.lifecycle.LifecycleReporter.init(this)
        CoroutineScope(Dispatchers.IO).launch {
            runCatching { preferencesManager.migrateUnsupportedLanguage() }
            runCatching { Analytics.preferredLanguage = preferencesManager.preferredLanguage.first() }
            // Which podcast languages the server has switched on (cs nl pl ...): the pickers read this list.
            runCatching { remoteLanguages.refresh() }
            // Which languages have a radio station (playlist stations for es, pt, de ...): Home and the radio language list read this.
            runCatching { remoteStations.refresh() }
        }
        ExperimentManager.init(this)
        PromoCodeManager.init(this)
        configureRevenueCat()
        createNotificationChannels()
        // Ratings: after one finished episode or 10 minutes of radio, never at launch, at most 3 times (RatingAsk.POLICY).
        com.kreativekoala.ratingkit.RatingKit.init(this, appId = "audexa", config = RatingAsk.POLICY)
        // Whether the review ask is ever reached: fixed step and reason codes only (see docs/DATA-COLLECTION.md).
        com.kreativekoala.ratingkit.RatingKit.setEventListener {
            Analytics.track("rating_prompt", ratingPromptProps(it.analyticsName, it.analyticsParams))
        }
        // "Update available / What's new" card from the per-app changelog feed (RatingKit-Android :whatsnew).
        com.kreativekoala.whatsnew.WhatsNew.init(
            this,
            com.kreativekoala.whatsnew.WhatsNew.Config(notificationSmallIcon = R.drawable.ic_launcher_foreground)
        )
        com.kreativekoala.whatsnew.WhatsNew.setEventListener { name, params -> Analytics.track(name, params) }
        // "Enjoying Audexa?" (RatingKit-Android :enjoy): feedback only, never decides whether Play's review card shows.
        com.kreativekoala.enjoy.Enjoy.init(this, com.kreativekoala.enjoy.Enjoy.Config(appName = "Audexa"))
        com.kreativekoala.enjoy.Enjoy.setEventListener { name, params -> Analytics.track(name, EnjoyPrompt.analyticsParams(params)) }
    }

    private fun configureRevenueCat() {
        Purchases.logLevel = if (BuildConfig.DEBUG) LogLevel.DEBUG else LogLevel.ERROR
        Purchases.configure(
            PurchasesConfiguration.Builder(this, REVENUECAT_API_KEY).build()
        )
        Purchases.sharedInstance.setAttributes(
            mapOf(
                "app_name" to "Audexa",
                "platform" to "android"
            )
        )
        Log.d("AudexaApplication", "RevenueCat configured")
    }

    private fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            // Daily Brief Channel
            val dailyBriefChannel = NotificationChannel(
                CHANNEL_ID_DAILY_BRIEF,
                getString(R.string.daily_brief),
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = getString(R.string.daily_brief_channel_description)
                enableVibration(true)
                setShowBadge(true)
            }

            val notificationManager = getSystemService(NotificationManager::class.java)
            notificationManager.createNotificationChannel(dailyBriefChannel)
        }
    }

    companion object {
        // Public ingest key from the app-failure-reporter Worker (APP_KEYS["audexa"]). Empty = reporter inert.
        private const val FAILURE_REPORTER_KEY = "0ddf06363a221d55732df23e7dab05af"
        const val CHANNEL_ID_DAILY_BRIEF = "daily_brief_channel"
        // TODO: Replace with your Google public API key from RevenueCat dashboard
        // Go to RevenueCat > Audexa project > API Keys > Google public key (goog_xxx)
        const val REVENUECAT_API_KEY = "goog_LKFhnHmKhKjfezMFzViXElCPLzg"
    }
}
