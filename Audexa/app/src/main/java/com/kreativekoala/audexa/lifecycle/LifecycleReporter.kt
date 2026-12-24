package com.kreativekoala.audexa.lifecycle

import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Resources
import android.media.AudioManager as SystemAudioManager
import android.os.Build
import android.util.Log
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import com.kreativekoala.audexa.BuildConfig
import com.kreativekoala.audexa.analytics.Analytics
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** A prompt waiting for a quiet moment. The host shows it after [FeedbackForm.delayMs] if nothing is playing, and drops it at [expiresAtMs]. */
data class PendingPrompt(val form: FeedbackForm, val requestedAtMs: Long, val expiresAtMs: Long)

/** What the UI should show next. The notice (what is sent, why, how to turn it off) always comes before any prompt. */
sealed interface LifecycleUi {
    /** [consent] = Allow / Not now (EEA, UK, Switzerland or unknown country); otherwise an informational notice with OK. */
    data class Notice(val consent: Boolean) : LifecycleUi
    data class Prompt(val pending: PendingPrompt) : LifecycleUi
}

/**
 * Entry point for the install lifecycle record: session count, last screen, last error, and a heartbeat sent at most once per
 * UTC day by WorkManager (network required, never on the main thread, never while audio is active, failures are silent and
 * back off), plus the rare "is something not working?" question.
 *
 * Does nothing at all unless [LifecycleGate] says so: https endpoint and key compiled in (empty by default), build flag on
 * (OFF by default), the Profile usage-statistics switch on (default on), and consent: a one-time informational notice that has
 * been shown (no tap needed), or, in the EEA, UK, Switzerland and wherever the country is unknown, a tap on Allow. Switching
 * usage statistics off stops the work and deletes the on-phone record. The lifecycle code never changes the app's other
 * analytics: the Profile switch was already one switch for all of it, and a "Not now" only keeps this record off.
 * Android never tells an app it is uninstalled, so "probably gone" is inferred on the server from missing heartbeats.
 */
object LifecycleReporter {
    private const val TAG = "Lifecycle"
    private const val PREFS = "lifecycle_flags"
    private const val WORK_DAILY = "lifecycle_heartbeat"
    private const val WORK_NOW = "lifecycle_heartbeat_now"
    private const val MAX_PENDING_ANSWERS = 3
    private const val MAX_RUN_ATTEMPTS = 12

    @Volatile private var appCtx: Context? = null
    @Volatile private var recorder: LifecycleRecorder? = null
    @Volatile private var feature = false
    @Volatile private var on = false
    @Volatile private var shownThisSession = false

    /** Set by the UI while audio is playing or buffering. The system's own "music is active" check is used as well. */
    @Volatile var audioBusyHint = false

    private val io = Executors.newSingleThreadExecutor { r -> Thread(r, "lifecycle").apply { isDaemon = true } }
    private val _ui = MutableStateFlow<LifecycleUi?>(null)
    val ui: StateFlow<LifecycleUi?> = _ui.asStateFlow()

    /** The record and the prompts may run (every condition of [LifecycleGate] holds). */
    val enabled: Boolean get() = on

    /** The build switch is on, whatever the user has agreed to. */
    val featureOn: Boolean get() = feature

    /** Call once from Application.onCreate, after Analytics.init. Cheap; never throws; does nothing while the feature is off. */
    fun init(context: Context) {
        val app = context.applicationContext
        if (appCtx !== app) recorder = null // a different app context (tests) must not keep writing to the old files dir
        appCtx = app
        refresh()
    }

