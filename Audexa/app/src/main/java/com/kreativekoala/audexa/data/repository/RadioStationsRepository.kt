package com.kreativekoala.audexa.data.repository

import com.kreativekoala.audexa.data.local.PreferencesManager
import com.kreativekoala.audexa.data.model.PlaylistItem
import com.kreativekoala.audexa.data.model.RadioStations
import com.kreativekoala.audexa.data.model.StationPlaylist
import com.kreativekoala.audexa.data.remote.ApiService
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Loads the radio stations the server offers (`GET /api/config/stations`) and a playlist station's episodes. Keeps a copy of the station
 * list on the phone. Never throws: on any failure the previous list stays and the built-in English station keeps working.
 */
@Singleton
class RadioStationsRepository @Inject constructor(
    private val api: ApiService,
    private val preferences: PreferencesManager
) {
    /** The saved copy first (instant, works offline), then the server's answer. Returns true when the server answered with a valid list. */
    suspend fun refresh(): Boolean {
        runCatching { preferences.loadRadioStationsCache() }
        return runCatching {
            val response = api.getStations()
            if (!response.isSuccessful) return@runCatching false
            val list = RadioStations.parse(response.body()?.string()) ?: return@runCatching false
            RadioStations.update(list)
            preferences.saveRadioStationsCache(list)
            true
        }.getOrDefault(false)
    }

    /**
     * Today's episodes of a playlist station, newest first. Failure (offline, 404 because the station was switched off, bad answer) is
     * a failed Result, never an exception. The request also tells the server the station was opened, so it can keep that language fresh.
     */
    suspend fun playlist(code: String): Result<List<PlaylistItem>> {
        if (!StationPlaylist.isValidCode(code)) return Result.failure(IllegalArgumentException("bad station code"))
        return runCatching {
            val response = api.getStationPlaylist(code)
            if (!response.isSuccessful) error("station answered ${response.code()}")
            StationPlaylist.parse(response.body()?.string()) ?: error("unreadable playlist")
        }
    }
}
