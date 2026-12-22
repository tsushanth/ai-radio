package com.kreativekoala.audexa.data.repository

import com.kreativekoala.audexa.R
import android.accounts.Account
import android.content.Context
import android.util.Log
import com.google.android.gms.auth.GoogleAuthUtil
import com.google.android.gms.auth.api.signin.GoogleSignIn
import com.google.android.gms.auth.api.signin.GoogleSignInAccount
import com.google.android.gms.auth.api.signin.GoogleSignInClient
import com.google.android.gms.auth.api.signin.GoogleSignInOptions
import com.google.android.gms.common.api.Scope
import com.kreativekoala.audexa.BuildConfig
import com.kreativekoala.audexa.data.local.PreferencesManager
import com.kreativekoala.audexa.data.model.User
import com.kreativekoala.audexa.data.remote.ApiService
import com.kreativekoala.audexa.data.remote.LinkedAccountOwner
import com.kreativekoala.audexa.data.remote.LinkedGoogleToken
import com.kreativekoala.audexa.data.remote.SessionTokenRules
import dagger.hilt.android.qualifiers.ApplicationContext
import io.github.jan.supabase.SupabaseClient
import io.github.jan.supabase.auth.auth
import io.github.jan.supabase.auth.providers.Google
import io.github.jan.supabase.auth.providers.builtin.IDToken
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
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
        // Using gmail.modify because that's what the app is verified for in Google Cloud Console
        private const val GMAIL_MODIFY_SCOPE = LinkedGoogleToken.GMAIL_MODIFY_SCOPE
        // Calendar read-only scope for Daily Brief
        private const val CALENDAR_READONLY_SCOPE = LinkedGoogleToken.CALENDAR_READONLY_SCOPE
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

    // Gmail-only sign-in client - requests only email scope for Daily Brief
    // Uses separate OAuth client ID for linking (different from sign-in client)
    val googleSignInClientWithGmail: GoogleSignInClient by lazy {
        val gso = GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestIdToken(BuildConfig.GOOGLE_OAUTH_CLIENT_ID)
            .requestEmail()
            .requestProfile()
            .requestScopes(Scope(GMAIL_MODIFY_SCOPE))
            // Offline access: a code the server trades for a refresh token (GoogleAuthUtil tokens last one hour and cannot be renewed
            // server-side). Forced, so a refresh token comes back even for an account that granted access before.
            .requestServerAuthCode(BuildConfig.GOOGLE_OAUTH_CLIENT_ID, true)
            .build()
        GoogleSignIn.getClient(context, gso)
    }

    // Calendar-only sign-in client - requests only calendar scope
    val googleSignInClientWithCalendar: GoogleSignInClient by lazy {
        val gso = GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestIdToken(BuildConfig.GOOGLE_OAUTH_CLIENT_ID)
            .requestEmail()
            .requestProfile()
            .requestScopes(Scope(CALENDAR_READONLY_SCOPE))
            // Offline access: a code the server trades for a refresh token (GoogleAuthUtil tokens last one hour and cannot be renewed
            // server-side). Forced, so a refresh token comes back even for an account that granted access before.
            .requestServerAuthCode(BuildConfig.GOOGLE_OAUTH_CLIENT_ID, true)
            .build()
        GoogleSignIn.getClient(context, gso)
    }

    /**
     * Basic sign-in - just authenticates the user without Gmail access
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

        // Save to preferences - no Gmail linked yet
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
     * Link Gmail account for Daily Brief feature (email only, no calendar)
     * This is called separately after user explicitly opts in
     *
     * Uses GoogleAuthUtil.getToken() to get an actual OAuth access token,
     * similar to how iOS gets user.accessToken.tokenString directly
     */
    suspend fun linkGmailAccount(account: GoogleSignInAccount): Result<Unit> = runCatching {
        val email = account.email ?: throw Exception("No email from Google")
        val googleAccount = account.account ?: throw Exception("No Google account available")

        Log.d(TAG, "Linking Gmail account: $email")

        // Get actual OAuth access token using GoogleAuthUtil - Gmail only
        val scope = "oauth2:$GMAIL_MODIFY_SCOPE"

        val accessToken = withContext(Dispatchers.IO) {
            try {
                GoogleAuthUtil.getToken(context, googleAccount, scope)
            } catch (e: Exception) {
                Log.e(TAG, "Failed to get access token: ${e.message}")
                val userMessage = when {
                    e.message?.contains("NeedRemoteConsent", ignoreCase = true) == true ||
                    e.message?.contains("remote consent", ignoreCase = true) == true ->
                        context.getString(R.string.auth_err_gmail_not_granted)
                    e.message?.contains("UserRecoverableAuthException", ignoreCase = true) == true ->
                        context.getString(R.string.auth_err_more_permissions)
                    e.message?.contains("network", ignoreCase = true) == true ->
                        context.getString(R.string.error_network)
                    else -> context.getString(R.string.auth_err_gmail_failed)
                }
                throw Exception(userMessage)
            }
        }

        Log.d(TAG, "Got access token for Gmail (length: ${accessToken.length})")

        // Get current calendar status (preserve if already linked)
        val calendarAlreadyEnabled = preferencesManager.calendarEnabled.first()
        if (!preferencesManager.checkLinkIdentity(calendarAlreadyEnabled, email)) {
            throw IllegalArgumentException(context.getString(R.string.link_same_google_account))
        }

        // The server checks the session token's email against the user id in the URL, so the linked account is filed under the
        // signed-in account (which can differ from the Gmail being linked), not under the Gmail address. A guest has no session
        // yet: try to sign in with the Google account just picked, so this call (and the Daily Brief after it) carries a token.
        val signedInEmail = preferencesManager.userEmail.first()
        val owner = LinkedAccountOwner.userIdFor(signedInEmail, email)

        apiService.linkAccount(
            userId = owner,
            authorization = guestLinkAuthorization(signedInEmail, owner, account),
            request = com.kreativekoala.audexa.data.remote.LinkAccountRequest(
                provider = "google",
                email = email,
                accessToken = accessToken,
                refreshToken = "",
                serverAuthCode = account.serverAuthCode,
                emailEnabled = true,
                calendarEnabled = calendarAlreadyEnabled
            )
        )

        // Save linked status
        preferencesManager.setLinkedAccount(
            hasLinked = true,
            email = email,
            provider = "google"
        )

        // Also update main user email if it was empty (guest user linking Gmail)
        val currentEmail = preferencesManager.userEmail.first()
        if (currentEmail.isNullOrEmpty()) {
            preferencesManager.setLoggedIn(
                isLoggedIn = true,
                userId = email,
                email = email,
                name = null
            )
            Log.d(TAG, "Updated guest user email to: $email")
        }

        Log.d(TAG, "Successfully linked Gmail account")
    }

    /**
     * Links made before 12.16.7 gave the server only the one-hour access token (no refresh token), so the Daily Brief worked for an hour
     * after linking and then asked to link again. Links from 12.16.7 also send a server auth code, so the server holds a refresh token and
     * this call is only a belt-and-braces top-up (the server keeps its refresh token when this sends none). Call this before generating: access is already granted, so Play services issues
     * a fresh token without any screen. Never throws: on failure the generation goes ahead as before and the server answers with
     * its "link again" message.
     */
    suspend fun refreshLinkedGoogleToken() {
        try {
            val gmailLinked = preferencesManager.hasLinkedGoogle.first()
            val linked = preferencesManager.linkedEmail.first()?.takeIf { it.isNotBlank() } ?: return
            val emailOn = gmailLinked && preferencesManager.emailEnabled.first()
            val calendarOn = preferencesManager.calendarEnabled.first()
            val account = Account(linked, "com.google")
            val token = withContext(Dispatchers.IO) {
                LinkedGoogleToken.candidates(emailOn, calendarOn).firstNotNullOfOrNull { scope ->
                    runCatching {
                        // A cached token may be minutes from expiry and the server assumes a full hour: drop it first.
                        GoogleAuthUtil.clearToken(context, GoogleAuthUtil.getToken(context, account, scope))
                        GoogleAuthUtil.getToken(context, account, scope)
                    }.onFailure { Log.w(TAG, "No fresh Google token: ${it.javaClass.simpleName}") }.getOrNull()
                }
            } ?: return
            apiService.linkAccount(
                userId = LinkedAccountOwner.userIdFor(preferencesManager.userEmail.first(), linked),
                request = com.kreativekoala.audexa.data.remote.LinkAccountRequest(
                    provider = "google",
                    email = linked,
                    accessToken = token,
                    refreshToken = "",
                    emailEnabled = emailOn,
                    calendarEnabled = calendarOn
                )
            )
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(TAG, "Could not send a fresh Google token: ${e.javaClass.simpleName}")
        }
    }

    /**
     * Link Google Calendar for Daily Brief feature (calendar only)
     * This is called separately after user explicitly opts in for calendar access
     */
    suspend fun linkCalendarAccount(account: GoogleSignInAccount): Result<Unit> = runCatching {
        val email = account.email ?: throw Exception("No email from Google")
        val googleAccount = account.account ?: throw Exception("No Google account available")

        Log.d(TAG, "Linking Calendar account: $email")

        // Get actual OAuth access token using GoogleAuthUtil - Calendar only
        val scope = "oauth2:$CALENDAR_READONLY_SCOPE"

        val accessToken = withContext(Dispatchers.IO) {
            try {
                GoogleAuthUtil.getToken(context, googleAccount, scope)
            } catch (e: Exception) {
                Log.e(TAG, "Failed to get calendar access token: ${e.message}")
                val userMessage = when {
                    e.message?.contains("NeedRemoteConsent", ignoreCase = true) == true ||
                    e.message?.contains("remote consent", ignoreCase = true) == true ->
                        context.getString(R.string.auth_err_calendar_not_granted)
                    e.message?.contains("UserRecoverableAuthException", ignoreCase = true) == true ->
                        context.getString(R.string.auth_err_more_permissions)
                    e.message?.contains("network", ignoreCase = true) == true ->
                        context.getString(R.string.error_network)
                    else -> context.getString(R.string.auth_err_calendar_failed)
                }
                throw Exception(userMessage)
            }
        }

        Log.d(TAG, "Got access token for Calendar (length: ${accessToken.length})")

        val gmailLinked = preferencesManager.hasLinkedGoogle.first()
        if (!preferencesManager.checkLinkIdentity(gmailLinked, email)) {
            throw IllegalArgumentException(context.getString(R.string.link_same_google_account))
        }
        val emailAlreadyEnabled = gmailLinked && preferencesManager.emailEnabled.first()
        val linkedEmail = email

        // Same rule as the Gmail link: the owner is the signed-in account; a guest falls back to the linked email.
        val signedInEmail = preferencesManager.userEmail.first()
        val owner = LinkedAccountOwner.userIdFor(signedInEmail, linkedEmail)

        apiService.linkAccount(
            userId = owner,
            authorization = guestLinkAuthorization(signedInEmail, owner, account),
            request = com.kreativekoala.audexa.data.remote.LinkAccountRequest(
                provider = "google",
                email = linkedEmail,
                accessToken = accessToken,
                refreshToken = "",
                serverAuthCode = account.serverAuthCode,
                emailEnabled = emailAlreadyEnabled,
                calendarEnabled = true
            )
        )

        preferencesManager.saveCalendarLink(linkedEmail)

        Log.d(TAG, "Successfully linked Calendar account")
    }

    /**
     * Continue without signing in - creates a guest session
     * User can explore topic podcasts but won't have Daily Brief until they link email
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

    /**
     * Authorization header for the link call of a guest (a signed-in user's calls get the token from AuthTokenInterceptor).
     * A guest has no session yet and no saved email, so sign in to Supabase with the Google ID token the picker returned and
     * send that session's token explicitly. Best effort, never throws: if Supabase refuses (for example it does not accept this
     * sign-in client id) the call goes out without a token, as before, which the server still allows while its legacy window is open.
     */
    private suspend fun guestLinkAuthorization(signedInEmail: String?, owner: String, account: GoogleSignInAccount): String? {
        if (!signedInEmail.isNullOrBlank()) return null
        try {
            val idToken = account.idToken
            if (supabaseClient.auth.currentSessionOrNull() == null && idToken != null) {
                supabaseClient.auth.signInWith(IDToken) {
                    this.idToken = idToken
                    this.provider = Google
                }
            }
            val session = supabaseClient.auth.currentSessionOrNull() ?: return null
            val sessionEmail = session.user?.email ?: SessionTokenRules.emailClaim(session.accessToken)
            return SessionTokenRules.tokenIfFor(owner, sessionEmail, session.accessToken)?.let { "Bearer $it" }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w(TAG, "Could not start a session for the linked account: ${e.message}")
            return null
        }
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
