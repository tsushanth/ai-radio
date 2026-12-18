package com.kreativekoala.audexa.ui.radio

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch

/**
 * A live radio feed (chat, reactions) that fails, e.g. with "SocketException: Software caused connection abort" when the
 * phone drops the connection, just stops instead of crashing the app. A try around `launch { flow.collect {} }` does not
 * cover this: the failure happens later, inside the launched coroutine, and reaches the app's uncaught handler.
 */
fun <T> Flow<T>.endQuietlyOnError(onError: (Throwable) -> Unit = {}): Flow<T> = catch { e ->
    if (e is CancellationException || e !is Exception) throw e
    onError(e)
}
