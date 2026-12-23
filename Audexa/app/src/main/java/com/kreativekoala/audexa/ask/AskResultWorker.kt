package com.kreativekoala.audexa.ask

import android.Manifest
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
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.kreativekoala.audexa.MainActivity
import com.kreativekoala.audexa.R
import dagger.hilt.EntryPoint
import dagger.hilt.InstallIn
import dagger.hilt.android.EntryPointAccessors
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import kotlinx.coroutines.delay
import java.util.concurrent.TimeUnit
import javax.inject.Inject
import javax.inject.Singleton

/**
 * "Ask the hosts" after the user leaves the Ask screen: keeps polling the same GET /api/ask/:id the screen polls (no new data leaves
 * the device), and posts one local notification when the episode is ready or could not be made.
 *
 * Bounded: stops at the end of the resumable window (PendingAsk.MAX_AGE_MS, 30 minutes from the request), each run polls for at most
 * [AskBackground.RUN_BUDGET_MS] with slow background delays, and network trouble is retried by WorkManager with exponential backoff
 * at most [AskBackground.MAX_RUNS] times. Stops at once when the request is cleared or replaced, or the Ask screen is open again.
 */
class AskResultWorker(appContext: Context, params: WorkerParameters) : CoroutineWorker(appContext, params) {

    @EntryPoint
    @InstallIn(SingletonComponent::class)
    interface Deps {
        fun askRepository(): AskRepository
        fun askPendingStore(): AskPendingStore
        fun askResultNotifier(): AskResultNotifier
    }

    override suspend fun doWork(): Result {
        val deps = EntryPointAccessors.fromApplication(applicationContext, Deps::class.java)
        val store = deps.askPendingStore()
        val id = inputData.getString(KEY_ID) ?: return Result.success()
        val runStarted = System.currentTimeMillis()
        val machine = store.get()?.takeIf { it.id == id }?.let { AskPollMachine(PollPolicy.BACKGROUND, it.startedAtMs) }
            ?: return Result.success()
        while (!isStopped) {
            // The user asked again, went back to the form, or the window ended: nothing to tell.
            val pending = store.get()?.takeIf { it.id == id } ?: return Result.success()
            if (AskScreenVisibility.visible || store.lastNotifiedId() == id) return Result.success()
            val now = System.currentTimeMillis()
            val decision = machine.onResult(deps.askRepository().fetch(id), now)
            val outcome = AskBackground.outcome(decision, pending, now, runAttemptCount)
                ?: if (now - runStarted >= AskBackground.RUN_BUDGET_MS) AskBackground.afterBudget(pending, now, runAttemptCount) else null
            when (outcome) {
                null -> delay((decision as? PollDecision.Wait)?.delayMs ?: PollPolicy.BACKGROUND.delayMs(0))
                is BackgroundOutcome.Ready -> { deps.askResultNotifier().notifyReady(outcome.episode); return Result.success() }
                is BackgroundOutcome.CouldNotMake -> { deps.askResultNotifier().notifyFailed(id, outcome.failure); return Result.success() }
                BackgroundOutcome.Retry -> return Result.retry()
                BackgroundOutcome.Stop -> return Result.success()
            }
        }
        return Result.success()
    }

    companion object {
        const val WORK_NAME = "ask_result"
        const val KEY_ID = "id"
    }
}

/** Starts and stops the background poll. */
@Singleton
class AskResultScheduler @Inject constructor(
    @ApplicationContext private val context: Context,
    private val notifier: AskResultNotifier
) {
    /** The user left the Ask screen while [id] is being made. Skipped when notifications are off: there would be nothing to show. */
    fun start(id: String) {
        if (!notifier.canNotify()) return
        val request = OneTimeWorkRequestBuilder<AskResultWorker>()
            .setInputData(workDataOf(AskResultWorker.KEY_ID to id))
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, AskBackground.RETRY_BACKOFF_MS, TimeUnit.MILLISECONDS)
            .build()
        runCatching { WorkManager.getInstance(context).enqueueUniqueWork(AskResultWorker.WORK_NAME, ExistingWorkPolicy.REPLACE, request) }
            .onFailure { Log.w(TAG, "could not schedule the ask result check: ${it.message}") }
    }

    /** The Ask screen is showing again (it polls itself), or the request was dropped. */
    fun cancel() {
        runCatching { WorkManager.getInstance(context).cancelUniqueWork(AskResultWorker.WORK_NAME) }
    }

    private companion object {
        const val TAG = "AskResultScheduler"
    }
}

/** Posts the one "ready" / "could not make it" notification for a request, in the app language. */
@Singleton
class AskResultNotifier @Inject constructor(
    @ApplicationContext private val context: Context,
    private val store: AskPendingStore
) {
    /** POST_NOTIFICATIONS granted (Android 13+) and the app's notifications switched on. The app never asks for it here. */
    fun canNotify(): Boolean {
        val granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        return granted && NotificationManagerCompat.from(context).areNotificationsEnabled()
    }

    fun notifyReady(episode: AskEpisode) {
        val title = context.getString(R.string.ask_notify_ready, episode.title ?: context.getString(R.string.ask_title))
        post(episode.id, title, episode.description)
    }

    fun notifyFailed(id: String, failure: AskFailure) {
        post(id, context.getString(R.string.ask_notify_failed), AskReasonStrings.text(context, failure))
    }

    private fun post(id: String, title: String, body: String?) {
        if (!AskBackground.shouldNotify(id, store.lastNotifiedId(), AskScreenVisibility.visible, canNotify())) return
        if (!store.claimResult(id)) return // another caller got there first
        ensureChannel()
        // Opens the Ask screen, which resumes the saved request and shows the episode (or the reason it could not be made).
        val intent = Intent(context, MainActivity::class.java).apply {
            action = ACTION_OPEN_ASK
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("notification_type", NOTIFICATION_TYPE)
        }
        val tap = PendingIntent.getActivity(context, NOTIFICATION_ID, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle(title)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(tap)
        if (!body.isNullOrBlank()) builder.setContentText(body).setStyle(NotificationCompat.BigTextStyle().bigText(body))
        try {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, builder.build())
        } catch (e: SecurityException) {
            Log.w(TAG, "ask result notification not shown: ${e.message}")
        }
    }

    /** Its own channel, so it can be muted without muting the Daily Brief. Re-created each time so the name follows the app language. */
    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val channel = NotificationChannel(CHANNEL_ID, context.getString(R.string.ask_title), NotificationManager.IMPORTANCE_DEFAULT)
        context.getSystemService(NotificationManager::class.java)?.createNotificationChannel(channel)
    }

    companion object {
        private const val TAG = "AskResultNotifier"
        const val CHANNEL_ID = "ask_result_channel"
        const val NOTIFICATION_ID = 4001
        const val NOTIFICATION_TYPE = "ask_result"
        const val ACTION_OPEN_ASK = "com.kreativekoala.audexa.OPEN_ASK"
    }
}
