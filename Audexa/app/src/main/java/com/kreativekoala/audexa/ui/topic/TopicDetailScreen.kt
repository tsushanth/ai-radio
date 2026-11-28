package com.kreativekoala.audexa.ui.topic

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import coil.compose.AsyncImage
import com.kreativekoala.audexa.R
import com.kreativekoala.audexa.data.model.AdSegment
import com.kreativekoala.audexa.data.model.Topic
import com.kreativekoala.audexa.data.model.RemoteLanguages
import com.kreativekoala.audexa.ui.components.languageLabel
import com.kreativekoala.audexa.data.model.SupportedLanguage
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import com.kreativekoala.audexa.ui.components.NowPlayingIndicator
import com.kreativekoala.audexa.ui.theme.*

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TopicDetailScreen(
    topic: Topic,
    onDismiss: () -> Unit,
    onHide: () -> Unit,
    viewModel: TopicDetailViewModel = hiltViewModel()
) {
    val uiState by viewModel.uiState.collectAsState()

    LaunchedEffect(topic) {
        viewModel.loadTopic(topic)
    }

    // Update playback position periodically while playing
    LaunchedEffect(uiState.isPlaying) {
        while (uiState.isPlaying) {
            viewModel.updatePosition()
            kotlinx.coroutines.delay(500L)
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Background)
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
        // Top Bar
        TopAppBar(
            title = { },
            navigationIcon = {
                IconButton(onClick = onDismiss) {
                    Icon(
                        Icons.Default.Close,
                        contentDescription = stringResource(R.string.close),
                        tint = PrimaryText
                    )
                }
            },
            actions = {
                IconButton(onClick = { viewModel.toggleBookmark() }) {
                    Icon(
                        imageVector = if (uiState.isBookmarked) Icons.Default.Bookmark else Icons.Default.BookmarkBorder,
                        contentDescription = stringResource(R.string.bookmark),
                        tint = if (uiState.isBookmarked) AccentOrange else PrimaryText
                    )
                }

                var showMenu by remember { mutableStateOf(false) }
                IconButton(onClick = { showMenu = true }) {
                    Icon(Icons.Default.MoreVert, contentDescription = stringResource(R.string.more), tint = PrimaryText)
                }
                DropdownMenu(
                    expanded = showMenu,
                    onDismissRequest = { showMenu = false }
                ) {
                    DropdownMenuItem(
                        text = { Text(stringResource(R.string.hide_topic)) },
                        onClick = {
                            showMenu = false
                            onHide()
                            onDismiss()
                        },
                        leadingIcon = { Icon(Icons.Default.VisibilityOff, null) }
                    )
                }
            },
            colors = TopAppBarDefaults.topAppBarColors(
                containerColor = Background
            )
        )

        // Content
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 24.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Spacer(modifier = Modifier.height(16.dp))

            // Topic Icon
            Box(
                modifier = Modifier
                    .size(160.dp)
                    .clip(RoundedCornerShape(24.dp))
                    .background(topic.composableColor),
                contentAlignment = Alignment.Center
            ) {
                if (uiState.isLoading) {
                    CircularProgressIndicator(
                        color = PrimaryText,
                        modifier = Modifier.size(48.dp)
                    )
                } else {
                    Icon(
                        imageVector = getTopicIcon(topic.icon),
                        contentDescription = null,
                        modifier = Modifier.size(64.dp),
                        tint = PrimaryText.copy(alpha = 0.9f)
                    )
                }
            }

            Spacer(modifier = Modifier.height(24.dp))

            // Episode Title
            Text(
                text = uiState.currentEpisode?.title ?: topic.name,
                style = MaterialTheme.typography.headlineSmall,
                color = PrimaryText,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center
            )

            // Date
            Text(
                text = uiState.currentEpisode?.date ?: stringResource(R.string.today),
                style = MaterialTheme.typography.bodyMedium,
                color = SecondaryText
            )

            // Duration
            if (uiState.currentEpisode?.durationSeconds != null) {
                Text(
                    text = stringResource(R.string.min_format, uiState.currentEpisode!!.durationSeconds!! / 60),
                    style = MaterialTheme.typography.bodyMedium,
                    color = AccentOrange
                )
            }

            Spacer(modifier = Modifier.height(24.dp))

            // Language Selector
            LanguageSelector(
                selectedLanguage = uiState.selectedLanguage,
                onLanguageSelected = { viewModel.setLanguage(it) }
            )

            Spacer(modifier = Modifier.height(32.dp))

            // Player Controls
            PlayerControls(
                isPlaying = uiState.isPlaying,
                isLoading = uiState.isLoading || uiState.isGenerating,
                currentTime = uiState.currentTime,
                duration = uiState.duration,
                isSeekEnabled = uiState.isEpisodeActiveInPlayer,
                playbackSpeed = uiState.playbackSpeed,
                sleepTimerRemaining = uiState.sleepTimerRemaining,
                onPlayPause = { viewModel.togglePlayPause() },
                onSkipBack = { viewModel.skipBackward() },
                onSkipForward = { viewModel.skipForward() },
                onSeek = { viewModel.seekTo(it) },
                onSpeedChange = { viewModel.setPlaybackSpeed(it) },
                onSleepTimer = { viewModel.startSleepTimer(it) },
                onCancelSleepTimer = { viewModel.cancelSleepTimer() }
            )

            Spacer(modifier = Modifier.height(24.dp))

            if (uiState.isGenerating && uiState.selectedLanguage != SupportedLanguage.ENGLISH) {
                Text(
                    text = stringResource(R.string.generating_language, uiState.selectedLanguage.displayName),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp)
                )
            }

            // Generate/Regenerate Button
            if (uiState.currentEpisode == null && !uiState.topicOffered && !uiState.isLoading) {
                Text(
                    text = stringResource(R.string.error_language_unavailable),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    modifier = Modifier.fillMaxWidth()
                )
            } else if (uiState.currentEpisode == null && !uiState.isLoading && !uiState.isGenerating) {
                Button(
                    onClick = { viewModel.generateEpisode() },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = AccentOrange)
                ) {
                    Text(stringResource(R.string.generate_episode))
                }
            } else if (uiState.currentEpisode != null) {
                OutlinedButton(
                    onClick = { viewModel.regenerateEpisode() },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp)
                ) {
                    Icon(Icons.Default.Refresh, contentDescription = null)
                    Spacer(modifier = Modifier.width(8.dp))
                    Text(stringResource(R.string.regenerate))
                }
            }

            // One-line explanation that the language was switched to a supported one
            if (uiState.languageNotice != null) {
                Spacer(modifier = Modifier.height(16.dp))
                Text(
                    text = uiState.languageNotice!!,
                    style = MaterialTheme.typography.bodySmall,
                    color = AccentOrange
                )
            }

            // Playback (network) error with Retry
            if (uiState.playbackError != null) {
                Spacer(modifier = Modifier.height(16.dp))
                Surface(
                    color = Error.copy(alpha = 0.1f),
                    shape = RoundedCornerShape(8.dp)
                ) {
                    Row(
                        modifier = Modifier.padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = stringResource(R.string.playback_error_episode),
                            style = MaterialTheme.typography.bodySmall,
                            color = Error,
                            modifier = Modifier.weight(1f)
                        )
                        TextButton(onClick = { viewModel.retryPlayback() }) {
                            Text(stringResource(R.string.retry), color = AccentOrange)
                        }
                    }
                }
            }

            // Error
            if (uiState.error != null) {
                Spacer(modifier = Modifier.height(16.dp))
                Surface(
                    color = Error.copy(alpha = 0.1f),
                    shape = RoundedCornerShape(8.dp)
                ) {
                    Text(
                        text = uiState.error!!,
                        style = MaterialTheme.typography.bodySmall,
                        color = Error,
                        modifier = Modifier.padding(12.dp)
                    )
                }
            }

            Spacer(modifier = Modifier.height(32.dp))

            // Episode History
            if (uiState.episodeHistory.isNotEmpty()) {
                Text(
                    text = stringResource(R.string.episode_history),
                    style = MaterialTheme.typography.titleMedium,
                    color = PrimaryText,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier.fillMaxWidth()
                )

                Spacer(modifier = Modifier.height(12.dp))

                uiState.episodeHistory.forEach { episode ->
                    EpisodeHistoryRow(
                        title = episode.title,
                        date = episode.date,
                        duration = episode.durationFormatted,
                        isPlaying = episode.id == uiState.currentEpisode?.id && uiState.isPlaying,
                        onClick = { viewModel.playEpisode(episode) }
                    )
                    Spacer(modifier = Modifier.height(8.dp))
                }
            }

            Spacer(modifier = Modifier.height(Sizing.miniPlayerHeight.dp))
        }
        } // End main Column

        // Ad companion overlay
        AnimatedVisibility(
            visible = uiState.isPlayingAd && uiState.currentAd != null,
            enter = slideInVertically(initialOffsetY = { it }),
            exit = slideOutVertically(targetOffsetY = { it }),
            modifier = Modifier.align(Alignment.BottomCenter)
        ) {
            uiState.currentAd?.let { ad ->
                AdCompanionOverlay(
                    ad = ad,
                    timeRemainingMs = uiState.adTimeRemaining,
                    onSkip = { viewModel.skipAd() },
                    onTap = { viewModel.handleAdTap() }
                )
            }
        }
    } // End Box
}

