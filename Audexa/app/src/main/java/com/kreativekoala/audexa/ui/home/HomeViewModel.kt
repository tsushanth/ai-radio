package com.kreativekoala.audexa.ui.home

import android.content.Context
import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.kreativekoala.audexa.R
import com.kreativekoala.audexa.data.local.PreferencesManager
import com.kreativekoala.audexa.data.model.*
import com.kreativekoala.audexa.data.repository.PodcastRepository
import com.kreativekoala.audexa.data.repository.TopicRepository
import com.kreativekoala.audexa.service.AudioManager
import com.kreativekoala.audexa.service.QueueItem
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import com.kreativekoala.audexa.util.CategoryTitles
import java.text.SimpleDateFormat
import java.util.*
import javax.inject.Inject

@HiltViewModel
class HomeViewModel @Inject constructor(
    @ApplicationContext private val context: Context,
    private val podcastRepository: PodcastRepository,
    private val topicRepository: TopicRepository,
    private val preferencesManager: PreferencesManager,
    private val audioManager: AudioManager,
    private val radioReminderManager: com.kreativekoala.audexa.service.RadioReminderManager,
    private val remoteStations: com.kreativekoala.audexa.data.repository.RemoteStationsRepository
) : ViewModel() {

    companion object {
        private const val TAG = "HomeViewModel"
        private const val FIRST_AUDIO_WAIT_MS = 6_000L
    }

    // UI State
    private val _selectedTab = MutableStateFlow(0)
    val selectedTab = _selectedTab.asStateFlow()

    private val _userName = MutableStateFlow("")
    val userName = _userName.asStateFlow()

    private val _userEmail = MutableStateFlow("")
    val userEmail = _userEmail.asStateFlow()

    private val _topics = MutableStateFlow<List<Topic>>(emptyList())
    val topics = _topics.asStateFlow()

    private val _keepListening = MutableStateFlow<List<Episode>>(emptyList())
    val keepListening = _keepListening.asStateFlow()

    private val _discoverCategories = MutableStateFlow<List<DiscoverCategory>>(emptyList())
    val discoverCategories = _discoverCategories.asStateFlow()

    private val _isLoading = MutableStateFlow(false)
    val isLoading = _isLoading.asStateFlow()

    private val _error = MutableStateFlow<String?>(null)
    val error = _error.asStateFlow()

    // Bookmarked and hidden topics from preferences
    val bookmarkedTopicIds = preferencesManager.bookmarkedTopics
    val hiddenTopicIds = preferencesManager.hiddenTopics
    val radioLanguages = preferencesManager.radioLanguages
    /** Exposed so HomeScreen can decide whether to show a "Trending in <locale>" row. */
    val preferredLanguage = preferencesManager.preferredLanguage

    /**
     * Plays a language's playlist station: today's episodes of that language back to back, through the normal player (the queue
     * advances by itself). [onUnavailable] runs when the station has nothing playable (offline, or the day's episodes are gone).
     */
    fun playStation(code: String, onUnavailable: () -> Unit) {
        viewModelScope.launch {
            val items = remoteStations.playlist(code)
            val first = items.firstOrNull()
            if (first == null) {
                // The station list may be stale (a day old); refresh it so the banner goes away if the station is really gone.
                remoteStations.refresh()
                onUnavailable()
                return@launch
            }
            playItems(code, items)
        }
    }

    private fun playItems(code: String, items: List<RemoteStations.PlaylistItem>) {
        val first = items.first()
        audioManager.play(
            id = first.episodeId, title = first.title, description = "", audioUrl = first.audioUrl,
            source = "topic", topicId = first.topicId.ifEmpty { null }, language = code
        )
        audioManager.setQueue(items.drop(1).map {
            QueueItem(it.episodeId, it.title, it.audioUrl, it.topicId, it.durationSeconds)
        })
    }

    /**
     * The first audio after "Start" or sign-in: the station of the saved language when its episodes are made daily (see [FirstStart]),
     * otherwise, or when that station does not answer in time, the English live radio. Does nothing if the listener already started
     * something while the station was loading.
     */
    fun startFirstAudio(openEnglishRadio: () -> Unit) {
        viewModelScope.launch {
            val code = preferencesManager.preferredLanguage.first()
            if (!FirstStart.startsWithOwnStation(code)) {
                openEnglishRadio()
                return@launch
            }
            val items = withTimeoutOrNull(FIRST_AUDIO_WAIT_MS) { remoteStations.playlist(code) }.orEmpty()
            if (audioManager.isPlaying.value || audioManager.isBuffering.value) return@launch
            if (items.isNotEmpty()) playItems(code, items) else openEnglishRadio()
        }
    }

    // Visible topics (filter out hidden)
    val visibleTopics: Flow<List<Topic>> = combine(
        _topics,
        hiddenTopicIds
    ) { topics, hidden ->
        topics.filter { it.id !in hidden }
    }

    // Bookmarked topics
    val bookmarkedTopics: Flow<List<Topic>> = combine(
        _topics,
        bookmarkedTopicIds,
        hiddenTopicIds
    ) { topics, bookmarked, hidden ->
        topics.filter { it.id in bookmarked && it.id !in hidden }
    }

    // Currently playing topic ID (for showing "Playing" indicator on tiles)
    val playingTopicId: Flow<String?> = combine(
        audioManager.currentShowId,
        audioManager.isPlaying
    ) { showId, isPlaying ->
        if (isPlaying) showId else null
    }

    val todayLabel: String
        get() {
            val dateFormat = SimpleDateFormat("EEEE, MMM d", Locale.getDefault())
            return dateFormat.format(Date())
        }

    // Declared before init: init reads it through categoryTitle().
    /** Category id -> name from the server, in the listening language (see TopicRepository.getCachedCategoryNames). */
    private var categoryNames: Map<String, String> = topicRepository.getCachedCategoryNames()

    init {
        // Load cached topics immediately for instant UI display
        loadCachedTopics()
        loadUserInfo()
        loadData()
        reloadTopicsOnLanguageChange()
    }

    /**
     * The topic list depends on the language (the additional languages offer only some topics). Without this the list from the
     * previous language stayed on screen until the app restarted, and generating one of its other topics always failed.
     */
    private fun reloadTopicsOnLanguageChange() {
        viewModelScope.launch {
            preferencesManager.preferredLanguage
                .map { com.kreativekoala.audexa.util.TextLanguageSource.forRequest(it) }
                .distinctUntilChanged()
                .drop(1) // the current language is loaded by init
                .collect { loadData() }
        }
    }

    /**
     * Load cached topics from repository for instant UI display
     */
    private fun loadCachedTopics() {
        val cached = topicRepository.getCachedTopics()
        if (cached != null && cached.isNotEmpty()) {
            _topics.value = cached
            updateDiscoverCategories(cached)
            Log.d(TAG, "📦 Loaded ${cached.size} cached topics for instant display")
        }
    }

    /**
     * Title of a Discover section: the server's name (same language as the topic names in the row), else the app's own string for
     * the known category ids, else the id with a capital letter. It used to be only the last, so every title was English.
     */
    private fun categoryTitle(categoryId: String): String =
        categoryNames[categoryId]?.takeIf { it.isNotBlank() }
            ?: CategoryTitles.resFor(categoryId)?.let { context.getString(it) }
            ?: categoryId.replaceFirstChar { it.uppercase() }

    /**
     * Update discover categories from topics
     */
    private fun updateDiscoverCategories(topics: List<Topic>) {
        val grouped = topics.groupBy { it.category }
        _discoverCategories.value = grouped.map { (category, categoryTopics) ->
            DiscoverCategory(
                title = categoryTitle(category),
                shows = categoryTopics.map { topic ->
                    Show(
                        id = topic.id,
                        title = topic.name,
                        description = topic.description,
                        category = topic.category,
                        imageColor = topic.color,
                        episodeCount = topic.targetDurationMinutes
                    )
                }
            )
        }.sortedBy { it.title }
    }

    private fun loadUserInfo() {
        viewModelScope.launch {
            preferencesManager.userName.collect { name ->
                _userName.value = name ?: "there"
            }
        }
        viewModelScope.launch {
            preferencesManager.userEmail.collect { email ->
                _userEmail.value = email ?: ""
            }
        }
    }

    fun loadData() {
        viewModelScope.launch {
            _isLoading.value = true
            _error.value = null

            // Fetch topics from server (will update cache automatically)
            // Topics are already loaded from cache in init, so this updates in background
            val bookmarked = preferencesManager.bookmarkedTopics.first()
            // Use the user's preferred language so JP/ES/etc. users see
            // localized topic names + locale-specific topics (e.g. 日本ニュース
            // instead of "Daily News Brief") — backend applies
            // `localized_names[language]` when given lang=ja.
            // Chinese carries its script (zh-TW / zh-HK for a Traditional Chinese app) so names and categories come back Traditional.
            val lang = com.kreativekoala.audexa.util.TextLanguageSource.forRequest(preferencesManager.preferredLanguage.first())
            Log.d(TAG, "Loading topics with lang=$lang, bookmarked=$bookmarked")
            topicRepository.getTopics(lang)
                .onSuccess { response ->
                    val serverTopics = response.data?.topics ?: emptyList()
                    Log.d(TAG, "Server returned ${serverTopics.size} topics: ${serverTopics.map { it.id }}")
                    val newCategoryNames = response.data?.categories?.associate { it.id to it.name }.orEmpty()
                    val categoryNamesChanged = newCategoryNames.isNotEmpty() && newCategoryNames != categoryNames
                    if (newCategoryNames.isNotEmpty()) categoryNames = newCategoryNames
                    // Same ids can come back with different text when the listening language changed (cs -> sv offer the same
                    // 12 topics), so compare names and descriptions too, not only the ids.
                    val currentTopicIds = _topics.value.map { Triple(it.id, it.name, it.description) }.toSet()
                    val newTopicIds = serverTopics.map { Triple(it.id, it.name, it.description) }.toSet()

                    // Only update UI if topics changed (server takes precedence)
                    if (newTopicIds != currentTopicIds || categoryNamesChanged || _topics.value.isEmpty()) {
                        _topics.value = serverTopics
                        updateDiscoverCategories(serverTopics)
                        Log.d(TAG, "✅ Updated topics from server: ${serverTopics.size} topics")
                    } else {
                        Log.d(TAG, "✅ Topics unchanged from server")
                    }
                }
                .onFailure { e ->
                    Log.e(TAG, "❌ Failed to load topics from server: ${e.message}")
                    // If we already have cached topics, we're fine
                    if (_topics.value.isEmpty()) {
                        _error.value = e.message
                    }
                }

            // Load episodes for "Keep Listening" section
            val email = _userEmail.value
            if (email.isNotEmpty()) {
                podcastRepository.getEpisodes(email)
                    .onSuccess { response ->
                        _keepListening.value = response.episodes.take(5)
                    }
                    .onFailure { e ->
                        Log.e(TAG, "Failed to load episodes: ${e.message}")
                    }
            }

            // Note: Discover categories are generated from topics in updateDiscoverCategories()
            // This ensures show IDs match topic IDs for proper functionality (bookmarks, hide, etc.)

            _isLoading.value = false
        }
    }

    fun selectTab(index: Int) {
        _selectedTab.value = index
    }

    fun toggleBookmark(topicId: String) {
        viewModelScope.launch {
            val current = bookmarkedTopicIds.first()
            val wasBookmarked = topicId in current
            val updated = if (wasBookmarked) {
                current - topicId
            } else {
                current + topicId
            }
            preferencesManager.setBookmarkedTopics(updated)

            // Keep the radio reminder schedule aligned with the bookmark set.
            if (wasBookmarked) {
                radioReminderManager.cancelForTopic(topicId)
            } else {
                radioReminderManager.refresh()
            }
        }
    }

    fun hideTopic(topicId: String) {
        viewModelScope.launch {
            val current = hiddenTopicIds.first()
            preferencesManager.setHiddenTopics(current + topicId)
        }
    }

    fun playEpisode(episode: Episode) {
        audioManager.play(episode)
    }

    // Topic suggestion
    private val _suggestTopicResult = MutableStateFlow<SuggestTopicResult>(SuggestTopicResult.Idle)
    val suggestTopicResult = _suggestTopicResult.asStateFlow()

    fun suggestTopic(topicName: String, description: String?) {
        viewModelScope.launch {
            _suggestTopicResult.value = SuggestTopicResult.Loading
            val language = preferencesManager.preferredLanguage.first()
            topicRepository.suggestTopic(
                com.kreativekoala.audexa.data.remote.SuggestTopicRequest(
                    topicName = topicName,
                    language = language,
                    description = description?.takeIf { it.isNotBlank() }
                )
            ).onSuccess {
                // Anonymous stats: that a suggestion was sent, never its text
                com.kreativekoala.audexa.analytics.Analytics.track(
                    "topic_suggest_submitted",
                    mapOf("language" to com.kreativekoala.audexa.analytics.AnalyticsEngine.cleanLang(language))
                )
                _suggestTopicResult.value = SuggestTopicResult.Success
            }.onFailure { e ->
                com.kreativekoala.audexa.analytics.Analytics.track("error_shown", mapOf("code" to "suggest_failed"))
                _suggestTopicResult.value = SuggestTopicResult.Error(e.message ?: context.getString(R.string.home_suggest_topic_failed))
            }
        }
    }

    fun resetSuggestTopicResult() {
        _suggestTopicResult.value = SuggestTopicResult.Idle
    }
}

sealed class SuggestTopicResult {
    object Idle : SuggestTopicResult()
    object Loading : SuggestTopicResult()
    object Success : SuggestTopicResult()
    data class Error(val message: String) : SuggestTopicResult()
}
