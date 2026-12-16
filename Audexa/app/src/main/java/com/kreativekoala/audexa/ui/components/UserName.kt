package com.kreativekoala.audexa.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.kreativekoala.audexa.R
import com.kreativekoala.audexa.data.repository.AuthRepository

/** The name to show for [storedName]: a guest session is stored as [AuthRepository.GUEST_NAME] and shown in the app language. */
@Composable
fun displayUserName(storedName: String): String =
    if (storedName == AuthRepository.GUEST_NAME) stringResource(R.string.guest_name) else storedName
