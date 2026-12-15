package com.kreativekoala.audexa.data.repository

import com.kreativekoala.audexa.data.model.*
import com.kreativekoala.audexa.data.remote.*
import javax.inject.Inject
import javax.inject.Singleton
import java.util.*

@Singleton
class PodcastRepository @Inject constructor(
    private val apiService: ApiService
) {
    suspend fun getEpisodes(
        userId: String,
        limit: Int = 10,
        offset: Int = 0
    ): Result<EpisodesResponse> = runCatching {
        apiService.getEpisodes(userId, limit, offset)
    }

    suspend fun getForYou(userId: String): Result<ForYouResponse> = runCatching {
        apiService.getForYou(userId)
    }

    suspend fun getDiscover(): Result<DiscoverResponse> = runCatching {
        apiService.getDiscover()
    }
}
