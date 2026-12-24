package com.kreativekoala.audexa.lifecycle

import androidx.annotation.StringRes
import com.kreativekoala.audexa.R
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** One option of a question: the id is what the server stores (an allow-list, never text), the label is shown to the user. */
data class FormOption(val id: String, @StringRes val label: Int)

/**
 * One question per prompt, one answer, optional note. Triggers are the contract with the app's hooks; families and option ids
 * must pass the server's checks (`^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$`, families friction | return).
 */
data class FeedbackForm(
    val trigger: String,
    val family: String,
    @StringRes val question: Int,
    val options: List<FormOption>,
    /** Prompts of this trigger shown over the life of the install (the policy also spaces them out). */
    val maxShows: Int,
    /** How long after the moment the prompt may still appear; later it is dropped (the moment has passed). */
    val expiresAfterMs: Long,
    /** Wait before showing, so the user can press Retry first; the prompt is cancelled if audio starts meanwhile. */
    val delayMs: Long,
)

object FeedbackForms {
    const val TRIGGER_RADIO_UNREACHABLE = "radio_unreachable"
    const val TRIGGER_PLAYBACK_ERROR = "playback_error"
    const val TRIGGER_EPISODE_LOAD_FAILED = "episode_load_failed"
    const val TRIGGER_RETURN = "return_after_inactivity"

    /** Days away before the "welcome back" question may appear on the next open. */
    const val RETURN_AFTER_DAYS = 14L

    private val problemOptions = listOf(
        FormOption("no_sound", R.string.lifecycle_a_no_sound),
        FormOption("cant_load", R.string.lifecycle_a_cant_load),
        FormOption("too_slow", R.string.lifecycle_a_too_slow),
        FormOption("other", R.string.lifecycle_a_other),
    )

    private fun problem(trigger: String) = FeedbackForm(
        trigger = trigger, family = "friction", question = R.string.lifecycle_q_problem, options = problemOptions,
        maxShows = 2, expiresAfterMs = 3 * 60_000L, delayMs = 8_000L,
    )

    val ALL: List<FeedbackForm> = listOf(
        problem(TRIGGER_RADIO_UNREACHABLE),
        problem(TRIGGER_PLAYBACK_ERROR),
        problem(TRIGGER_EPISODE_LOAD_FAILED),
        FeedbackForm(
            trigger = TRIGGER_RETURN, family = "return", question = R.string.lifecycle_q_return,
            options = listOf(
                FormOption("not_working", R.string.lifecycle_a_not_working),
                FormOption("forgot", R.string.lifecycle_a_forgot),
                FormOption("other_app", R.string.lifecycle_a_other_app),
                FormOption("busy", R.string.lifecycle_a_busy),
            ),
            maxShows = 1, expiresAfterMs = 5 * 60_000L, delayMs = 5_000L,
        ),
    )

    fun byTrigger(trigger: String): FeedbackForm? = ALL.firstOrNull { it.trigger == trigger }

    // ---- exit questions ("why are you leaving?"), owner 2026-12-23 ----
    // Kept out of [ALL]: they are asked because the user did something (tapped Send feedback, deleted the account), so the automatic
    // limits of [PromptPolicy] do not apply; [ExitPolicy] does. Same endpoint and wire format as UserSignalKit's EXIT family.
    const val FAMILY_EXIT = "exit"
    const val TRIGGER_SETTINGS = "settings_feedback"
    const val TRIGGER_DELETE = "delete_account"

