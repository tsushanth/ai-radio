package com.kreativekoala.audexa.lifecycle

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.kreativekoala.audexa.R
import com.kreativekoala.audexa.service.PlaybackError
import kotlinx.coroutines.delay

/**
 * The only UI of the install lifecycle feature, plus the app-state hooks that feed it. Place once in the app's root composable.
 * While the feature is off ([LifecycleReporter.enabled] and [LifecycleReporter.featureOn] false) every effect returns at once and
 * nothing is shown.
 *
 * [canShow] must be false while audio plays or buffers, during the splash and while another full-screen flow (paywall) is up:
 * nothing here ever appears over playback, and a waiting prompt is dropped when audio starts.
 */
@Composable
fun LifecycleHost(
    canShow: Boolean,
    isPlaying: Boolean,
    isBuffering: Boolean,
    playbackError: PlaybackError?,
    currentRoute: String?,
) {
    LaunchedEffect(currentRoute) { LifecycleReporter.onScreen(currentRoute) }
    LaunchedEffect(playbackError) { playbackError?.let { LifecycleReporter.onPlaybackFailure(it.source, it.code) } }
    LaunchedEffect(isPlaying, isBuffering) {
        LifecycleReporter.audioBusyHint = isPlaying || isBuffering
        if (isPlaying) {
            LifecycleReporter.onActive()
            LifecycleReporter.onPlaybackRecovered()
        }
    }

    val ui by LifecycleReporter.ui.collectAsState()
    when (val current = ui) {
        null -> Unit
        LifecycleUi.Notice -> NoticeDialog(canShow)
        is LifecycleUi.Prompt -> PromptDialog(current.pending, canShow)
    }
}

@Composable
private fun NoticeDialog(canShow: Boolean) {
    // Back or a tap outside closes it for this session only: it is asked again next start, never counted as yes or no.
    var closed by rememberSaveable { mutableStateOf(false) }
    var ready by remember { mutableStateOf(false) }
    LaunchedEffect(canShow) {
        ready = false
        if (canShow) { delay(3_000); ready = true }
    }
    if (!ready || closed) return
    AlertDialog(
        onDismissRequest = { closed = true },
        title = { Text(stringResource(R.string.lifecycle_notice_title)) },
        text = { Text(stringResource(R.string.lifecycle_notice_body), modifier = Modifier.verticalScroll(rememberScrollState())) },
        confirmButton = { TextButton(onClick = { LifecycleReporter.acceptNotice() }) { Text(stringResource(R.string.lifecycle_notice_allow)) } },
        dismissButton = { TextButton(onClick = { LifecycleReporter.declineNotice() }) { Text(stringResource(R.string.lifecycle_notice_decline)) } },
    )
}

@Composable
private fun PromptDialog(pending: PendingPrompt, canShow: Boolean) {
    val form = pending.form
    var visible by remember(pending) { mutableStateOf(false) }
    var selected by remember(pending) { mutableStateOf<String?>(null) }
    var note by remember(pending) { mutableStateOf("") }

    // Wait out the delay (so Retry can be pressed first) with nothing playing; audio starting cancels the wait.
    LaunchedEffect(pending, canShow) {
        if (visible || !canShow) return@LaunchedEffect
        delay(form.delayMs)
        if (LifecycleReporter.promptShown(pending)) visible = true
    }
    // The moment passed without a quiet window: drop it so a later failure can ask.
    LaunchedEffect(pending) {
        delay((pending.expiresAtMs - System.currentTimeMillis()).coerceAtLeast(0))
        if (!visible) LifecycleReporter.dropPrompt(pending)
    }
    if (!visible) return

    AlertDialog(
        onDismissRequest = { LifecycleReporter.dismissPrompt(pending) },
        title = { Text(stringResource(form.question)) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                form.options.forEach { option ->
                    Row(
                        Modifier.fillMaxWidth().selectable(selected = selected == option.id, role = Role.RadioButton) { selected = option.id },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(selected = selected == option.id, onClick = null)
                        Text(stringResource(option.label), modifier = Modifier.padding(start = 12.dp, top = 8.dp, bottom = 8.dp))
                    }
                }
                OutlinedTextField(
                    value = note,
                    onValueChange = { note = it.take(FeedbackPayload.NOTE_MAX) },
                    placeholder = { Text(stringResource(R.string.lifecycle_note_hint)) },
                    maxLines = 3,
                    modifier = Modifier.fillMaxWidth().padding(top = 8.dp),
                )
                TextButton(onClick = { LifecycleReporter.neverAskAgain(pending) }) {
                    Text(stringResource(R.string.lifecycle_never), style = MaterialTheme.typography.bodySmall)
                }
            }
        },
        confirmButton = {
            TextButton(enabled = selected != null, onClick = { selected?.let { LifecycleReporter.answerPrompt(pending, it, note) } }) {
                Text(stringResource(R.string.send))
            }
        },
        dismissButton = { TextButton(onClick = { LifecycleReporter.dismissPrompt(pending) }) { Text(stringResource(R.string.briefing_optin_decline)) } },
    )
}