    /** Recomputes the gate, schedules or cancels the daily work, and decides whether the notice is due. */
    fun refresh() {
        val c = appCtx ?: return
        // Default build: no endpoint or key compiled in. Nothing to decide, nothing to schedule, no files or WorkManager touched.
        if (!compiledIn()) {
            feature = false
            on = false
            return
        }
        try {
            val statsOn = Analytics.isEnabled()
            val n = notice(c)
            val restricted = isRestricted(c)
            feature = LifecycleGate.featureOn(BuildConfig.LIFECYCLE_BASE_URL, BuildConfig.LIFECYCLE_APP_KEY, debugOverride(c), BuildConfig.LIFECYCLE_DEFAULT)
            on = LifecycleGate.active(feature, statsOn, n, restricted)
            if (on) {
                prefs(c).edit().putBoolean("scheduled", true).apply()
                WorkManager.getInstance(c).enqueueUniquePeriodicWork(
                    WORK_DAILY, ExistingPeriodicWorkPolicy.KEEP,
                    // 24 h period with a 6 h flex window: the phones of one day do not all call in the same minute.
                    PeriodicWorkRequestBuilder<HeartbeatWorker>(24, TimeUnit.HOURS, 6, TimeUnit.HOURS)
                        .setConstraints(constraints()).setBackoffCriteria(BackoffPolicy.LINEAR, 15, TimeUnit.MINUTES).build()
                )
            } else if (prefs(c).getBoolean("scheduled", false)) {
                val wm = WorkManager.getInstance(c)
                wm.cancelUniqueWork(WORK_DAILY)
                wm.cancelUniqueWork(WORK_NOW)
                prefs(c).edit().putBoolean("scheduled", false).apply()
            }
            val kind = LifecycleGate.noticeToShow(feature, statsOn, n, restricted)
            val cur = _ui.value
            if (kind == NoticeKind.NONE) {
                if (cur is LifecycleUi.Notice) _ui.value = null
            } else if (cur == null || (cur is LifecycleUi.Notice && cur.consent != (kind == NoticeKind.CONSENT))) {
                _ui.value = LifecycleUi.Notice(consent = kind == NoticeKind.CONSENT)
            }
            if (!on && _ui.value is LifecycleUi.Prompt) _ui.value = null
        } catch (t: Throwable) {
            on = false
            feature = false
            Log.d(TAG, "lifecycle off: ${t.message}")
        }
    }

    private fun compiledIn() = LifecycleSender.validBase(BuildConfig.LIFECYCLE_BASE_URL) != null && BuildConfig.LIFECYCLE_APP_KEY.isNotBlank()

    // ---- notice ----

    /**
     * The informational notice is on screen (called once it is composed). Outside the restricted countries this is what starts the
     * record: it is never sent before the person could read what it is. No tap is needed. Ignored where Allow is required.
     */
    fun noticeShown() {
        val c = appCtx ?: return
        if (!feature || isRestricted(c)) return
        if (notice(c) == NoticeState.UNSET) {
            prefs(c).edit().putString("notice", NoticeState.SHOWN.name).apply()
            refresh()
        }
    }

    /** OK on the informational notice: it is not shown again. The record keeps running. */
    fun dismissNotice() {
        val c = appCtx ?: return
        if (!feature) return
        if (notice(c) != NoticeState.ACCEPTED) prefs(c).edit().putString("notice", NoticeState.DISMISSED.name).apply()
        refresh()
    }

    /** Allow on the consent notice (EEA, UK, Switzerland or unknown country). */
    fun acceptNotice() {
        val c = appCtx ?: return
        if (!feature) return
        prefs(c).edit().putString("notice", NoticeState.ACCEPTED.name).apply()
        refresh()
    }

    /**
     * Not now on the consent notice. Nothing is sent and it is not asked again until the Profile switch is turned off and on.
     * The app's other anonymous usage statistics are not touched.
     */
    fun declineNotice() {
        val c = appCtx ?: return
        if (!feature) return
        prefs(c).edit().putString("notice", NoticeState.DECLINED.name).apply()
        refresh()
    }

    /** SIM country, network country and the phone's locale region. Any restricted one wins; none at all counts as restricted. */
    private fun isRestricted(c: Context): Boolean {
        val tm = try { c.getSystemService(Context.TELEPHONY_SERVICE) as? android.telephony.TelephonyManager } catch (_: Throwable) { null }
        val sim = try { tm?.simCountryIso } catch (_: Throwable) { null }
        val net = try { tm?.networkCountryIso } catch (_: Throwable) { null }
        return RegionPolicy.restricted(sim, net, systemLocale().country)
    }

