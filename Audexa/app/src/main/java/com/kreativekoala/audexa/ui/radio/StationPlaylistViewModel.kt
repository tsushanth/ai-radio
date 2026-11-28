package com.kreativekoala.audexa.ui.radio

import android.content.Context
import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.kreativekoala.audexa.R
import com.kreativekoala.audexa.data.model.PlaylistItem
import com.kreativekoala.audexa.data.model.queueAfter
import com.kreativekoala.audexa.data.repository.RadioStationsRepository
import com.kreativekoala.audexa.service.AudioManager
import com.kreativekoala.audexa.service.PlaybackError
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** What the playlist station screen shows. */
sealed interface StationPlaylistState {
    data object Loading : StationPlaylistState
    /** The station has no episodes right now (or the server switched it off). */
    data object Empty : StationPlaylistState
    /** The playlist could not be loaded (offline, server error). */
    data object Failed : StationPlaylistState
    data class Ready(val items: List<PlaylistItem>) : StationPlaylistState
}

/**
 * A playlist station: the server lists today's episodes of one language and the app plays them back to back (the audio service's queue
 * moves on by itself). No live mount, no chat: one request for the list, then ordinary episode playback.
 */
@HiltViewModel
class StationPlaylistViewModel @Inject constructor(
    @ApplicationContext private val appContext: Context,
    private val audioManager: AudioManager,
    private val repository: RadioStationsRepository,
    savedStateHandle: SavedStateHandle
) : ViewModel() {

    val code: String = savedStateHandle.get<String>("code").orEmpty()
    val stationName: String = savedStateHandle.get<String>("stationName").orEmpty()

    private val _state = MutableStateFlow<StationPlaylistState>(StationPlaylistState.Loading)
    val state: StateFlow<StationPlaylistState> = _state.asStateFlow()

    val isPlaying: StateFlow<Boolean> = audioManager.isPlaying
    val isBuffering: StateFlow<Boolean> = audioManager.isBuffering
    val currentEpisodeId: StateFlow<String?> = audioManager.currentEpisodeId
    val playbackError: StateFlow<PlaybackError?> = audioManager.playbackError

    init {
        load()
    }

    /** Loads the list and starts the first episode, unless one of this playlist is already the thing being played. */
    fun load() {
        _state.value = StationPlaylistState.Loading
        viewModelScope.launch {
            repository.playlist(code).fold(
                onSuccess = { items ->
                    if (items.isEmpty()) {
                        _state.value = StationPlaylistState.Empty
                    } else {
                        _state.value = StationPlaylistState.Ready(items)
                        val playingIndex = items.indexOfFirst { it.episodeId == audioManager.currentEpisodeId.value }
                        if (playingIndex >= 0) audioManager.setQueue(items.queueAfter(playingIndex)) else play(items, 0)
                    }
                },
                onFailure = { _state.value = StationPlaylistState.Failed }
            )
        }
    }

    /** Plays item [index] and queues the ones after it. Counted as listening to that language (source "topic", the language of the station). */
    fun play(items: List<PlaylistItem>, index: Int) {
        val item = items.getOrNull(index) ?: return
        audioManager.play(
            id = item.episodeId,
            title = item.title,
            description = appContext.getString(R.string.radio_playlist_tagline),
            audioUrl = item.audioUrl,
            source = "topic",
            topicId = item.topicId.ifEmpty { null },
            language = code
        )
        audioManager.setQueue(items.queueAfter(index))
    }

    fun togglePlayback(items: List<PlaylistItem>) {
        val current = audioManager.currentEpisodeId.value
        if (items.any { it.episodeId == current }) audioManager.togglePlayPause() else play(items, 0)
    }

    fun retryPlayback() = audioManager.retry()
}
