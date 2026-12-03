package com.kreativekoala.audexa.analytics

/** The `rating_prompt` event: only what the server allowlist takes, from RatingKit's event name and params. */
fun ratingPromptProps(eventName: String, params: Map<String, String>): Map<String, Any> = buildMap {
    put("step", eventName.removePrefix("rating_"))
    params["reason"]?.let { put("reason", it) }
    params["attempt"]?.toIntOrNull()?.let { put("attempt", it) }
    params["likely_shown"]?.let { put("likely_shown", it) }
}
