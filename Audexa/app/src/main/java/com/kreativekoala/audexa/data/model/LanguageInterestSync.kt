package com.kreativekoala.audexa.data.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * Body of `POST /api/language-interest`: a listener picked a language that has no podcasts yet.
 *
 * - [language]: the language asked for, two or three lowercase letters ("ko", "fil"; never the old "tl").
 * - [notify]: true only when the listener tapped "Tell me when it is available"; false for a plain pick (analytics only).
 * - [installId]: the random per-install id (not tied to any account), sent ONLY when nobody is signed in. A signed-in listener sends
 *   the session token instead (Authorization: Bearer, added by the existing token interceptor), and the server takes the user from it.
 * Nothing else: no email, name, device or location.
 */
@Serializable
data class LanguageInterestRequest(
    val language: String,
    val notify: Boolean,
    @SerialName("install_id") val installId: String? = null,
)

/** A request that could not be sent yet (offline, server error). Only the two facts are saved: who asks is worked out when it is sent. */
data class PendingInterest(val code: String, val notify: Boolean)

/** What happened to one send. */
enum class SendOutcome { SENT, RETRY_LATER, DROP }

object LanguageInterestRules {
    private val CODE = Regex("[a-z]{2,3}")
    const val MAX_PENDING = 10

    fun requestFor(language: SupportedLanguage, notify: Boolean, hasSessionToken: Boolean, installId: String): LanguageInterestRequest =
        LanguageInterestRequest(
            language = language.code,
            notify = notify,
            installId = if (hasSessionToken) null else installId,
        )

    /** [httpCode] is null when the request never got an answer (offline, timeout). 2xx is stored; other 4xx are refusals that a retry cannot fix. */
    fun classify(httpCode: Int?): SendOutcome = when {
        httpCode == null -> SendOutcome.RETRY_LATER
        httpCode in 200..299 -> SendOutcome.SENT
        httpCode == 401 || httpCode == 408 || httpCode == 429 -> SendOutcome.RETRY_LATER // 401: the session is being renewed
        httpCode in 400..499 -> SendOutcome.DROP
        else -> SendOutcome.RETRY_LATER
    }

    fun encode(list: List<PendingInterest>): String = list.joinToString(",") { "${it.code}:${if (it.notify) 1 else 0}" }

    fun decode(saved: String?): List<PendingInterest> = saved.orEmpty().split(',').mapNotNull { part ->
        val code = part.substringBefore(':').trim()
        if (!CODE.matches(code)) null else PendingInterest(code, part.substringAfter(':', "").trim() == "1")
    }.distinctBy { it.code }.take(MAX_PENDING)

    /** One waiting request per language; an opt-in is never downgraded to a plain pick. The oldest ones go first when the list is full. */
    fun enqueue(list: List<PendingInterest>, item: PendingInterest): List<PendingInterest> {
        val existing = list.firstOrNull { it.code == item.code }
        val merged = PendingInterest(item.code, item.notify || existing?.notify == true)
        return (list.filter { it.code != item.code } + merged).takeLast(MAX_PENDING)
    }
}

/** What the "Tell me when it is available" tap leads to. */
enum class OptInNext {
    /** Ask for the notification permission now (Android 13+, only after the tap, and only when a push could actually be sent). */
    REQUEST_PERMISSION,
    /** A push can be sent later: permission is there and the device has a push token. */
    PUSH_READY,
    /** No push (no token, or permission refused): the app shows a message next time it is opened. */
    IN_APP_ONLY,
}

object OptIn {
    /**
     * @param tokenAvailable the device has a push token the existing registration path can send to the server. Without one a
     * permission prompt would promise something the app cannot deliver, so it is not shown.
     */
    fun afterTap(sdkInt: Int, permissionGranted: Boolean, tokenAvailable: Boolean): OptInNext = when {
        !tokenAvailable -> OptInNext.IN_APP_ONLY
        sdkInt < 33 || permissionGranted -> OptInNext.PUSH_READY
        else -> OptInNext.REQUEST_PERMISSION
    }

    fun afterPermission(granted: Boolean): OptInNext = if (granted) OptInNext.PUSH_READY else OptInNext.IN_APP_ONLY
}

/** The "<language> is now available" card: for languages the listener asked to hear about that the server now lists. */
object AvailabilityCards {
    fun ready(optedIn: Set<String>, isLive: (String) -> Boolean): List<SupportedLanguage> =
        optedIn.mapNotNull { code -> SupportedLanguage.entries.firstOrNull { it.code == code } }
            .filter { it.podcastAvailable && isLive(it.code) }
}

/**
 * Sends interest requests and keeps the ones that could not be sent. Pure Kotlin: the network, the stored queue and the "who is
 * signed in" lookup are passed in, so every case (signed in or out, opt-in or not, offline) runs in unit tests.
 */
class LanguageInterestSync(
    private val hasSessionToken: suspend () -> Boolean,
    private val installId: suspend () -> String,
    /** The HTTP status, or null when the request got no answer. */
    private val post: suspend (LanguageInterestRequest) -> Int?,
    private val loadPending: suspend () -> String?,
    private val savePending: suspend (String) -> Unit,
    /** The Profile switch "Share anonymous usage statistics". Off: a plain pick (analytics only) is not sent at all; an opt-in still is, the listener asked for it. */
    private val analyticsEnabled: () -> Boolean = { true },
) {
    /** Sends now; on failure the request waits in the queue for [flush]. Returns what happened. */
    suspend fun record(language: SupportedLanguage, notify: Boolean): SendOutcome {
        val outcome = send(PendingInterest(language.code, notify))
        if (outcome == SendOutcome.RETRY_LATER) {
            val queue = LanguageInterestRules.decode(loadPending())
            savePending(LanguageInterestRules.encode(LanguageInterestRules.enqueue(queue, PendingInterest(language.code, notify))))
        } else {
            flush() // the connection works: send what was waiting
        }
        return outcome
    }

    /** Tries every waiting request once. Sent and refused ones leave the queue; the others stay. */
    suspend fun flush() {
        val queue = LanguageInterestRules.decode(loadPending())
        if (queue.isEmpty()) return
        val left = queue.filter { send(it) == SendOutcome.RETRY_LATER }
        savePending(LanguageInterestRules.encode(left))
    }

    private suspend fun send(item: PendingInterest): SendOutcome {
        val language = SupportedLanguage.entries.firstOrNull { it.code == item.code } ?: return SendOutcome.DROP
        if (!item.notify && !analyticsEnabled()) return SendOutcome.DROP
        val request = LanguageInterestRules.requestFor(language, item.notify, hasSessionToken(), installId())
        return LanguageInterestRules.classify(runCatching { post(request) }.getOrNull())
    }
}
