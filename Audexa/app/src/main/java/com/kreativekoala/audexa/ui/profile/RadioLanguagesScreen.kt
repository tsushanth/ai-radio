package com.kreativekoala.audexa.ui.profile

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.outlined.Circle
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.hilt.navigation.compose.hiltViewModel
import com.kreativekoala.audexa.data.model.SupportedLanguage
import com.kreativekoala.audexa.ui.theme.AccentOrange

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RadioLanguagesScreen(
    onNavigateBack: () -> Unit,
    viewModel: RadioLanguagesViewModel = hiltViewModel()
) {
    val enabledLanguages by viewModel.enabledLanguages.collectAsState(initial = emptySet())
    // The stations the server offers right now (English always; others while the server lists them): re-read when the list changes.
    val stationsVersion by com.kreativekoala.audexa.data.model.RadioStations.version.collectAsState()
    val stations = remember(stationsVersion) { SupportedLanguage.radioAvailable }

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        androidx.compose.ui.res.stringResource(com.kreativekoala.audexa.R.string.radio_languages),
                        color = MaterialTheme.colorScheme.onBackground,
                        fontWeight = FontWeight.Bold
                    )
                },
                navigationIcon = {
                    IconButton(onClick = onNavigateBack) {
                        Icon(
                            Icons.AutoMirrored.Filled.ArrowBack,
                            contentDescription = androidx.compose.ui.res.stringResource(com.kreativekoala.audexa.R.string.back),
                            tint = MaterialTheme.colorScheme.onBackground
                        )
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.background
                )
            )
        },
        containerColor = MaterialTheme.colorScheme.background
    ) { padding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp)
        ) {
            item {
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = MaterialTheme.colorScheme.surface
                ) {
                    Column {
                        stations.forEachIndexed { index, language ->
                            val isEnabled = enabledLanguages.contains(language.code)
                            val isLastEnabled = isEnabled && enabledLanguages.size == 1

                            Surface(
                                onClick = {
                                    if (!isLastEnabled) {
                                        viewModel.toggleLanguage(language.code)
                                    }
                                },
                                color = MaterialTheme.colorScheme.surface,
                                enabled = !isLastEnabled
                            ) {
                                Row(
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .padding(16.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text(
                                        text = language.flagEmoji,
                                        fontSize = 24.sp
                                    )

                                    Spacer(modifier = Modifier.width(12.dp))

                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = language.radioStationName,
                                            style = MaterialTheme.typography.bodyLarge,
                                            color = MaterialTheme.colorScheme.onSurface,
                                            fontWeight = FontWeight.Medium
                                        )
                                        Text(
                                            text = if (language.isBeta) "${language.nativeName} \u00b7 ${androidx.compose.ui.res.stringResource(com.kreativekoala.audexa.R.string.language_beta)}" else language.nativeName,
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant
                                        )
                                    }

                                    Icon(
                                        imageVector = if (isEnabled) Icons.Default.CheckCircle else Icons.Outlined.Circle,
                                        contentDescription = androidx.compose.ui.res.stringResource(if (isEnabled) com.kreativekoala.audexa.R.string.enabled else com.kreativekoala.audexa.R.string.not_enabled),
                                        tint = if (isEnabled) AccentOrange else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.4f),
                                        modifier = Modifier.size(22.dp)
                                    )
                                }
                            }

                            if (index < stations.size - 1) {
                                HorizontalDivider(color = MaterialTheme.colorScheme.surfaceVariant)
                            }
                        }
                    }
                }
            }

            item {
                Spacer(modifier = Modifier.height(8.dp))
                Text(
                    text = androidx.compose.ui.res.stringResource(com.kreativekoala.audexa.R.string.radio_languages_note),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 4.dp)
                )
            }
        }
    }
}