    /** The Profile usage-statistics switch changed. Turning it off removes everything this feature keeps on the phone. */
    fun onAnalyticsChanged(statsOn: Boolean) {
        val c = appCtx ?: return
        if (!compiledIn()) return
        if (!statsOn) {
            recorder?.wipe() ?: LifecycleRecorder(FileLifecycleStore(stateFile(c))).wipe()
            prefs(c).edit().remove("notice").remove("prompts").remove("pending").apply()
            _ui.value = null
        }
        refresh()
    }

    // ---- hooks ----

    /** Once per cold start of the app (MainActivity, not a rotation). Starts the "welcome back" prompt after a long absence. */
    fun onSessionStart() {
        if (!on) return
        val r = recorder() ?: return
        val now = System.currentTimeMillis()
        val daysAway = r.onSessionStart(now)
        if (r.heartbeatDue(now)) {
            // WorkManager's daily slot can be delayed for days by battery buckets; a cold start nudges one run.
            runCatching {
                WorkManager.getInstance(appCtx!!).enqueueUniqueWork(
                    WORK_NOW, ExistingWorkPolicy.KEEP,
                    OneTimeWorkRequestBuilder<HeartbeatWorker>().setConstraints(constraints()).setBackoffCriteria(BackoffPolicy.LINEAR, 15, TimeUnit.MINUTES).build()
                )
            }
        }
        if (daysAway != null && daysAway >= FeedbackForms.RETURN_AFTER_DAYS) requestPrompt(FeedbackForms.TRIGGER_RETURN)
    }

    /** Audio started: the user is active even if the screen never opened. */
    fun onActive() { if (on) recorder()?.onActive(System.currentTimeMillis()) }

    fun onScreen(route: String?) { if (on) recorder()?.onScreen(route) }

    /** A playback error the user sees. [source] is "stream" (live radio) or "episode"; [codeName] the Media3 error code name. */
    fun onPlaybackFailure(source: String, codeName: String) {
        if (!on) return
        recorder()?.onError(LifecycleIds.Errors.playback(source, codeName))
        requestPrompt(FeedbackForms.triggerForPlayback(source))
    }

    /** An episode could not be loaded (the topic screen shows an error). */
    fun onEpisodeLoadFailed() {
        if (!on) return
        recorder()?.onError(LifecycleIds.Errors.EPISODE_LOAD)
        requestPrompt(FeedbackForms.TRIGGER_EPISODE_LOAD_FAILED)
    }

    // ---- prompts ----

    private fun requestPrompt(trigger: String) {
        val c = appCtx ?: return
        if (!on) return
        val form = FeedbackForms.byTrigger(trigger) ?: return
        if (_ui.value != null) return
        val now = System.currentTimeMillis()
        if (PromptPolicy.check(trigger, history(c), now, shownThisSession) != null) return
        _ui.value = LifecycleUi.Prompt(PendingPrompt(form, now, now + form.expiresAfterMs))
    }

    /** The host calls this right before showing. Re-checks the limits and records the show. False = do not show. */
    fun promptShown(p: PendingPrompt): Boolean {
        val c = appCtx ?: return false
        val now = System.currentTimeMillis()
        if (!on || now > p.expiresAtMs) { dropPrompt(p); return false }
        val h = history(c)
        if (PromptPolicy.check(p.form.trigger, h, now, shownThisSession) != null) { dropPrompt(p); return false }
        shownThisSession = true
        saveHistory(c, PromptPolicy.onShown(h, p.form.trigger, now))
        send(FeedbackPayload.event(p.form, "shown"), queueIfFailed = false)
        return true
    }

