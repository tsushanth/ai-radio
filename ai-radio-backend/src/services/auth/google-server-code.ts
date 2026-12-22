/**
 * Exchange a Google "server auth code" from the Android app for tokens the server can keep.
 *
 * Why: the app linked Gmail/Calendar with GoogleAuthUtil.getToken(), which yields only a one-hour access token. The server stored it with
 * no refresh token, so every Daily Brief after the first hour failed until the user linked again (every Google link since Aug 2026 had an
 * empty refresh_token; the reporter check ax_daily_brief_token). The app now also asks Google Sign-In for a server auth code
 * (requestServerAuthCode(GOOGLE_OAUTH_CLIENT_ID, forceCodeForRefreshToken = true)), which this module trades for an access token AND a
 * refresh token; token.manager.ts then refreshes on its own.
 *
 * The code was minted for the same web client the server holds (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET). Codes from an Android app
 * carry no redirect, so redirect_uri is sent as an empty string (Google's documented value for this exchange), not GOOGLE_REDIRECT_URI.
 * Never throws: any failure returns null and the caller keeps the access token the app sent, as before.
 */

import { env } from '../../config/environment';

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

export interface ExchangedGoogleTokens {
  accessToken: string;
  /** Null when Google did not return one (it only does with offline access; the app forces it). */
  refreshToken: string | null;
  expiresAt: Date;
  scopes: string[];
}

export interface ExchangeDeps {
  fetchFn?: typeof fetch;
  clientId?: string;
  clientSecret?: string;
  now?: () => number;
}

export async function exchangeGoogleServerAuthCode(code: string, deps: ExchangeDeps = {}): Promise<ExchangedGoogleTokens | null> {
  const fetchFn = deps.fetchFn ?? fetch;
  const clientId = deps.clientId ?? env.GOOGLE_CLIENT_ID;
  const clientSecret = deps.clientSecret ?? env.GOOGLE_CLIENT_SECRET;
  const now = deps.now ?? Date.now;
  if (!code || !clientId || !clientSecret) return null;
  try {
    const res = await fetchFn(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, grant_type: 'authorization_code', redirect_uri: '' }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => null)) as
      | { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string }
      | null;
    if (!res.ok || !json?.access_token) {
      // Only the error code is logged: the body of a success holds tokens, and an error body holds nothing useful beyond it.
      console.warn(`Google server auth code exchange failed: HTTP ${res.status}${json?.error ? ` ${json.error}` : ''}`);
      return null;
    }
    const seconds = Number(json.expires_in);
    return {
      accessToken: json.access_token,
      refreshToken: json.refresh_token || null,
      expiresAt: new Date(now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 3600) * 1000),
      scopes: json.scope ? json.scope.split(' ').filter(Boolean) : [],
    };
  } catch (e) {
    console.warn(`Google server auth code exchange failed (${e instanceof Error ? e.name : 'error'})`);
    return null;
  }
}
