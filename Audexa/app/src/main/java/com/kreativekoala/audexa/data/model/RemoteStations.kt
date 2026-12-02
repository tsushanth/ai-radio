package com.kreativekoala.audexa.data.model

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * Radio stations the SERVER lists in `GET /api/config/stations`. English is the live Icecast stream (built in). Every other language
 * is a `playlist` station: today's episodes of that language, played back to back through the normal episode player. A language with
 * no episode from today or yesterday is not listed, so the app never offers an empty station.
 *
 * Pure Kotlin (no Android classes) so it runs in JVM unit tests. Until a list has been loaded no playlist station is offered, which is
 * exactly the behaviour before this feature (English only).
 */
object RemoteStations {
    private val playlistCodes = MutableStateFlow<Set<String>?>(null)
    private val versionFlow = MutableStateFlow(0)

    /** Changes every time the list changes: collect it to re-read [hasPlaylist]. */
    val version: StateFlow<Int> = versionFlow.asStateFlow()

    fun update(codes: Set<String>) {
        playlistCodes.value = codes.map { it.lowercase() }.toSet()
        versionFlow.value = versionFlow.value + 1
    }

    /** Test hook: back to the never-loaded state. */
    fun clear() {
        playlistCodes.value = null
        versionFlow.value = versionFlow.value + 1
    }

    fun hasPlaylist(code: String): Boolean = playlistCodes.value?.contains(code.lowercase()) == true

    @Serializable
    private data class StationDto(val code: String = "", val kind: String = "", val enabled: Boolean = true)

    @Serializable
    private data class StationsData(val stations: List<StationDto> = emptyList())

    @Serializable
    private data class StationsResponse(val success: Boolean = false, val data: StationsData? = null)

    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    /** Codes of the enabled playlist stations. Null when the body is not a valid answer (keep whatever list was loaded before). */
    fun parseStations(body: String?): Set<String>? {
        if (body.isNullOrBlank()) return null
        val r = runCatching { json.decodeFromString<StationsResponse>(body) }.getOrNull() ?: return null
        if (!r.success || r.data == null) return null
        return r.data.stations
            .filter { it.kind == "playlist" && it.enabled && it.code.length in 2..3 && it.code.all { c -> c in 'a'..'z' } }
            .map { it.code }
            .toSet()
    }

    data class PlaylistItem(val episodeId: String, val topicId: String, val title: String, val audioUrl: String, val durationSeconds: Int)

    @Serializable
    private data class ItemDto(
        val episodeId: String = "",
        val topicId: String = "",
        val title: String = "",
        val audioUrl: String = "",
        val durationSeconds: Int = 0,
    )

    @Serializable
    private data class PlaylistData(val items: List<ItemDto> = emptyList())

    @Serializable
    private data class PlaylistResponse(val success: Boolean = false, val data: PlaylistData? = null)

    /** The playable items of a playlist answer, in the server's order (newest first). Only https audio is kept. Null when not a valid answer. */
    fun parsePlaylist(body: String?): List<PlaylistItem>? {
        if (body.isNullOrBlank()) return null
        val r = runCatching { json.decodeFromString<PlaylistResponse>(body) }.getOrNull() ?: return null
        if (!r.success || r.data == null) return null
        return r.data.items
            .filter { it.episodeId.isNotBlank() && it.audioUrl.startsWith("https://") }
            .map { PlaylistItem(it.episodeId, it.topicId, it.title, it.audioUrl, it.durationSeconds) }
    }

    /**
     * The stations a listener sees on Home when they never chose any: their own language first (when it has a station), then English,
     * which stays on the list so the live radio is never hidden. [available] is [SupportedLanguage.radioAvailable] as codes.
     */
    fun defaultRadioLanguages(preferred: String?, available: Set<String>): Set<String> {
        val p = ContentLanguage.normalize(preferred)
        return if (p.isNotEmpty() && p != "en" && p in available) linkedSetOf(p, "en") else setOf("en")
    }
}