@Composable
private fun LanguageSelector(
    selectedLanguage: SupportedLanguage,
    onLanguageSelected: (SupportedLanguage) -> Unit
) {
    var expanded by remember { mutableStateOf(false) }
    val menuContext = androidx.compose.ui.platform.LocalContext.current

    Surface(
        onClick = { expanded = true },
        shape = RoundedCornerShape(8.dp),
        color = CardBackground
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = languageLabel(selectedLanguage),
                style = MaterialTheme.typography.bodyMedium,
                color = PrimaryText
            )
            Spacer(modifier = Modifier.width(8.dp))
            Icon(
                Icons.Default.ArrowDropDown,
                contentDescription = null,
                tint = SecondaryText
            )
        }

        DropdownMenu(
            expanded = expanded,
            onDismissRequest = { expanded = false }
        ) {
            val remoteVersion by RemoteLanguages.version.collectAsState()
            remember(remoteVersion) { SupportedLanguage.pickerLanguages() }.forEach { language ->
                DropdownMenuItem(
                    // The language in the app language plus its Beta / coming soon label. A coming soon row only records interest.
                    text = {
                        Text(
                            when {
                                !language.podcastAvailable -> "${languageLabel(language)} \u00b7 ${stringResource(R.string.language_coming_soon)}"
                                language.isBeta -> "${languageLabel(language)} \u00b7 ${stringResource(R.string.language_beta)}"
                                else -> languageLabel(language)
                            },
                            modifier = Modifier.alpha(if (language.podcastAvailable) 1f else 0.55f)
                        )
                    },
                    onClick = {
                        onLanguageSelected(language)
                        if (!language.podcastAvailable) {
                            android.widget.Toast.makeText(menuContext, R.string.language_coming_soon_toast, android.widget.Toast.LENGTH_SHORT).show()
                        }
                        expanded = false
                    }
                )
            }
        }
    }
}

