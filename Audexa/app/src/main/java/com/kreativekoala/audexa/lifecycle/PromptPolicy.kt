package com.kreativekoala.audexa.lifecycle

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put

/** What the app remembers about prompts it has shown. No answers, no text. */
data class PromptHistory(
    val lastShownMs: Long = 0,
    val snoozeUntilMs: Long = 0,
    val never: Boolean = false,
    val shows: Map<String, Int> = emptyMap(),
) {
    fun toJson(): String = buildJsonObject {
        put("last", lastShownMs); put("snooze", snoozeUntilMs); put("never", never)
        put("shows", buildJsonObject { shows.forEach { (k, v) -> put(k, v) } })
    }.toString()

    companion object {
        fun fromJson(s: String?): PromptHistory = try {
            val o: JsonObject = Json.parseToJsonElement(s ?: return PromptHistory()).jsonObject
            PromptHistory(
                lastShownMs = o["last"]?.jsonPrimitive?.longOrNull ?: 0, snoozeUntilMs = o["snooze"]?.jsonPrimitive?.longOrNull ?: 0,
                never = o["never"]?.jsonPrimitive?.booleanOrNull ?: false,
                shows = o["shows"]?.jsonObject?.mapNotNull { (k, v) -> v.jsonPrimitive.intOrNull?.let { k to it } }?.toMap().orEmpty(),
            )
        } catch (e: Exception) {
            PromptHistory()
        }
    }
}

enum class PromptDenial { NEVER_ASK, SNOOZED, TOO_SOON, ALREADY_THIS_SESSION, TOO_MANY_SHOWS, UNKNOWN_FORM }

/**
 * The rate limits. A prompt is allowed only when none of these hold:
 *  - the user chose "Don't ask again",
 *  - the user dismissed one in the last [SNOOZE_DAYS] days,
 *  - any prompt was shown in the last [MIN_GAP_DAYS] days,
 *  - a prompt was already shown in this app session,
 *  - this trigger was already shown [FeedbackForm.maxShows] times.
 * Pure, so the JVM tests drive the clock.
 */
object PromptPolicy {
    const val MIN_GAP_DAYS = 3L
    const val SNOOZE_DAYS = 14L

    fun check(trigger: String, history: PromptHistory, nowMs: Long, shownThisSession: Boolean): PromptDenial? {
        val form = FeedbackForms.byTrigger(trigger) ?: return PromptDenial.UNKNOWN_FORM
        return when {
            history.never -> PromptDenial.NEVER_ASK
            nowMs < history.snoozeUntilMs -> PromptDenial.SNOOZED
            history.lastShownMs > 0 && nowMs - history.lastShownMs < MIN_GAP_DAYS * MS_PER_DAY -> PromptDenial.TOO_SOON
            shownThisSession -> PromptDenial.ALREADY_THIS_SESSION
            (history.shows[trigger] ?: 0) >= form.maxShows -> PromptDenial.TOO_MANY_SHOWS
            else -> null
        }
    }

    fun onShown(history: PromptHistory, trigger: String, nowMs: Long) =
        history.copy(lastShownMs = nowMs, shows = history.shows + (trigger to (history.shows[trigger] ?: 0) + 1))

    /** "Not now" or a tap outside: no prompt for [SNOOZE_DAYS] days. */
    fun onDismissed(history: PromptHistory, nowMs: Long) = history.copy(snoozeUntilMs = nowMs + SNOOZE_DAYS * MS_PER_DAY)

    fun onNever(history: PromptHistory) = history.copy(never = true)
}

/**
 * Limits for the exit questions ([FeedbackForms.EXIT]). They follow something the user did, so the automatic limits (gap between
 * prompts, snooze, one per session) do not hold them back. A user-requested one (the Send feedback row) always opens; one that
 * follows an action (account deleted) is skipped after "Don't ask again" and after [FeedbackForm.maxShows] shows.
 */
object ExitPolicy {
    fun check(form: FeedbackForm, history: PromptHistory, userRequested: Boolean): PromptDenial? = when {
        form.family != FeedbackForms.FAMILY_EXIT -> PromptDenial.UNKNOWN_FORM
        userRequested -> null
        history.never -> PromptDenial.NEVER_ASK
        (history.shows[form.trigger] ?: 0) >= form.maxShows -> PromptDenial.TOO_MANY_SHOWS
        else -> null
    }
}
