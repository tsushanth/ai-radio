package com.kreativekoala.audexa.ui.components

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.res.stringResource
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.kreativekoala.audexa.R
import com.kreativekoala.audexa.data.local.PreferencesManager
import com.kreativekoala.audexa.data.model.AvailabilityCards
import com.kreativekoala.audexa.data.model.OptIn
import com.kreativekoala.audexa.data.model.OptInNext
import com.kreativekoala.audexa.data.model.RemoteLanguages
import com.kreativekoala.audexa.data.model.SupportedLanguage
import com.kreativekoala.audexa.data.repository.LanguageInterestRepository
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.launch
import javax.inject.Inject

/** What the opt-in button led to; the dialog shows the matching one-line message. */
sealed interface InterestState {
    data object Asking : InterestState
    data object NeedsPermission : InterestState
    /** Saved; a push can be sent when the language goes live. */
    data object SavedPush : InterestState
    /** Saved; the app will show a message the next time it is opened (no push possible, or notifications refused). */
    data class SavedInApp(val permissionRefused: Boolean) : InterestState
}

@HiltViewModel
class ComingSoonViewModel @Inject constructor(
    private val repository: LanguageInterestRepository,
) : ViewModel() {
    private val _state = MutableStateFlow<InterestState>(InterestState.Asking)
    val state: StateFlow<InterestState> = _state.asStateFlow()
    private var shownFor: String? = null

    /** The dialog opened for [language]: a plain pick (notify = false). Once per language shown. */
    fun shown(language: SupportedLanguage) {
        if (shownFor == language.code) return
        shownFor = language.code
        _state.value = InterestState.Asking
        viewModelScope.launch { repository.recordPick(language) }
    }

    /** "Tell me when it is available" was tapped. */
    fun optIn(language: SupportedLanguage, sdkInt: Int = Build.VERSION.SDK_INT) {
        viewModelScope.launch {
            repository.optIn(language)
            val next = OptIn.afterTap(sdkInt, repository.hasNotificationPermission(), repository.pushTokenAvailable())
            apply(next)
        }
    }

    fun permissionResult(granted: Boolean) {
        viewModelScope.launch { apply(OptIn.afterPermission(granted), refused = !granted) }
    }

    private suspend fun apply(next: OptInNext, refused: Boolean = false) {
        _state.value = when (next) {
            OptInNext.REQUEST_PERMISSION -> InterestState.NeedsPermission
            OptInNext.PUSH_READY -> { repository.registerPushIfPossible(); InterestState.SavedPush }
            OptInNext.IN_APP_ONLY -> InterestState.SavedInApp(permissionRefused = refused)
        }
    }
}

/**
 * Shown when a "coming soon" language is picked: one line saying it is not available yet and a button to be told when it is.
 * The pick itself never changes the language in use. The notification permission is asked only after the button was tapped.
 */
@Composable
fun ComingSoonLanguageDialog(language: SupportedLanguage?, onDismiss: () -> Unit) {
    // The view model is created only while the dialog is open (a screen that never shows it needs no activity or Hilt).
    if (language != null) ComingSoonLanguageDialogContent(language, onDismiss, hiltViewModel())
}

@Composable
private fun ComingSoonLanguageDialogContent(language: SupportedLanguage, onDismiss: () -> Unit, viewModel: ComingSoonViewModel) {
    val state by viewModel.state.collectAsState()
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted -> viewModel.permissionResult(granted) }
    LaunchedEffect(language.code) { viewModel.shown(language) }
    LaunchedEffect(state) {
        if (state == InterestState.NeedsPermission && Build.VERSION.SDK_INT >= 33) launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
    }
    val message = when (val s = state) {
        InterestState.Asking, InterestState.NeedsPermission -> R.string.language_coming_soon_toast
        InterestState.SavedPush -> R.string.language_interest_saved_push
        is InterestState.SavedInApp -> if (s.permissionRefused) R.string.language_interest_denied else R.string.language_interest_saved_inapp
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        text = { Text(stringResource(message)) },
        confirmButton = {
            if (state == InterestState.Asking) {
                Button(onClick = { viewModel.optIn(language) }) { Text(stringResource(R.string.language_interest_notify_button)) }
            } else {
                TextButton(onClick = onDismiss) { Text(stringResource(R.string.ok)) }
            }
        },
        dismissButton = {
            if (state == InterestState.Asking) TextButton(onClick = onDismiss) { Text(stringResource(R.string.common_not_now)) }
        }
    )
}

@HiltViewModel
class LanguageAvailableViewModel @Inject constructor(
    private val preferences: PreferencesManager,
) : ViewModel() {
    /** Languages the listener asked about that the server lists now (re-read whenever the server list changes). */
    val ready: StateFlow<List<SupportedLanguage>> =
        combine(preferences.languageInterestOptIn, RemoteLanguages.version) { optedIn, _ ->
            AvailabilityCards.ready(optedIn) { RemoteLanguages.isEnabled(it) }
        }.stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    fun switchTo(language: SupportedLanguage) {
        viewModelScope.launch {
            preferences.setPreferredLanguage(language.code)
            preferences.removeLanguageInterestOptIn(language.code)
        }
    }

    fun dismiss(language: SupportedLanguage) {
        viewModelScope.launch { preferences.removeLanguageInterestOptIn(language.code) }
    }
}

/** "<language> is now available" with a switch button: one card per language the listener asked to hear about. */
@Composable
fun LanguageAvailableCard(viewModel: LanguageAvailableViewModel = hiltViewModel()) {
    val ready by viewModel.ready.collectAsState()
    val language = ready.firstOrNull() ?: return
    Surface(
        shape = RoundedCornerShape(12.dp),
        color = MaterialTheme.colorScheme.surface,
        modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, bottom = 12.dp)
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text(
                stringResource(R.string.language_now_available_title, languageLabel(language)),
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(onClick = { viewModel.switchTo(language) }) { Text(stringResource(R.string.language_now_available_switch)) }
                TextButton(onClick = { viewModel.dismiss(language) }) { Text(stringResource(R.string.common_not_now)) }
            }
        }
    }
}