@Composable
private fun PlayerControls(
    isPlaying: Boolean,
    isLoading: Boolean,
    currentTime: Long,
    duration: Long,
    isSeekEnabled: Boolean,
    playbackSpeed: Float,
    sleepTimerRemaining: Long?,
    onPlayPause: () -> Unit,
    onSkipBack: () -> Unit,
    onSkipForward: () -> Unit,
    onSeek: (Long) -> Unit,
    onSpeedChange: (Float) -> Unit,
    onSleepTimer: (Int) -> Unit,
    onCancelSleepTimer: () -> Unit
) {
    Column(
        modifier = Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        // Progress Slider
        if (duration > 0) {
            Slider(
                value = currentTime.toFloat(),
                onValueChange = { if (isSeekEnabled) onSeek(it.toLong()) },
                valueRange = 0f..duration.toFloat(),
                enabled = isSeekEnabled,
                modifier = Modifier.fillMaxWidth(),
                colors = SliderDefaults.colors(
                    thumbColor = if (isSeekEnabled) AccentOrange else SecondaryText,
                    activeTrackColor = if (isSeekEnabled) AccentOrange else SecondaryText,
                    disabledThumbColor = SecondaryText,
                    disabledActiveTrackColor = SecondaryText
                )
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = formatTime(currentTime),
                    style = MaterialTheme.typography.bodySmall,
                    color = SecondaryText
                )
                Text(
                    text = formatTime(duration),
                    style = MaterialTheme.typography.bodySmall,
                    color = SecondaryText
                )
            }
        }

        Spacer(modifier = Modifier.height(16.dp))

        // Control Buttons
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(24.dp)
        ) {
            // Skip Back
            IconButton(onClick = onSkipBack, enabled = isSeekEnabled) {
                Icon(
                    Icons.Default.Replay10,
                    contentDescription = stringResource(R.string.skip_back),
                    tint = if (isSeekEnabled) PrimaryText else SecondaryText,
                    modifier = Modifier.size(32.dp)
                )
            }

            // Play/Pause
            Surface(
                onClick = onPlayPause,
                shape = CircleShape,
                color = AccentOrange,
                modifier = Modifier.size(64.dp)
            ) {
                Box(contentAlignment = Alignment.Center) {
                    if (isLoading) {
                        CircularProgressIndicator(
                            color = PrimaryText,
                            modifier = Modifier.size(28.dp),
                            strokeWidth = 3.dp
                        )
                    } else {
                        Icon(
                            imageVector = if (isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                            contentDescription = if (isPlaying) stringResource(R.string.pause) else stringResource(R.string.play),
                            tint = PrimaryText,
                            modifier = Modifier.size(32.dp)
                        )
                    }
                }
            }

            // Skip Forward
            IconButton(onClick = onSkipForward, enabled = isSeekEnabled) {
                Icon(
                    Icons.Default.Forward10,
                    contentDescription = stringResource(R.string.skip_forward),
                    tint = if (isSeekEnabled) PrimaryText else SecondaryText,
                    modifier = Modifier.size(32.dp)
                )
            }
        }

        Spacer(modifier = Modifier.height(12.dp))

        // Speed & Sleep Timer Row
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.Center,
            verticalAlignment = Alignment.CenterVertically
        ) {
            // Speed control
            var showSpeedMenu by remember { mutableStateOf(false) }
            Surface(
                onClick = { showSpeedMenu = true },
                shape = RoundedCornerShape(16.dp),
                color = if (playbackSpeed != 1.0f) AccentOrange.copy(alpha = 0.15f) else CardBackground
            ) {
                Text(
                    text = "${if (playbackSpeed % 1 == 0f) playbackSpeed.toInt().toString() else playbackSpeed}x",
                    style = MaterialTheme.typography.labelMedium,
                    color = if (playbackSpeed != 1.0f) AccentOrange else SecondaryText,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp)
                )
            }
            DropdownMenu(
                expanded = showSpeedMenu,
                onDismissRequest = { showSpeedMenu = false }
            ) {
                listOf(0.5f, 0.75f, 1.0f, 1.25f, 1.5f, 2.0f).forEach { speed ->
                    DropdownMenuItem(
                        text = {
                            Text(
                                "${if (speed % 1 == 0f) speed.toInt().toString() else speed}x",
                                fontWeight = if (speed == playbackSpeed) FontWeight.Bold else FontWeight.Normal
                            )
                        },
                        onClick = {
                            onSpeedChange(speed)
                            showSpeedMenu = false
                        }
                    )
                }
            }

            Spacer(modifier = Modifier.width(16.dp))

            // Sleep timer
            var showTimerMenu by remember { mutableStateOf(false) }
            Surface(
                onClick = {
                    if (sleepTimerRemaining != null) onCancelSleepTimer()
                    else showTimerMenu = true
                },
                shape = RoundedCornerShape(16.dp),
                color = if (sleepTimerRemaining != null) AccentOrange.copy(alpha = 0.15f) else CardBackground
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Timer,
                        contentDescription = stringResource(R.string.sleep_timer),
                        tint = if (sleepTimerRemaining != null) AccentOrange else SecondaryText,
                        modifier = Modifier.size(16.dp)
                    )
                    Text(
                        text = if (sleepTimerRemaining != null) {
                            val mins = sleepTimerRemaining / 60000
                            val secs = (sleepTimerRemaining % 60000) / 1000
                            "${mins}:${String.format("%02d", secs)}"
                        } else stringResource(R.string.timer),
                        style = MaterialTheme.typography.labelMedium,
                        color = if (sleepTimerRemaining != null) AccentOrange else SecondaryText,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }
            DropdownMenu(
                expanded = showTimerMenu,
                onDismissRequest = { showTimerMenu = false }
            ) {
                listOf(
                    5 to stringResource(R.string.sleep_timer_5_min),
                    10 to stringResource(R.string.sleep_timer_10_min),
                    15 to stringResource(R.string.sleep_timer_15_min),
                    30 to stringResource(R.string.sleep_timer_30_min),
                    60 to stringResource(R.string.sleep_timer_1_hour)
                ).forEach { (mins, label) ->
                    DropdownMenuItem(
                        text = { Text(label) },
                        onClick = {
                            onSleepTimer(mins)
                            showTimerMenu = false
                        }
                    )
                }
            }
        }
    }
}

