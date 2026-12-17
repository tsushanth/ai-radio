/**
 * Google tokens stored before Gmail linking was removed (lib/gmail-removed.ts).
 * Nothing here requests access any more: it only refreshes a stored token so that it can be revoked.
 */

import { google } from 'googleapis';
import type { OAuth2Client } from 'google-auth-library';
import type {
  OAuthConfig,
  StoredOAuthToken,
  OAuthError,
} from '../../types/oauth';
import { env } from '../../config/environment';

export class GmailAuthService {
  private oauth2Client: OAuth2Client;
  private config: OAuthConfig;

  constructor(config?: Partial<OAuthConfig>) {
    this.config = {
      clientId: config?.clientId || env.GOOGLE_CLIENT_ID,
      clientSecret: config?.clientSecret || env.GOOGLE_CLIENT_SECRET,
      redirectUri: config?.redirectUri || env.GOOGLE_REDIRECT_URI,
      scopes: config?.scopes || [],
    };

    this.oauth2Client = new google.auth.OAuth2(
      this.config.clientId,
      this.config.clientSecret,
      this.config.redirectUri
    );
  }

  /**
   * Refresh an expired access token using the refresh token
   */
  async refreshAccessToken(refreshToken: string): Promise<StoredOAuthToken> {
    try {
      // Set the refresh token
      this.oauth2Client.setCredentials({
        refresh_token: refreshToken,
      });

      // Request new access token
      const { credentials } = await this.oauth2Client.refreshAccessToken();

      if (!credentials.access_token) {
        throw this.createOAuthError('No access token received during refresh');
      }

      // Calculate expiration time
      const expiresAt = new Date();
      if (credentials.expiry_date) {
        expiresAt.setTime(credentials.expiry_date);
      } else if ((credentials as any).expires_in) {
        expiresAt.setSeconds(expiresAt.getSeconds() + (credentials as any).expires_in);
      } else {
        expiresAt.setHours(expiresAt.getHours() + 1);
      }

      // Parse scopes
      const scopes = credentials.scope ? credentials.scope.split(' ') : this.config.scopes;

      return {
        accessToken: credentials.access_token,
        refreshToken: credentials.refresh_token || refreshToken, // Use new if provided, else keep old
        expiresAt,
        scopes,
        provider: 'google',
      };
    } catch (error) {
      throw this.createOAuthError('Failed to refresh access token', error);
    }
  }

  /**
   * Revoke access token (logout)
   */
  async revokeToken(token: string): Promise<void> {
    try {
      await this.oauth2Client.revokeToken(token);
    } catch (error) {
      throw this.createOAuthError('Failed to revoke token', error);
    }
  }

  /**
   * Create a standardized OAuth error
   */
  private createOAuthError(message: string, originalError?: unknown): OAuthError {
    const error = new Error(message) as OAuthError;
    error.code = 'GOOGLE_OAUTH_ERROR';
    error.provider = 'google';

    if (originalError instanceof Error) {
      error.message = `${message}: ${originalError.message}`;
      error.stack = originalError.stack;
    }

    // Extract status code if available
    if (typeof originalError === 'object' && originalError !== null) {
      const err = originalError as any;
      if (err.code) error.code = err.code;
      if (err.status) error.statusCode = err.status;
    }

    return error;
  }
}

// Export singleton instance
export const gmailAuthService = new GmailAuthService();

// Export class for testing
export default GmailAuthService;
