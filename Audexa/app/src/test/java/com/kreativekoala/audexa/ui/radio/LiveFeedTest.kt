package com.kreativekoala.audexa.ui.radio

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineExceptionHandler
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.SocketException

class LiveFeedTest {

    private fun droppedFeed() = flow {
        emit("hello")
        throw SocketException("Software caused connection abort")
    }

    /** Same shape as connectChat(): the collect runs in a launched coroutine, where an escaping error crashes the app. */
    @Test
    fun droppedConnectionDoesNotReachTheUncaughtHandler() = runBlocking {
        val uncaught = mutableListOf<Throwable>()
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Unconfined + CoroutineExceptionHandler { _, e -> uncaught += e })
        val received = mutableListOf<String>()
        val errors = mutableListOf<Throwable>()

        scope.launch {
            try {
                launch { droppedFeed().endQuietlyOnError { errors += it }.collect { received += it } }
            } catch (_: Exception) {
            }
        }.join()

        assertEquals(listOf("hello"), received)
        assertTrue("crash reached the uncaught handler: $uncaught", uncaught.isEmpty())
        assertTrue(errors.single() is SocketException)
    }

    @Test(expected = CancellationException::class)
    fun cancellationIsNotSwallowed() = runBlocking {
        flow<String> { throw CancellationException("left the screen") }.endQuietlyOnError().collect {}
    }
}