@Composable
private fun EpisodeHistoryRow(
    title: String,
    date: String,
    duration: String,
    isPlaying: Boolean,
    onClick: () -> Unit
) {
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(8.dp),
        color = CardBackground
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(12.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.bodyMedium,
                    color = PrimaryText,
                    fontWeight = FontWeight.Medium
                )
                Text(
                    text = "$date \u2022 $duration",
                    style = MaterialTheme.typography.bodySmall,
                    color = SecondaryText
                )
            }

            if (isPlaying) {
                NowPlayingIndicator()
            } else {
                Icon(
                    Icons.Default.PlayArrow,
                    contentDescription = stringResource(R.string.play),
                    tint = AccentOrange
                )
            }
        }
    }
}

private fun formatTime(millis: Long): String {
    val totalSeconds = millis / 1000
    val minutes = totalSeconds / 60
    val seconds = totalSeconds % 60
    return String.format("%d:%02d", minutes, seconds)
}

@Composable
private fun getTopicIcon(icon: String): androidx.compose.ui.graphics.vector.ImageVector {
    return when (icon.lowercase()) {
        "laptopcomputer", "laptop", "computer" -> Icons.Default.Computer
        "cpu", "memory" -> Icons.Default.Memory
        "chart.line.uptrend.xyaxis", "chart", "trending_up" -> Icons.Default.TrendingUp
        "newspaper" -> Icons.Default.Newspaper
        "dollarsign.circle", "dollar", "attach_money" -> Icons.Default.AttachMoney
        "sportscourt", "sports", "sports_basketball" -> Icons.Default.SportsSoccer
        "film", "movie" -> Icons.Default.Movie
        "atom", "science" -> Icons.Default.Science
        "heart", "favorite" -> Icons.Default.Favorite
        "building.columns", "building", "account_balance" -> Icons.Default.AccountBalance
        else -> Icons.Default.Radio
    }
}

