package com.kreativekoala.audexa.update

import android.app.Activity
import android.content.Context
import android.os.Build
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.lifecycleScope
import com.google.android.play.core.appupdate.AppUpdateInfo
import com.google.android.play.core.appupdate.AppUpdateManager
import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.appupdate.AppUpdateOptions
import com.google.android.play.core.install.InstallStateUpdatedListener
import com.google.android.play.core.install.model.AppUpdateType
import com.google.android.play.core.install.model.InstallStatus
import com.google.android.play.core.install.model.UpdateAvailability
import com.google.android.play.core.ktx.requestAppUpdateInfo
import com.kreativekoala.audexa.BuildConfig
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * Offers the Google Play in-app update (FLEXIBLE: downloads in the background, then asks the user to restart).
 * Create it as a property of the activity (the result launcher must be registered before the activity starts), then call
 * [onResume], [onPause] and [onDestroy] from the matching activity callbacks.
 *
 * Every failure (no Play, no network, a Play error) is logged and swallowed: this class never throws into the app.
 *
 * @param canInterrupt false while a prompt would hurt (playing audio, generating, onboarding, paywall)
 * @param onReadyToInstall the update is downloaded: show "Update ready" with a Restart action that calls [completeUpdate]
 */
class InAppUpdateManager(
    private val activity: ComponentActivity,
    private val canInterrupt: () -> Boolean,
    private val onReadyToInstall: () -> Unit,
    private val track: (String) -> Unit,
    private val now: () -> Long = { System.currentTimeMillis() }
) {
    private var manager: AppUpdateManager? = null
    private var listenerRegistered = false
    private var offeredVersion = 0

    private val prefs by lazy { activity.getSharedPreferences(PREFS, Context.MODE_PRIVATE) }

    private val installListener = InstallStateUpdatedListener { state ->
        safely("install state") {
            when (state.installStatus()) {
                InstallStatus.DOWNLOADED -> {
                    track(EVENT_DOWNLOADED)
                    onReadyToInstall()
                }
                InstallStatus.FAILED, InstallStatus.CANCELED -> Log.w(TAG, "update ${state.installStatus()} (error ${state.installErrorCode()})")
                else -> Unit
            }
        }
    }

    private val launcher = activity.registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
        safely("flow result") {
            if (result.resultCode == Activity.RESULT_OK) {
                track(EVENT_ACCEPTED)
                prefs.edit().putInt(KEY_ACCEPTED_VERSION, offeredVersion).apply()
            } else {
                Log.i(TAG, "update flow ended with resultCode ${result.resultCode} (declined or failed)")
            }
        }
    }

    fun onResume() = safely("onResume") {
        trackCompletedIfNeeded()
        val m = manager ?: AppUpdateManagerFactory.create(activity).also { manager = it }
        if (!listenerRegistered) {
            m.registerListener(installListener)
            listenerRegistered = true
        }
        activity.lifecycleScope.launch {
            try {
                handle(m.requestAppUpdateInfo())
            } catch (e: CancellationException) {
                throw e
            } catch (e: Throwable) {
                Log.w(TAG, "update check failed: ${e.javaClass.simpleName}")
            }
        }
    }

    fun onPause() = unregister()

    fun onDestroy() = unregister()

    /** The user tapped Restart on "Update ready". The app restarts on the new version. */
    fun completeUpdate() = safely("completeUpdate") {
        manager?.completeUpdate()?.addOnFailureListener { Log.w(TAG, "completeUpdate failed: ${it.javaClass.simpleName}") }
    }

    private fun unregister() = safely("unregister") {
        if (listenerRegistered) manager?.unregisterListener(installListener)
        listenerRegistered = false
    }

    private fun handle(info: AppUpdateInfo) {
        // Downloaded earlier (maybe while the app was in the background): show "Update ready" again.
        if (info.installStatus() == InstallStatus.DOWNLOADED) {
            onReadyToInstall()
            return
        }
        // Already on its way; the listener reports the end.
        if (info.installStatus() == InstallStatus.PENDING || info.installStatus() == InstallStatus.DOWNLOADING) return

        val version = info.availableVersionCode()
        val immediate = UpdatePromptPolicy.useImmediate(
            UpdatePromptPolicy.ALLOW_IMMEDIATE, info.updatePriority(), info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE)
        )
        val flexibleAllowed = immediate || info.isUpdateTypeAllowed(AppUpdateType.FLEXIBLE)
        val current = now()
        val prompt = UpdatePromptPolicy.shouldPrompt(
            installerIsPlay = installerIsPlay(),
            updateAvailable = info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE,
            flexibleAllowed = flexibleAllowed,
            stalenessDays = info.clientVersionStalenessDays(),
            versionCode = version,
            lastPromptedVersion = prefs.getInt(KEY_LAST_VERSION, 0),
            lastPromptedAtMillis = prefs.getLong(KEY_LAST_AT, 0L),
            nowMillis = current,
            canInterrupt = canInterrupt()
        )
        if (!prompt) return

        offeredVersion = version
        prefs.edit().putInt(KEY_LAST_VERSION, version).putLong(KEY_LAST_AT, current).apply()
        track(EVENT_SHOWN)
        val type = if (immediate) AppUpdateType.IMMEDIATE else AppUpdateType.FLEXIBLE
        val started = manager?.startUpdateFlowForResult(info, launcher, AppUpdateOptions.newBuilder(type).build())
        if (started == false) Log.i(TAG, "Play did not start the update flow")
    }

    /** The install source must be Google Play; side-loaded and debug builds are never prompted. */
    private fun installerIsPlay(): Boolean = try {
        val pm = activity.packageManager
        val installer = if (Build.VERSION.SDK_INT >= 30) {
            pm.getInstallSourceInfo(activity.packageName).installingPackageName
        } else {
            @Suppress("DEPRECATION")
            pm.getInstallerPackageName(activity.packageName)
        }
        installer == UpdatePromptPolicy.PLAY_INSTALLER
    } catch (e: Throwable) {
        false
    }

    /** One `update_completed` per accepted update, once the app is running on the accepted version. */
    private fun trackCompletedIfNeeded() {
        val accepted = prefs.getInt(KEY_ACCEPTED_VERSION, 0)
        if (UpdatePromptPolicy.updateCompleted(accepted, BuildConfig.VERSION_CODE)) {
            track(EVENT_COMPLETED)
            prefs.edit().remove(KEY_ACCEPTED_VERSION).apply()
        }
    }

    private inline fun safely(what: String, block: () -> Unit) {
        try {
            block()
        } catch (e: Throwable) {
            Log.w(TAG, "in-app update $what failed: ${e.javaClass.simpleName}")
        }
    }

    companion object {
        private const val TAG = "InAppUpdate"
        private const val PREFS = "inapp_update"
        private const val KEY_LAST_VERSION = "last_prompted_version"
        private const val KEY_LAST_AT = "last_prompted_at"
        private const val KEY_ACCEPTED_VERSION = "accepted_version"

        const val EVENT_SHOWN = "update_prompt_shown"
        const val EVENT_ACCEPTED = "update_accepted"
        const val EVENT_DOWNLOADED = "update_downloaded"
        const val EVENT_COMPLETED = "update_completed"
    }
}
