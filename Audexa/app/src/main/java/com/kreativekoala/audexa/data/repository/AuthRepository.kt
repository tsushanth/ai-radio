package com.kreativekoala.audexa.data.repository

import android.content.Context
import android.util.Log
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInAccount
import com.google.android.gms.auth.api.signin.GoogleSignInClient
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import com.kreativekoala.audexa.BuildConfig
import com.kreativekoala.audexa.data.local.PreferencesManager
import com.kreativekoala.audexa.data.model.User
import com.kreativekoala.audexa.data.remote.ApiService
import dagger.hilt.android.qualifiers.ApplicationContext
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.providers.Google
import io.github.jan.supabase.auth.providers.builtin.IDToken
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.first
import javax.inject.Inject
import javax.inject.Singleton

@Singleton
class AuthRepository @Inject constructor(
    @ApplicationContext private val context: Context,
    private val preferencesManager: PreferencesManager,
    private val apiService: ApiService,
    private val supabaseClient: SupabaseClient
) {
    companion object {
        private const val TAG = "AuthRepository"

        /** Stored name of a guest session. Kept in English for existing installs; the UI shows R.string.guest_name instead. */
        const val GUEST_NAME = "Guest"
    }

    // Basic sign-in client - only requests email and profile
    val googleSignInClient: GoogleSignInClient by lazy {
        val gso = GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestIdToken(BuildConfig.GOOGLE_WEB_CLIENT_ID)
            .requestEmail()
            .requestProfile()
            .build()
        GoogleSignIn.getClient(context, gso)
    }

    /**
     * Basic sign-in - just authenticates the user
     */
    suspend fun signInWithGoogle(account: GoogleSignInAccount): Result<User> = runCatching {
        val idToken = account.idToken
            ?: throw Exception("No ID token received from Google")

        Log.d(TAG, "Signing in with Google: ${account.email}")

        // Sign in to Supabase with Google ID token
        supabaseClient.auth.signInWith(IDToken) {
            this.idToken = idToken
            this.provider = Google
        }

        val email = account.email ?: throw Exception("No email from Google")
        val name = account.displayName ?: email.substringBefore("@")

        // Save to preferences
        preferencesManager.setLoggedIn(
            isLoggedIn = true,
            userId = email,
            email = email,
            name = name
        )

        User(
            id = email,
            email = email,
            name = name
        )
    }

    /**
     * Continue without signing in - creates a guest session
     */
    suspend fun continueAsGuest(): Result<User> = runCatching {
        val guestId = "guest_${System.currentTimeMillis()}"

        Log.d(TAG, "Continuing as guest: $guestId")

        // Save guest session to preferences
        preferencesManager.setLoggedIn(
            isLoggedIn = true,
            userId = guestId,
            email = "", // No email for guest
            name = GUEST_NAME
        )

        User(
            id = guestId,
            email = "",
            name = GUEST_NAME
        )
    }

    suspend fun signOut() {
        try {
            googleSignInClient.signOut()
            supabaseClient.auth.signOut()
        } catch (e: Exception) {
            Log.e(TAG, "Error during sign out: ${e.message}")
        }
        preferencesManager.clearAll()
    }

    /** The Supabase session token created when the user signed in with Google (refreshed first so it is not expired). */
    private suspend fun sessionAccessToken(): String {
        try {
            supabaseClient.auth.refreshCurrentSession()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            // Offline or no session: fall through. A still-valid token is used; a missing or expired one is reported below.
            Log.w(TAG, "Session refresh failed: ${e.message}")
        }
        return supabaseClient.auth.currentAccessTokenOrNull() ?: throw SessionExpiredException()
    }

    /**
     * Deletes the account on the server, then signs out locally. The local sign-out only happens after the server
     * confirmed the deletion, so a failure (including an expired sign-in) never looks like success.
     */
    suspend fun deleteAccount(): Result<Unit> = runCatching {
        val userId = preferencesManager.userEmail.first()?.takeIf { it.isNotBlank() }
            ?: throw Exception("No user logged in")

        // The server only accepts the signed-in user's own session token.
        val response = apiService.deleteUser(userId, "Bearer ${sessionAccessToken()}")
        if (!response.success) throw IllegalStateException("Server did not confirm the deletion")

        signOut()
    }

    suspend fun isLoggedIn(): Boolean = preferencesManager.isLoggedIn.first()
    
    suspend fun getCurrentUser(): User? {
        val isLoggedIn = preferencesManager.isLoggedIn.first()
        if (!isLoggedIn) return null
        
        val email = preferencesManager.userEmail.first() ?: return null
        val name = preferencesManager.userName.first()
        
        return User(
            id = email,
            email = email,
            name = name
        )
    }
}
