package com.kreativekoala.audexa.ui.auth

import dagger.hilt.android.qualifiers.ApplicationContext
import com.kreativekoala.audexa.R
import android.content.Context
import android.content.Intent
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.google.android.gms.auth.api.signin.GoogleSignInAccount
import com.kreativekoala.audexa.data.local.PreferencesManager
import com.kreativekoala.audexa.data.repository.AuthRepository
import com.kreativekoala.audexa.ui.onboarding.systemLocaleTag
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

data class AuthUiState(
    val isLoading: Boolean = false,
    val isSignedIn: Boolean = false,
    val error: String? = null
)

@HiltViewModel
class AuthViewModel @Inject constructor(
    @ApplicationContext private val appContext: Context,
    private val authRepository: AuthRepository,
    private val preferencesManager: PreferencesManager
) : ViewModel() {

    private val _uiState = MutableStateFlow(AuthUiState())
    val uiState: StateFlow<AuthUiState> = _uiState.asStateFlow()

    init {
        checkExistingSession()
    }

    private fun checkExistingSession() {
        viewModelScope.launch {
            val isLoggedIn = authRepository.isLoggedIn()
            if (isLoggedIn) {
                _uiState.value = _uiState.value.copy(isSignedIn = true)
            }
        }
    }

    fun getGoogleSignInIntent(): Intent {
        return authRepository.googleSignInClient.signInIntent
    }

    fun handleGoogleSignInResult(account: GoogleSignInAccount) {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isLoading = true, error = null)
            
            authRepository.signInWithGoogle(account)
                .onSuccess {
                    savePhoneLanguage()
                    _uiState.value = _uiState.value.copy(
                        isLoading = false,
                        isSignedIn = true
                    )
                }
                .onFailure { e ->
                    _uiState.value = _uiState.value.copy(
                        isLoading = false,
                        error = e.message ?: appContext.getString(R.string.auth_err_sign_in_failed)
                    )
                }
        }
    }

    fun handleSignInError(message: String) {
        _uiState.value = _uiState.value.copy(
            isLoading = false,
            error = message
        )
    }

    /** Before isSignedIn is set: the first screen and the first audio read the saved language. A storage failure must not block the start. */
    private suspend fun savePhoneLanguage() {
        runCatching { preferencesManager.savePhoneLanguageIfNoneChosen(systemLocaleTag()) }
    }

    /**
     * Continue without signing in - allows users to explore the app
     * They can link their email later from Home or Profile
     */
    fun continueWithoutSignIn() {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isLoading = true, error = null)

            authRepository.continueAsGuest()
                .onSuccess {
                    // First-play: skip the 4-page onboarding (it only collects optional
                    // Gmail link + topics for the Daily Brief). Those are reachable later
                    // from Home / Profile, and the defaults (the phone's language where episodes are
                    // made daily, else English; no topics) already work.
                    savePhoneLanguage()
                    preferencesManager.setOnboardingCompleted(true)
                    _uiState.value = _uiState.value.copy(
                        isLoading = false,
                        isSignedIn = true
                    )
                }
                .onFailure { e ->
                    _uiState.value = _uiState.value.copy(
                        isLoading = false,
                        error = e.message ?: appContext.getString(R.string.auth_err_continue_failed)
                    )
                }
        }
    }
}
