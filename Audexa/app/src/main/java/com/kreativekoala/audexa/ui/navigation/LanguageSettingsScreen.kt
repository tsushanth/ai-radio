package com.kreativekoala.audexa.ui.navigation

import androidx.compose.ui.draw.alpha
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import com.kreativekoala.audexa.R
import com.kreativekoala.audexa.data.model.RemoteLanguages
import com.kreativekoala.audexa.data.model.SupportedLanguage
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import com.kreativekoala.audexa.ui.components.ComingSoonLanguageDialog
import com.kreativekoala.audexa.ui.components.languageSubtitle
import com.kreativekoala.audexa.ui.theme.*

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LanguageSettingsScreen(
    onNavigateBack: () -> Unit,
    viewModel: LanguageSettingsViewModel = hiltViewModel()
) {
    val uiState by viewModel.uiState.collectAsState()
    val listStale by viewModel.listStale.collectAsState()
    val remoteVersion by RemoteLanguages.version.collectAsState()
    val pickerLanguages = remember(remoteVersion) { SupportedLanguage.pickerLanguages() }
    val context = androidx.compose.ui.platform.LocalContext.current
    var showAppLanguageDialog by rememberSaveable { mutableStateOf(false) }
    var comingSoon by remember { mutableStateOf<SupportedLanguage?>(null) }
    ComingSoonLanguageDialog(comingSoon, onDismiss = { comingSoon = null })

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        stringResource(R.string.language),
                        color = PrimaryText,
                        fontWeight = FontWeight.Bold
                    )
                },
                navigationIcon = {
                    IconButton(onClick = onNavigateBack) {
                        Icon(
                            Icons.AutoMirrored.Filled.ArrowBack,
                            contentDescription = stringResource(R.string.back),
                            tint = PrimaryText
                        )
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = Background
                )
            )
        },
        containerColor = Background
    ) { padding ->
        if (showAppLanguageDialog) {
            AppLanguageDialog(
                selected = uiState.appLanguage,
                onSelect = { language ->
                    showAppLanguageDialog = false
                    viewModel.setAppLanguage(language)
                },
                onDismiss = { showAppLanguageDialog = false }
            )
        }
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            contentPadding = PaddingValues(vertical = 16.dp)
        ) {
            item {
                AppLanguageRow(
                    selected = uiState.appLanguage,
                    onClick = { showAppLanguageDialog = true },
                    modifier = Modifier.padding(bottom = 16.dp)
                )
            }

            item {
                // Names the list below as the PODCAST language, now that the interface language row sits above it.
                Text(
                    text = stringResource(R.string.podcast_language),
                    style = MaterialTheme.typography.titleMedium,
                    color = PrimaryText,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = stringResource(R.string.language_description),
                    style = MaterialTheme.typography.bodyMedium,
                    color = SecondaryText,
                    modifier = Modifier.padding(top = 4.dp, bottom = if (listStale) 8.dp else 16.dp)
                )
                if (listStale) {
                    // The server's list could not be reached: the rows are the built-in languages plus the copy saved by the last load.
                    Text(
                        text = stringResource(R.string.language_list_offline_note),
                        style = MaterialTheme.typography.bodySmall,
                        color = AccentOrange,
                        modifier = Modifier.padding(bottom = 16.dp)
                    )
                }
            }

            items(pickerLanguages) { language ->
                LanguageRow(
                    language = language,
                    isSelected = language == uiState.selectedLanguage,
                    onClick = {
                        viewModel.setLanguage(language)
                        if (!language.podcastAvailable) comingSoon = language // one line + "Tell me when it is available"
                    }
                )
            }

            item {
                Spacer(modifier = Modifier.height(16.dp))
                Text(
                    text = stringResource(R.string.language_note),
                    style = MaterialTheme.typography.bodySmall,
                    color = SecondaryText.copy(alpha = 0.7f)
                )
                if (pickerLanguages.any { !it.podcastAvailable }) {
                    // Says what a pick of a "coming soon" language does (the same disclosure the page always had).
                    Text(
                        text = stringResource(R.string.language_interest_note),
                        style = MaterialTheme.typography.bodySmall,
                        color = SecondaryText.copy(alpha = 0.7f),
                        modifier = Modifier.padding(top = 8.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun LanguageRow(
    language: SupportedLanguage,
    isSelected: Boolean,
    onClick: () -> Unit
) {
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(12.dp),
        color = if (isSelected) AccentOrange.copy(alpha = 0.15f) else CardBackground,
        modifier = Modifier.alpha(if (language.podcastAvailable) 1f else 0.55f)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = language.flagEmoji,
                style = MaterialTheme.typography.headlineSmall
            )

            Spacer(modifier = Modifier.width(16.dp))

            Column(modifier = Modifier.weight(1f)) {
                // The language in itself first (findable by someone who cannot read the current language), its name in the app language below.
                Text(
                    text = language.nativeName,
                    style = MaterialTheme.typography.bodyLarge,
                    color = if (isSelected) AccentOrange else PrimaryText,
                    fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium
                )
                val subtitle = languageSubtitle(language)
                if (subtitle.isNotEmpty()) {
                    Text(
                        text = subtitle,
                        style = MaterialTheme.typography.bodySmall,
                        color = SecondaryText
                    )
                }
            }

            if (isSelected) {
                Icon(
                    Icons.Default.Check,
                    contentDescription = stringResource(R.string.selected),
                    tint = AccentOrange
                )
            }
        }
    }
}
