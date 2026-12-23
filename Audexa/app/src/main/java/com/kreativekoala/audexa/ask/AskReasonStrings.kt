package com.kreativekoala.audexa.ask

import android.content.Context
import androidx.annotation.StringRes
import com.kreativekoala.audexa.R

/** The app's own (translated) wording for the server's reason codes and for each failure kind. Pure lookup, no state. */
object AskReasonStrings {
    /** The string for a reason code from [AskReasons.ALL]; null for anything else. Several codes share one sentence, as on the server. */
    @StringRes
    fun reasonRes(code: String?): Int? = when (AskReasons.known(code)) {
        "too_short" -> R.string.ask_reason_too_short
        "too_long" -> R.string.ask_reason_too_long
        "unsafe_text" -> R.string.ask_reason_unsafe_text
        "advice" -> R.string.ask_reason_advice
        "unsafe", "illegal", "abuse", "rejected" -> R.string.ask_reason_cannot
        "pii", "private_person" -> R.string.ask_reason_private
        "injection" -> R.string.ask_reason_injection
        "nonsense" -> R.string.ask_reason_nonsense
        "not_news" -> R.string.ask_reason_not_news
        "language_unavailable" -> R.string.ask_reason_language_unavailable
        "no_coverage" -> R.string.ask_reason_no_coverage
        "interrupted" -> R.string.ask_reason_interrupted
        "daily_limit" -> R.string.ask_reason_daily_limit
        "studio_busy" -> R.string.ask_reason_studio_busy
        "could_not_ground" -> R.string.ask_reason_could_not_ground
        "failed" -> R.string.ask_reason_failed
        else -> null
    }

    @StringRes
    fun kindRes(kind: AskFailureKind): Int = when (kind) {
        AskFailureKind.INPUT -> R.string.ask_err_input
        AskFailureKind.LIMITED -> R.string.ask_err_limited
        AskFailureKind.UNAVAILABLE -> R.string.ask_unavailable
        AskFailureKind.NOT_FOUND -> R.string.ask_err_not_found
        AskFailureKind.OFFLINE -> R.string.ask_err_offline
        AskFailureKind.TIMEOUT -> R.string.ask_err_timeout
        AskFailureKind.SERVER -> R.string.ask_err_server
        AskFailureKind.REFUSED -> R.string.ask_err_refused
        AskFailureKind.NO_COVERAGE -> R.string.ask_err_no_coverage
        AskFailureKind.FAILED -> R.string.ask_err_failed
    }

    /** The sentence to show for [failure] in the context's language (see [AskFailure.text] for the order). */
    fun text(context: Context, failure: AskFailure): String = when (val t = failure.text()) {
        is AskText.Reason -> reasonText(context, t.code) ?: context.getString(kindRes(failure.kind))
        is AskText.Server -> t.text
        is AskText.Kind -> context.getString(kindRes(t.kind))
    }

    private fun reasonText(context: Context, code: String): String? {
        val res = reasonRes(code) ?: return null
        return when (res) {
            // Same limits the server checks (MIN_REQUEST / MAX_REQUEST).
            R.string.ask_reason_too_short -> context.getString(res, AskParsing.MIN_CHARS)
            R.string.ask_reason_too_long -> context.getString(res, AskParsing.DEFAULT_MAX_CHARS)
            else -> context.getString(res)
        }
    }
}