@Composable
private fun AdCompanionOverlay(
    ad: AdSegment,
    timeRemainingMs: Long,
    onSkip: () -> Unit,
    onTap: () -> Unit
) {
    val totalDurationMs = ad.audioDurationSeconds * 1000f
    val progress = if (totalDurationMs > 0) {
        ((totalDurationMs - timeRemainingMs) / totalDurationMs).coerceIn(0f, 1f)
    } else 0f
    val timeRemainingSeconds = (timeRemainingMs / 1000).coerceAtLeast(0)

    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .padding(12.dp),
        shape = RoundedCornerShape(20.dp),
        color = CardBackground,
        tonalElevation = 8.dp,
        shadowElevation = 8.dp
    ) {
        Column(
            modifier = Modifier.padding(20.dp)
        ) {
            // Sponsored + Skip row
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = stringResource(R.string.sponsored),
                    style = MaterialTheme.typography.labelSmall,
                    color = SecondaryText,
                    letterSpacing = 0.5.sp
                )

                Surface(
                    onClick = onSkip,
                    shape = RoundedCornerShape(14.dp),
                    color = PrimaryText.copy(alpha = 0.15f)
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Text(
                            text = stringResource(R.string.skip),
                            style = MaterialTheme.typography.labelMedium,
                            color = PrimaryText
                        )
                        Icon(
                            Icons.Default.SkipNext,
                            contentDescription = stringResource(R.string.skip_ad),
                            tint = PrimaryText,
                            modifier = Modifier.size(14.dp)
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(12.dp))

            // Companion image
            if (ad.companionImageUrl != null) {
                AsyncImage(
                    model = ad.companionImageUrl,
                    contentDescription = stringResource(R.string.ad_content_description),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 200.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .clickable(onClick = onTap),
                    contentScale = ContentScale.Crop
                )

                Spacer(modifier = Modifier.height(12.dp))
            }

            // CTA button
            if (!ad.ctaText.isNullOrBlank() && !ad.clickThroughUrl.isNullOrBlank()) {
                Button(
                    onClick = onTap,
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(10.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = AccentOrange)
                ) {
                    Text(
                        text = ad.ctaText,
                        style = MaterialTheme.typography.labelLarge,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }

                Spacer(modifier = Modifier.height(12.dp))
            }

            // Progress bar + countdown
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                LinearProgressIndicator(
                    progress = { progress },
                    modifier = Modifier
                        .weight(1f)
                        .height(3.dp)
                        .clip(RoundedCornerShape(1.5.dp)),
                    color = AccentOrange,
                    trackColor = PrimaryText.copy(alpha = 0.15f)
                )

                Text(
                    text = "0:${String.format("%02d", timeRemainingSeconds)}",
                    style = MaterialTheme.typography.labelSmall,
                    color = SecondaryText,
                    fontWeight = FontWeight.Medium
                )
            }
        }
    }
}