    fun answerPrompt(p: PendingPrompt, optionId: String, note: String?) {
        dropPrompt(p)
        if (!on) return
        val r = recorder() ?: return
        val snap = r.snapshot()
        val body = FeedbackPayload.answer(
            p.form, optionId, note, r.installId(), BuildConfig.LIFECYCLE_VERSION, Build.VERSION.SDK_INT,
            systemLocale().language, snap.lastScreen, snap.lastError,
        ) ?: return
        send(body, queueIfFailed = true)
        send(FeedbackPayload.event(p.form, "answered"), queueIfFailed = false)
    }

    /** "Not now" or a tap outside: no prompt for 14 days. */
    fun dismissPrompt(p: PendingPrompt) {
        val c = appCtx ?: return
        saveHistory(c, PromptPolicy.onDismissed(history(c), System.currentTimeMillis()))
        send(FeedbackPayload.event(p.form, "dismissed"), queueIfFailed = false)
        dropPrompt(p)
    }

    /** "Don't ask again". */
    fun neverAskAgain(p: PendingPrompt) {
        val c = appCtx ?: return
        saveHistory(c, PromptPolicy.onNever(history(c)))
        send(FeedbackPayload.event(p.form, "dismissed"), queueIfFailed = false)
        dropPrompt(p)
    }

    /** Drops a prompt that is no longer wanted (audio started, the moment passed). Nothing is recorded. */
    fun dropPrompt(p: PendingPrompt) {
        if ((_ui.value as? LifecycleUi.Prompt)?.pending == p) _ui.value = null
    }

    /** Audio is playing again: a waiting failure prompt is moot. */
    fun onPlaybackRecovered() {
        val cur = _ui.value as? LifecycleUi.Prompt ?: return
        if (cur.pending.form.family == "friction") _ui.value = null
    }

    /** [exit]: an exit question's send. It carries no install id, so a 410 says nothing about this install's record. */
    private fun send(body: String, queueIfFailed: Boolean, exit: Boolean = false) {
        val c = appCtx ?: return
        io.execute {
            try {
                val sender = LifecycleSender(BuildConfig.LIFECYCLE_BASE_URL, BuildConfig.LIFECYCLE_APP_KEY)
                if (!sender.configured) return@execute
                val outcome = sender.sendSignal(body)
                if (exit) Log.i(TAG, "exit signal: $outcome")
                when (outcome) {
                    SendOutcome.RETRY_LATER -> if (queueIfFailed) queueAnswer(c, body)
                    SendOutcome.DELETED -> if (!exit) onServerDeleted()
                    SendOutcome.SENT -> {}
                }
            } catch (_: Throwable) {
            }
        }
    }

    // ---- exit questions ("why are you leaving?") ----

    private val _exit = MutableStateFlow<PendingPrompt?>(null)

    /** The exit question waiting to be shown (separate from [ui]: the notice card never holds it back). */
    val exitPrompt: StateFlow<PendingPrompt?> = _exit.asStateFlow()

    /**
     * Profile > "Send feedback". True when the question will show. False when this build cannot send answers (no endpoint or key
     * compiled in, or the build switch off): the caller then opens an email instead. Not tied to the usage-statistics switch or the
     * notice: the person asked to send it, and the answer carries no install id or context.
     */
    fun onSettingsFeedback(): Boolean = requestExit(FeedbackForms.TRIGGER_SETTINGS, userRequested = true)

    /** The account was deleted on the server. Asked once per install, never before or instead of the deletion. */
    fun onAccountDeleted() { requestExit(FeedbackForms.TRIGGER_DELETE, userRequested = false) }

    private fun requestExit(trigger: String, userRequested: Boolean): Boolean {
        val c = appCtx ?: return false
        if (!feature || !compiledIn()) return false
        val form = FeedbackForms.exitByTrigger(trigger) ?: return false
        if (ExitPolicy.check(form, history(c), userRequested) != null) return false
        val now = System.currentTimeMillis()
        _exit.value = PendingPrompt(form, now, now + form.expiresAfterMs)
        return true
    }

