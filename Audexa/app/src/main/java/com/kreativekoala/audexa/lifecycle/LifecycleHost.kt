package com.kreativekoala.audexa.lifecycle

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Surface
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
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
 * the question dialog never appears over playback, and a waiting prompt is dropped when audio starts. [canShowNotice] is the same
 * without the audio condition, because the notice is a small card that blocks nothing.
 */
@Composable
fun LifecycleHost(
    canShow: Boolean,
    canShowNotice: Boolean,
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
    val exit by LifecycleReporter.exitPrompt.collectAsState()
    // An exit question follows a tap (Send feedback) or an action (account deleted): it shows at once and wins over the others.
    val pendingExit = exit
    if (pendingExit != null) ExitDialog(pendingExit) else when (val current = ui) {
        null -> Unit
        is LifecycleUi.Notice -> NoticeBanner(current.consent, canShowNotice)
        is LifecycleUi.Prompt -> PromptDialog(current.pending, canShow)
    }
}

@Composable
private fun ExitDialog(pending: PendingPrompt) {
    var visible by remember(pending) { mutableStateOf(false) }
    LaunchedEffect(pending) { if (LifecycleReporter.exitShown(pending)) visible = true }
    if (!visible) return
    QuestionDialog(
        form = pending.form,
        key = pending,
        onSend = { option, note -> LifecycleReporter.answerExit(pending, option, note) },
        onNotNow = { LifecycleReporter.dismissExit(pending) },
        onNever = { LifecycleReporter.neverAskExit(pending) },
    )
}

/**
 * The notice is a card at the top of the screen, not a dialog: it does not block anything, can sit there while audio plays, and
 * is gone with one tap. Outside the restricted countries it informs (OK); inside them it asks (Allow / Not now).
 */
@Composable
private fun NoticeBanner(consent: Boolean, canShow: Boolean) {
    // Shown once the splash is gone. For the informational kind, being on screen is what lets the record start.
    LaunchedEffect(canShow, consent) {
        if (canShow && !consent) { delay(1_500); LifecycleReporter.noticeShown() }
    }
    if (!canShow) return
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        Surface(
            modifier = Modifier.statusBarsPadding().padding(12.dp).widthIn(max = 560.dp),
            shape = MaterialTheme.shapes.large, tonalElevation = 6.dp, shadowElevation = 8.dp,
        ) {
            Column(Modifier.padding(16.dp)) {
                if (consent) {
                    Text(stringResource(R.string.lifecycle_notice_title), style = MaterialTheme.typography.titleMedium)
                    Spacer(Modifier.height(8.dp))
                }
                Text(
                    stringResource(if (consent) R.string.lifecycle_notice_body else R.string.lifecycle_notice_body_info),
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.heightIn(max = 260.dp).verticalScroll(rememberScrollState()),
                )
                Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.End) {
                    if (consent) {
                        TextButton(onClick = { LifecycleReporter.declineNotice() }) { Text(stringResource(R.string.briefing_optin_decline)) }
                        TextButton(onClick = { LifecycleReporter.acceptNotice() }) { Text(stringResource(R.string.lifecycle_notice_allow)) }
                    } else {
                        TextButton(onClick = { LifecycleReporter.dismissNotice() }) { Text(stringResource(R.string.ok)) }
                    }
                }
            }
        }
    }
}

@Composable
private fun PromptDialog(pending: PendingPrompt, canShow: Boolean) {
    val form = pending.form
    var visible by remember(pending) { mutableStateOf(false) }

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
    QuestionDialog(
        form = form,
        key = pending,
        onSend = { option, note -> LifecycleReporter.answerPrompt(pending, option, note) },
        onNotNow = { LifecycleReporter.dismissPrompt(pending) },
        onNever = { LifecycleReporter.neverAskAgain(pending) },
    )
}

/** One question, its options, an optional note, Send / Not now / Don't ask again. Each button records its outcome at the tap. */
@Composable
private fun QuestionDialog(
    form: FeedbackForm,
    key: Any,
    onSend: (optionId: String, note: String) -> Unit,
    onNotNow: () -> Unit,
    onNever: () -> Unit,
) {
    var selected by remember(key) { mutableStateOf<String?>(null) }
    var note by remember(key) { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onNotNow,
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
                TextButton(onClick = onNever) {
                    Text(stringResource(R.string.lifecycle_never), style = MaterialTheme.typography.bodySmall)
                }
            }
        },
        confirmButton = {
            TextButton(enabled = selected != null, onClick = { selected?.let { onSend(it, note) } }) {
                Text(stringResource(R.string.send))
            }
        },
        dismissButton = { TextButton(onClick = onNotNow) { Text(stringResource(R.string.briefing_optin_decline)) } },
    )
}