    val EXIT: List<FeedbackForm> = listOf(
        FeedbackForm(
            trigger = TRIGGER_SETTINGS, family = FAMILY_EXIT, question = R.string.lifecycle_q_exit_settings,
            options = listOf(
                FormOption("not_working", R.string.lifecycle_a_broken_now),
                FormOption("episodes", R.string.lifecycle_a_episodes),
                FormOption("voice", R.string.lifecycle_a_voice),
                FormOption("missing_feature", R.string.lifecycle_a_missing),
                FormOption("price", R.string.lifecycle_a_price),
                FormOption("other", R.string.lifecycle_a_other),
            ),
            // The user asked for it: every tap opens the question.
            maxShows = Int.MAX_VALUE, expiresAfterMs = 60_000L, delayMs = 0L,
        ),
        FeedbackForm(
            trigger = TRIGGER_DELETE, family = FAMILY_EXIT, question = R.string.lifecycle_q_exit_delete,
            options = listOf(
                FormOption("episodes", R.string.lifecycle_a_episodes),
                FormOption("not_working", R.string.lifecycle_a_not_working),
                FormOption("privacy", R.string.lifecycle_a_privacy),
                FormOption("other_app", R.string.lifecycle_a_other_app),
                FormOption("price", R.string.lifecycle_a_price),
                FormOption("other", R.string.lifecycle_a_other),
            ),
            maxShows = 1, expiresAfterMs = 5 * 60_000L, delayMs = 0L,
        ),
    )

    fun exitByTrigger(trigger: String): FeedbackForm? = EXIT.firstOrNull { it.trigger == trigger }

    /** The prompt trigger for a failure the user sees. Playback errors split into the live radio and episodes. */
    fun triggerForPlayback(source: String): String =
        if (source == "stream") TRIGGER_RADIO_UNREACHABLE else TRIGGER_PLAYBACK_ERROR
}

/** Wire format of POST {base}/v1/signal (answer and aggregate counter). Pure, so the exact keys are pinned by tests. */
object FeedbackPayload {
    const val NOTE_MAX = 300
    val ANSWER_KEYS = setOf("app", "type", "form", "trigger", "answer", "note", "sig_id", "app_version", "os_sdk", "locale", "ctx")
    val EVENT_KEYS = setOf("app", "type", "form", "trigger", "event", "n")

    fun answer(
        form: FeedbackForm, optionId: String, note: String?, installId: String, appVersion: String, osSdk: Int,
        locale: String, screen: String?, error: String?,
    ): String? {
        if (form.options.none { it.id == optionId }) return null
        val cleanNote = note?.trim()?.take(NOTE_MAX)?.takeIf { it.isNotEmpty() }
        val ctx: JsonObject = buildJsonObject {
            screen?.let { put("screen", it) }
            error?.let { put("error", it) }
        }
        return buildJsonObject {
            put("app", HeartbeatPayload.APP); put("type", "answer"); put("form", form.family); put("trigger", form.trigger)
            put("answer", JsonArray(listOf(JsonPrimitive(optionId))))
            cleanNote?.let { put("note", it) }
            put("sig_id", installId); put("app_version", appVersion.take(32)); put("os_sdk", osSdk)
            put("locale", locale.take(8)); put("ctx", ctx)
        }.toString()
    }

    val EXIT_ANSWER_KEYS = setOf("app", "type", "form", "trigger", "answer", "note", "app_version", "os_sdk", "locale")

    /**
     * An exit answer: no install id (sig_id) and no context (last screen, last error), so it cannot be joined to the install record.
     * Only the trigger, the chosen option id, the optional note, app version, Android SDK and language.
     */
    fun exitAnswer(form: FeedbackForm, optionId: String, note: String?, appVersion: String, osSdk: Int, locale: String): String? {
        if (form.family != FeedbackForms.FAMILY_EXIT || form.options.none { it.id == optionId }) return null
        val cleanNote = note?.trim()?.take(NOTE_MAX)?.takeIf { it.isNotEmpty() }
        return buildJsonObject {
            put("app", HeartbeatPayload.APP); put("type", "answer"); put("form", form.family); put("trigger", form.trigger)
            put("answer", JsonArray(listOf(JsonPrimitive(optionId))))
            cleanNote?.let { put("note", it) }
            put("app_version", appVersion.take(32)); put("os_sdk", osSdk); put("locale", locale.take(8))
        }.toString()
    }

    /** event = shown | answered | dismissed | ignored. One per prompt, aggregate only on the server (no id, no text). */
    fun event(form: FeedbackForm, event: String): String = buildJsonObject {
        put("app", HeartbeatPayload.APP); put("type", "event"); put("form", form.family); put("trigger", form.trigger)
        put("event", event); put("n", 1)
    }.toString()
}