    /** The host calls this right before showing an exit question. Records the show; false = do not show. */
    fun exitShown(p: PendingPrompt): Boolean {
        val c = appCtx ?: return false
        if (_exit.value != p || System.currentTimeMillis() > p.expiresAtMs) { dropExit(p); return false }
        shownThisSession = true
        saveHistory(c, PromptPolicy.onShown(history(c), p.form.trigger, System.currentTimeMillis()))
        send(FeedbackPayload.event(p.form, "shown"), queueIfFailed = false, exit = true)
        return true
    }

    /** Send. The answer and the counter go out at once. */
    fun answerExit(p: PendingPrompt, optionId: String, note: String?) {
        dropExit(p)
        val body = FeedbackPayload.exitAnswer(p.form, optionId, note, BuildConfig.LIFECYCLE_VERSION, Build.VERSION.SDK_INT, systemLocale().language) ?: return
        send(body, queueIfFailed = true, exit = true)
        send(FeedbackPayload.event(p.form, "answered"), queueIfFailed = false, exit = true)
    }

    /** "Not now" or a tap outside. Also snoozes the automatic questions, like [dismissPrompt]. */
    fun dismissExit(p: PendingPrompt) {
        val c = appCtx ?: return
        dropExit(p)
        saveHistory(c, PromptPolicy.onDismissed(history(c), System.currentTimeMillis()))
        send(FeedbackPayload.event(p.form, "dismissed"), queueIfFailed = false, exit = true)
    }

    /** "Don't ask again": no automatic or action question again. The Send feedback row still opens it, because the user asks. */
    fun neverAskExit(p: PendingPrompt) {
        val c = appCtx ?: return
        dropExit(p)
        saveHistory(c, PromptPolicy.onNever(history(c)))
        send(FeedbackPayload.event(p.form, "dismissed"), queueIfFailed = false, exit = true)
    }

    fun dropExit(p: PendingPrompt) {
        if (_exit.value == p) _exit.value = null
    }

    // ---- heartbeat ----

    /** Called by [HeartbeatWorker]. Blocking network; never throws. Returns false when audio is active (the worker retries later). */
    internal fun runHeartbeat(): Boolean {
        if (!on) return true
        val c = appCtx ?: return true
        if (audioBusy(c)) return false
        val r = recorder() ?: return true
        val now = System.currentTimeMillis()
        val sender = LifecycleSender(BuildConfig.LIFECYCLE_BASE_URL, BuildConfig.LIFECYCLE_APP_KEY)
        if (!sender.configured) return true
        if (r.heartbeatDue(now)) {
            LifecycleDeletion.afterHeartbeat(sender.sendHeartbeat(HeartbeatPayload.build(r.snapshot(), facts(c))), r, now, ::onServerDeleted)
        }
        if (on) flushPendingAnswers(c, sender)
        return true
    }

    /** The random install id while the record is being kept (so Profile can show it for copying), else null. */
    fun installId(): String? = if (on) recorder()?.installId() else null

    /**
     * Profile > "Delete my usage data". Blocking network call: run it off the main thread. Asks the server to delete every record for this
     * install id; only when the server confirms does the usage-statistics switch go off (the same path as turning it off in Profile: the
     * local id, counters and waiting answers are wiped). A failure changes nothing, so the person can try again.
     */
    fun deleteMyData(): DeleteOutcome {
        val sender = LifecycleSender(BuildConfig.LIFECYCLE_BASE_URL, BuildConfig.LIFECYCLE_APP_KEY)
        return LifecycleDeletion.deleteMyData(on, recorder()?.snapshot()?.installId?.takeIf { it.isNotEmpty() }, { sender.sendDelete(it) }, ::onServerDeleted)
    }

    /** The server holds nothing more for this install (the person's delete, or an HTTP 410 on a heartbeat or an answer): usage statistics off, local record wiped. */
    internal fun onServerDeleted() { Analytics.setEnabled(false) }

    private fun audioBusy(c: Context): Boolean = audioBusyHint || try {
        (c.getSystemService(Context.AUDIO_SERVICE) as SystemAudioManager).isMusicActive
    } catch (_: Throwable) {
        false
    }

