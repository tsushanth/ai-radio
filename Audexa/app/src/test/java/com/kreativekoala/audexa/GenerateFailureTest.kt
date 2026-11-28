package com.kreativekoala.audexa

import com.kreativekoala.audexa.data.repository.GenerateFailedException
import com.kreativekoala.audexa.data.repository.GenerateFailure
import com.kreativekoala.audexa.data.repository.GenerateFailures
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.Assert.assertEquals
import org.junit.Test
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.UnknownHostException

class GenerateFailureTest {
    private fun http(code: Int, body: String) =
        HttpException(Response.error<Any>(code, body.toResponseBody("application/json".toMediaType())))

    @Test fun aRefusedTopicIsReportedWithTheServersReasonNotJustTheStatus() {
        val f = GenerateFailures.from(http(400, """{"success":false,"error":"language_unavailable","status":"unavailable","reason":"topic_not_offered","message":"x"}"""))
        assertEquals(GenerateFailure("topic_not_offered", "request", 400), f)
        assertEquals("generate_failed", f.legacyCode)
    }

    @Test fun aDailyLimitKeepsItsOldCoarseCode() {
        val f = GenerateFailures.from(http(429, """{"success":false,"error":"daily_limit","message":"Try again tomorrow."}"""))
        assertEquals("daily_limit", f.cause)
        assertEquals("daily_limit", f.legacyCode)
        assertEquals(429, f.httpStatus)
    }

    @Test fun aServerErrorSentenceIsNeverUsedAsACode() {
        val f = GenerateFailures.from(http(500, """{"success":false,"error":"Upload failed: Unexpected token <","stage":"upload","causeCode":"upload_failed"}"""))
        assertEquals("upload_failed", f.cause)
        assertEquals("upload", f.stage)
        val plain = GenerateFailures.from(http(500, """{"success":false,"error":"Some sentence with spaces"}"""))
        assertEquals("http_500", plain.cause)
        assertEquals("http_502", GenerateFailures.from(http(502, "<html>Bad gateway</html>")).cause)
        assertEquals("http_503", GenerateFailures.from(http(503, "")).cause)
    }

    @Test fun networkProblemsAreToldApart() {
        assertEquals("timeout", GenerateFailures.from(SocketTimeoutException("x")).cause)
        assertEquals("offline", GenerateFailures.from(UnknownHostException("x")).cause)
        assertEquals("io_error", GenerateFailures.from(IOException("x")).cause)
        assertEquals("client_error", GenerateFailures.from(IllegalStateException("x")).cause)
    }

    @Test fun aFailedEpisodeAndAnExhaustedWaitCarryTheirOwnCodes() {
        val failed = GenerateFailures.fromFailedEpisode("sources", "no_content")
        assertEquals(GenerateFailure("no_content", "generate"), failed)
        assertEquals("tts", GenerateFailures.fromFailedEpisode("tts", "tts_failed").stage)
        assertEquals("server_failed", GenerateFailures.fromFailedEpisode(null, "Has spaces").cause)
        val e = GenerateFailedException(GenerateFailure("poll_timeout", "queue"), "slow")
        assertEquals("queue", GenerateFailures.from(e).stage)
    }
}
