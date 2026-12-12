package com.kreativekoala.audexa.data.repository

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import retrofit2.HttpException
import java.io.InterruptedIOException
import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.io.IOException

/**
 * Why an on-demand episode could not be made, as stable codes (never a message): where it stopped and why. Pure, so it runs in plain
 * JVM unit tests. These codes are what `topic_generate_failed` / `error_shown` report (see docs/DATA-COLLECTION.md).
 *
 * stage: request (the server refused or did not answer), queue (accepted, still being made), generate (sources / script), tts, upload.
 * cause: a server code when there is one (language_unavailable, topic_not_offered, daily_limit, language_paused, no_content, tts_failed,
 *        upload_failed, ...), else timeout | offline | io_error | bad_response | http_<status> | poll_timeout | episode_missing | client_error.
 */
data class GenerateFailure(
    val cause: String,
    val stage: String,
    val httpStatus: Int? = null,
    /** The older, coarse code the dashboards already know: daily_limit for a 429, generate_failed for everything else. */
    val legacyCode: String = if (httpStatus == 429) "daily_limit" else "generate_failed"
)

/** A generation that ended in a failure the server (or the wait) reported, with its stable codes. */
class GenerateFailedException(val failure: GenerateFailure, message: String) : Exception(message)

object GenerateFailures {
    private val CODE = Regex("^[a-z0-9_]{1,40}$")
    private val json = Json { ignoreUnknownKeys = true }

    /** Server stage -> app stage. cap, gate and request refusals are the request stage; script, sources and save are "generate". */
    fun appStage(serverStage: String?): String = when (serverStage) {
        "tts" -> "tts"
        "upload" -> "upload"
        "queue" -> "queue"
        "request", "gate", "cap" -> "request"
        else -> "generate"
    }

    /** Reads the stable code out of an error body such as {"error":"language_unavailable","reason":"topic_not_offered"}. */
    fun fromHttp(status: Int, errorBody: String?): GenerateFailure {
        val obj: JsonObject? = try {
            errorBody?.takeIf { it.isNotBlank() }?.let { json.parseToJsonElement(it).jsonObject }
        } catch (e: Exception) {
            null
        }
        fun field(name: String): String? = try {
            obj?.get(name)?.jsonPrimitive?.contentOrNull?.takeIf { CODE.matches(it) }
        } catch (e: Exception) {
            null
        }
        // The body's `error` is sometimes a sentence (a 500 carries the exception text), so it is used only when it is a code.
        val cause = field("causeCode") ?: field("reason") ?: field("error") ?: "http_$status"
        val stage = field("stage")?.let { appStage(it) } ?: "request"
        return GenerateFailure(cause = cause, stage = stage, httpStatus = status)
    }

    fun from(t: Throwable): GenerateFailure = when (t) {
        is GenerateFailedException -> t.failure
        is HttpException -> fromHttp(
            t.code(),
            try { t.response()?.errorBody()?.string() } catch (e: Exception) { null }
        )
        is SocketTimeoutException, is InterruptedIOException -> GenerateFailure("timeout", "request")
        is UnknownHostException, is ConnectException, is NoRouteToHostException -> GenerateFailure("offline", "request")
        is IOException -> GenerateFailure("io_error", "request")
        is kotlinx.serialization.SerializationException -> GenerateFailure("bad_response", "request")
        else -> GenerateFailure("client_error", "request")
    }

    /** A finished episode the server marked failed: its stage and cause. */
    fun fromFailedEpisode(serverStage: String?, causeCode: String?): GenerateFailure = GenerateFailure(
        cause = causeCode?.takeIf { CODE.matches(it) } ?: "server_failed",
        stage = appStage(serverStage)
    )
}
