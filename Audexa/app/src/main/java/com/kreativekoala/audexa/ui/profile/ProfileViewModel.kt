package com.kreativekoala.audexa.ui.profile

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.kreativekoala.audexa.data.local.PreferencesManager
import com.kreativekoala.audexa.data.model.SupportedLanguage
import com.kreativekoala.audexa.data.repository.AuthRepository
import com.kreativekoala.audexa.data.repository.DeleteAccountErrors
import com.kreativekoala.audexa.data.repository.DeleteFailure
import com.kreativekoala.audexa.service.AudioManager
import com.kreativekoala.audexa.ui.theme.AppTheme
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.*
import kotlinx.coroutines.launch
import javax.inject.Inject

data class ProfileUiState(
    val userName: String = "",
    val userEmail: String = "",
    val hasLinkedGoogle: Boolean = false,
    val appTheme: AppTheme = AppTheme.SYSTEM,
    val preferredLanguage: String = "English",
    val radioLanguagesSummary: String = "English",
    val hiddenTopicsCount: Int = 0,
    val isSubscribed: Boolean = false,
    val isSignedOut: Boolean = false,
    val isDeleting: Boolean = false,
    val deleteFailure: DeleteFailure? = null
)

@HiltViewModel
class ProfileViewModel @Inject constructor(
    private val authRepository: AuthRepository,
    private val preferencesManager: PreferencesManager,
    private val audioManager: AudioManager
) : ViewModel() {

    private val _uiState = MutableStateFlow(ProfileUiState())
    val uiState: StateFlow<ProfileUiState> = _uiState.asStateFlow()

    init {
        loadProfile()
    }

    private fun loadProfile() {
        viewModelScope.launch {
            combine(
                preferencesManager.userName,
                preferencesManager.userEmail,
                preferencesManager.hasLinkedGoogle,
                preferencesManager.preferredLanguage,
                preferencesManager.hiddenTopics,
                preferencesManager.appTheme
            ) { values ->
                val name = values[0] as? String
                val email = values[1] as? String
                val hasGoogle = values[2] as? Boolean ?: false
                val language = values[3] as? String ?: "en"
                @Suppress("UNCHECKED_CAST")
                val hidden = values[4] as? Set<String> ?: emptySet()
                val theme = values[5] as? String ?: "system"

                ProfileUiState(
                    userName = name ?: "",
                    userEmail = email ?: "",
                    hasLinkedGoogle = hasGoogle,
                    appTheme = AppTheme.fromValue(theme),
                    preferredLanguage = SupportedLanguage.fromCode(language).displayName,
                    hiddenTopicsCount = hidden.size
                )
            }.collect { state ->
                _uiState.value = state
            }
        }

        // Subscription status (separate collector since combine has 6-flow limit)
        viewModelScope.launch {
            preferencesManager.isSubscribed.collect { subscribed ->
                _uiState.value = _uiState.value.copy(isSubscribed = subscribed)
            }
        }

        // Radio languages summary
        viewModelScope.launch {
            preferencesManager.radioLanguages.collect { codes ->
                val summary = codes
                    .map { SupportedLanguage.fromCode(it) }
                    .joinToString(", ") { lang ->
                        lang.radioStationName
                            .replace("Audexa Radio ", "")
                            .replace("Audexa Radio", "English")
                    }
                _uiState.value = _uiState.value.copy(radioLanguagesSummary = summary)
            }
        }
    }

    fun signOut() {
        viewModelScope.launch {
            // Stop any playing audio before signing out
            audioManager.stop()
            authRepository.signOut()
            _uiState.value = _uiState.value.copy(isSignedOut = true)
        }
    }

    fun dismissDeleteFailure() {
        _uiState.value = _uiState.value.copy(deleteFailure = null)
    }

    fun deleteAccount() {
        if (_uiState.value.isDeleting) return
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isDeleting = true, deleteFailure = null)

            // Stop any playing audio before deleting account
            audioManager.stop()

            authRepository.deleteAccount()
                .onSuccess {
                    _uiState.value = _uiState.value.copy(
                        isDeleting = false,
                        isSignedOut = true
                    )
                    // "Why did you delete your account?" right after the deletion succeeded (never before it). The question lives
                    // at the Activity root (LifecycleHost), so it survives the navigation to sign-in. Asked once per install.
                    com.kreativekoala.audexa.lifecycle.LifecycleReporter.onAccountDeleted()
                }
                .onFailure { e ->
                    _uiState.value = _uiState.value.copy(
                        isDeleting = false,
                        deleteFailure = DeleteAccountErrors.classify(e)
                    )
                }
        }
    }
}