    private fun facts(c: Context): DeviceFacts {
        val info = try { c.packageManager.getPackageInfo(c.packageName, 0) } catch (e: PackageManager.NameNotFoundException) { null }
        val locale = systemLocale()
        return DeviceFacts(
            appVersion = BuildConfig.LIFECYCLE_VERSION, versionCode = BuildConfig.VERSION_CODE, osSdk = Build.VERSION.SDK_INT,
            model = Build.MODEL ?: "", country = locale.country.takeIf { it.length == 2 }, lang = locale.language.takeIf { it.length in 2..3 },
            installedDay = info?.firstInstallTime?.takeIf { it > 0 }?.let { epochDay(it) },
        )
    }

    /** The phone's own region and language, not the app's language override (which says nothing about where the phone is). */
    private fun systemLocale() = Resources.getSystem().configuration.locales[0]

    // ---- storage ----

    private fun recorder(): LifecycleRecorder? {
        recorder?.let { return it }
        val c = appCtx ?: return null
        return synchronized(this) { recorder ?: LifecycleRecorder(FileLifecycleStore(stateFile(c))).also { recorder = it } }
    }

    /** noBackupFilesDir: not part of Auto Backup, so a restore onto a new phone starts a new install id (one record per install). */
    private fun stateFile(c: Context) = File(c.noBackupFilesDir, "lifecycle_v1.json")
    private fun constraints() = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).setRequiresBatteryNotLow(true).build()
    private fun prefs(c: Context) = c.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun notice(c: Context): NoticeState =
        runCatching { NoticeState.valueOf(prefs(c).getString("notice", null) ?: "UNSET") }.getOrDefault(NoticeState.UNSET)

    /** Test builds only (adb): force the switch. Ignored in release builds. */
    private fun debugOverride(c: Context): Boolean? =
        if (BuildConfig.DEBUG) prefs(c).takeIf { it.contains("override") }?.getBoolean("override", false) else null

    fun setDebugOverride(c: Context, value: Boolean?) {
        if (!BuildConfig.DEBUG) return
        prefs(c).edit().apply { if (value == null) remove("override") else putBoolean("override", value) }.apply()
        refresh()
    }

    private fun history(c: Context) = PromptHistory.fromJson(prefs(c).getString("prompts", null))
    private fun saveHistory(c: Context, h: PromptHistory) { prefs(c).edit().putString("prompts", h.toJson()).apply() }

    @Synchronized private fun queueAnswer(c: Context, body: String) {
        val cur = pendingAnswers(c)
        val next = (cur + body).takeLast(MAX_PENDING_ANSWERS)
        prefs(c).edit().putString("pending", JsonArray(next.map { JsonPrimitive(it) }).toString()).apply()
    }

    private fun pendingAnswers(c: Context): List<String> = try {
        prefs(c).getString("pending", null)?.let { Json.parseToJsonElement(it).jsonArray.map { e -> e.jsonPrimitive.content } }.orEmpty()
    } catch (_: Exception) {
        emptyList()
    }

    @Synchronized private fun flushPendingAnswers(c: Context, sender: LifecycleSender) {
        var deleted = false
        val left = pendingAnswers(c).filter { val o = sender.sendSignal(it); if (o == SendOutcome.DELETED) deleted = true; o == SendOutcome.RETRY_LATER }
        if (deleted) { onServerDeleted(); return }
        prefs(c).edit().apply { if (left.isEmpty()) remove("pending") else putString("pending", JsonArray(left.map { JsonPrimitive(it) }).toString()) }.apply()
    }
}

/**
 * Runs [LifecycleReporter.runHeartbeat]. A failed send is retried by the recorder's own 6/12/24 h back-off, so the worker
 * reports success; only "audio is active right now" asks WorkManager to try again in about 15 minutes (at most 12 times a day).
 */
class HeartbeatWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        val done = try { LifecycleReporter.runHeartbeat() } catch (_: Throwable) { true }
        return if (done || runAttemptCount >= 12) Result.success() else Result.retry()
    }
}
