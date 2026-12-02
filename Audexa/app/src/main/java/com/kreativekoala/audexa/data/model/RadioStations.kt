package com.kreativekoala.audexa.data.model

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * The radio stations the SERVER offers: `GET /api/config/stations`. English is the live Icecast mount; every other station is a
 * "playlist" (today's episodes of that language played back to back) or, if the server ever adds one, a "live" mount. A station is
 * listed only while its language is switched on and has audio, so a server-side change shows up in the app without a release.
 *
 * Pure Kotlin (no Android classes) so it runs in JVM unit tests. Until a list has been loaded (network or the copy saved by the last
 * successful load) nothing but the built-in English station exists, exactly as before this feature.
 */
object RadioStations {
    enum class Kind { LIVE, PLAYLIST }

    /** [streamUrl] is set for live stations only. The playlist address is built by the app from [code] (never taken from the server text). */
    data class Station(val code: String, val kind: Kind, val streamUrl: String?)

    private val stations = MutableStateFlow<Map<String, Station>?>(null)
    private val versionFlow = MutableStateFlow(0)

    /** Changes every time the list changes: collect it to re-read [forCode] / [SupportedLanguage.radioAvailable]. */
    val version: StateFlow<Int> = versionFlow.asStateFlow()

    val isLoaded: Boolean get() = stations.value != null

    fun update(list: List<Station>) {
        stations.value = list.associateBy { it.code }
        versionFlow.value = versionFlow.value + 1
    }

    /** Test hook: back to the never-loaded state. */
    fun clear() {
        stations.value = null
        versionFlow.value = versionFlow.value + 1
    }

    fun forCode(code: String): Station? = stations.value?.get(code.lowercase())

    // ---------------------------------------------------------------- parsing

    @Serializable
    private data class StationDto(
        val code: String = "",
        val kind: String = "",
        val streamUrl: String? = null,
        val enabled: Boolean = true,
    )

    @Serializable
    private data class StationsDataDto(val stations: List<StationDto> = emptyList())

    @Serializable
    private data class StationsResponseDto(val success: Boolean = false, val data: StationsDataDto? = null)

    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    private val CODE = Regex("[a-z]{2,3}")

    /** Only https audio and streams are ever played. */
    internal fun isSafeUrl(url: String?): Boolean = url != null && url.startsWith("https://") && url.length < 2048 && url.none { it.isWhitespace() }

    /**
     * Parses the server answer. Null when it is not a valid answer (keep whatever list was loaded before). Stations that are disabled,
     * have an unknown kind, a bad code, or are "live" without a safe stream address are dropped.
     */
    fun parse(body: String?): List<Station>? {
        if (body.isNullOrBlank()) return null
        val r = runCatching { json.decodeFromString<StationsResponseDto>(body) }.getOrNull() ?: return null
        if (!r.success || r.data == null) return null
        return r.data.stations.mapNotNull { dto ->
            val code = dto.code.lowercase()
            if (!dto.enabled || !CODE.matches(code)) return@mapNotNull null
            when (dto.kind) {
                "live" -> if (isSafeUrl(dto.streamUrl)) Station(code, Kind.LIVE, dto.streamUrl) else null
                "playlist" -> Station(code, Kind.PLAYLIST, null)
                else -> null
            }
        }.distinctBy { it.code }
    }

    /** Saved on the phone so the stations are known before the network answers: "es:p,xx:l=https://..." (live mounts carry their address). */
    fun encode(list: Collection<Station>): String = list.joinToString(",") {
        if (it.kind == Kind.PLAYLIST) "${it.code}:p" else "${it.code}:l=${it.streamUrl}"
    }

    fun decode(saved: String?): List<Station> = saved.orEmpty().split(',').mapNotNull { part ->
        val code = part.substringBefore(':').trim()
        val rest = part.substringAfter(':', "").trim()
        if (!CODE.matches(code)) return@mapNotNull null
        when {
            rest == "p" -> Station(code, Kind.PLAYLIST, null)
            rest.startsWith("l=") && isSafeUrl(rest.removePrefix("l=")) -> Station(code, Kind.LIVE, rest.removePrefix("l="))
            else -> null
        }
    }
}

/** One episode of a playlist station: `GET /api/config/stations/{code}/playlist`. */
data class PlaylistItem(
    val episodeId: String,
    val topicId: String,
    val title: String,
    val audioUrl: String,
    val durationSeconds: Int?,
    val date: String,
)

object StationPlaylist {
    @Serializable
    private data class ItemDto(
        val episodeId: String = "",
        val topicId: String = "",
        val title: String = "",
        val audioUrl: String = "",
        val durationSeconds: Double? = null,
        val date: String = "",
    )

    @Serializable
    private data class DataDto(val items: List<ItemDto> = emptyList())

    @Serializable
    private data class ResponseDto(val success: Boolean = false, val data: DataDto? = null)

    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    /** Station codes are two or three lowercase letters; anything else is never put into a request address. */
    fun isValidCode(code: String): Boolean = code.length in 2..3 && code.all { it in 'a'..'z' }

    /** Null when the body is not a valid answer; otherwise the playable items (https audio, an id) in server order, newest first. */
    fun parse(body: String?): List<PlaylistItem>? {
        if (body.isNullOrBlank()) return null
        val r = runCatching { json.decodeFromString<ResponseDto>(body) }.getOrNull() ?: return null
        if (!r.success || r.data == null) return null
        return r.data.items
            .filter { it.episodeId.isNotBlank() && RadioStations.isSafeUrl(it.audioUrl) }
            .distinctBy { it.episodeId }
            .map { PlaylistItem(it.episodeId, it.topicId, it.title, it.audioUrl, it.durationSeconds?.takeIf { s -> s > 0 && s < 86_400 }?.toInt(), it.date) }
    }
}

/** What the playlist player hands to the audio service for item [index]: nothing before it, everything after it as the queue. */
fun List<PlaylistItem>.queueAfter(index: Int): List<com.kreativekoala.audexa.service.QueueItem> =
    drop(index + 1).map { com.kreativekoala.audexa.service.QueueItem(it.episodeId, it.title, it.audioUrl, it.topicId, it.durationSeconds ?: 0) }
