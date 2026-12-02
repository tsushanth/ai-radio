package com.kreativekoala.audexa.data.repository

import com.kreativekoala.audexa.data.model.RemoteStations
import com.kreativekoala.audexa.data.remote.ApiService
import javax.inject.Inject
import javax.inject.Singleton

/** Loads the radio stations the server lists (playlist stations for es, pt, de ...). Never throws: on any failure the previous list stays. */
@Singleton
class RemoteStationsRepository @Inject constructor(private val api: ApiService) {
    /** True when the server answered with a valid list. */
    suspend fun refresh(): Boolean = runCatching {
        val response = api.getRadioStations()
        if (!response.isSuccessful) return@runCatching false
        val codes = RemoteStations.parseStations(response.body()?.string()) ?: return@runCatching false
        RemoteStations.update(codes)
        true
    }.getOrDefault(false)

    /** Today's items of a playlist station, newest first; empty on any failure. */
    suspend fun playlist(code: String): List<RemoteStations.PlaylistItem> = runCatching {
        val response = api.getStationPlaylist(code)
        if (!response.isSuccessful) return@runCatching emptyList()
        RemoteStations.parsePlaylist(response.body()?.string()).orEmpty()
    }.getOrDefault(emptyList())
}
