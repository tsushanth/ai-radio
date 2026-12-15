package com.kreativekoala.audexa.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.kreativekoala.audexa.R
import com.kreativekoala.audexa.ui.theme.*

@Composable
fun GradientHeader(
    greeting: String,
    userName: String,
    subtitle: String,
    onProfileTapped: () -> Unit,
    modifier: Modifier = Modifier
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .background(
                brush = Brush.verticalGradient(
                    colors = listOf(
                        GradientSaddleBrown,
                        GradientChocolate,
                        GradientDarkOrange,
                        GradientGold.copy(alpha = 0.3f)
                    )
                )
            )
            // Keep the profile button and text clear of the status bar and, in landscape,
            // the side navigation bar / display cutout. The gradient itself stays full-bleed.
            .windowInsetsPadding(
                WindowInsets.systemBars
                    .union(WindowInsets.displayCutout)
                    .only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)
            )
            .padding(horizontal = 16.dp, vertical = 24.dp)
    ) {
        // Profile icon in top right
        IconButton(
            onClick = onProfileTapped,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .size(48.dp)
        ) {
            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(PrimaryText.copy(alpha = 0.2f)),
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Default.Person,
                    contentDescription = stringResource(R.string.profile),
                    tint = PrimaryText,
                    modifier = Modifier.size(24.dp)
                )
            }
        }

        Column {
            // Greeting
            Text(
                text = greeting,
                style = MaterialTheme.typography.bodyLarge,
                color = PrimaryText.copy(alpha = 0.8f)
            )

            // User name
            Text(
                text = userName,
                style = MaterialTheme.typography.displaySmall,
                color = PrimaryText,
                fontWeight = FontWeight.Bold
            )

            Spacer(modifier = Modifier.height(8.dp))

            // Subtitle
            Text(
                text = subtitle,
                style = MaterialTheme.typography.bodyMedium,
                color = PrimaryText.copy(alpha = 0.7f)
            )
        }
    }
}
