package com.kreativekoala.audexa.ui.profile

import android.os.Handler
import android.os.Looper
import android.widget.Toast
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.kreativekoala.audexa.R
import com.kreativekoala.audexa.lifecycle.DeleteOutcome
import com.kreativekoala.audexa.lifecycle.LifecycleReporter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

/**
 * "Delete my usage data", under the usage-statistics switch: the install id (selectable, to copy or email us), a button, and a confirm
 * step. On confirm the server deletes everything held for that id and the usage-statistics switch goes off on this phone ([onDeleted]
 * lets the screen show it). A failure changes nothing. Draws nothing unless the record is actually being kept (feature on, switch on),
 * so it is hidden while the feature is off.
 */
@Composable
fun LifecycleDeleteSection(statsOn: Boolean, onDeleted: () -> Unit) {
    if (!statsOn || !LifecycleReporter.featureOn || !LifecycleReporter.enabled) return
    val installId = remember { LifecycleReporter.installId() } ?: return
    var confirm by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 8.dp)) {
        Text(stringResource(R.string.lifecycle_delete_subtitle), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        SelectionContainer {
            Text(stringResource(R.string.lifecycle_delete_id, installId), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        TextButton(onClick = { confirm = true }) { Text(stringResource(R.string.lifecycle_delete_title), color = MaterialTheme.colorScheme.error) }
    }
    if (confirm) {
        AlertDialog(
            onDismissRequest = { if (!busy) confirm = false },
            title = { Text(stringResource(R.string.lifecycle_delete_confirm_title)) },
            text = { SelectionContainer { Text(stringResource(R.string.lifecycle_delete_confirm_body, installId)) } },
            confirmButton = {
                TextButton(enabled = !busy, onClick = {
                    busy = true
                    scope.launch(Dispatchers.IO) {
                        val out = LifecycleReporter.deleteMyData()
                        val msg = if (out == DeleteOutcome.DELETED) R.string.lifecycle_delete_done else R.string.lifecycle_delete_failed
                        val app = context.applicationContext
                        Handler(Looper.getMainLooper()).post {
                            Toast.makeText(app, app.getString(msg), Toast.LENGTH_LONG).show()
                            if (out == DeleteOutcome.DELETED) onDeleted()
                        }
                        busy = false
                        confirm = false
                    }
                }) { Text(stringResource(R.string.lifecycle_delete_confirm_ok)) }
            },
            dismissButton = { TextButton(enabled = !busy, onClick = { confirm = false }) { Text(stringResource(R.string.lifecycle_delete_cancel)) } },
        )
    }
}
