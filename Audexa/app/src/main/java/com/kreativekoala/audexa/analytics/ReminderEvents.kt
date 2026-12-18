package com.kreativekoala.audexa.analytics

/** The daily reminder events. Fixed codes only: never the chosen hour or the notification text (see docs/DATA-COLLECTION.md). */
object ReminderEvents {
    /** Which part of the app asked Android's notification permission question. */
    enum class Asker(val code: String) { REMINDER("reminder"), TOPIC_ALERTS("topic_alerts"), SETTINGS("settings") }

    fun permissionProps(allowed: Boolean, asker: Asker): Map<String, Any> =
        mapOf("result" to if (allowed) "allowed" else "denied", "asked_by" to asker.code)

    fun permission(allowed: Boolean, asker: Asker) = Analytics.track("reminder_permission", permissionProps(allowed, asker))
    fun shown() = Analytics.track("reminder_shown")
    fun tapped() = Analytics.track("reminder_tapped")
}
