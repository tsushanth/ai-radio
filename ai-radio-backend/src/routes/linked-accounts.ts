/**
 * Linked Accounts Routes
 * Handles OAuth token storage and management for Gmail/Outlook
 */

import express, { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { tokenManager } from '../services/auth/token.manager';
import { requireUser } from '../lib/user-auth';
import { tokenVerifier } from '../lib/user-auth-runtime';
import { userRef } from '../lib/log-privacy';
import { requireAccountProof } from '../services/auth/account-proof';
import { exchangeGoogleServerAuthCode } from '../services/auth/google-server-code';

const router = express.Router();

// Caller checks (lib/user-auth.ts). Android 12.10.1 and iOS still POST without a token, so 'create' has a legacy window (such a
// request must pass services/auth/account-proof.ts). Every other route here needs the owner's session.
const authUserParam = (key: string) => requireUser(() => tokenVerifier(), { key, target: (req) => req.params.userId });
// ================================================
// VALIDATION SCHEMAS
// ================================================

export const createLinkedAccountSchema = z.object({
  provider: z.enum(['google', 'microsoft']),
  email: z.string().email(),
  access_token: z.string().min(1),
  refresh_token: z.string().optional(),
  /** Android 12.16.7+: a Google server auth code, traded here for a refresh token (google-server-code.ts). */
  server_auth_code: z.string().max(2048).nullish(),
  token_expires_at: z.string().datetime().optional(),
  email_enabled: z.boolean().optional().default(true),
  calendar_enabled: z.boolean().optional().default(true),
});

const updatePermissionsSchema = z.object({
  email_enabled: z.boolean().optional(),
  calendar_enabled: z.boolean().optional(),
});

// ================================================
// ROUTES
// ================================================

/**
 * GET /linked-accounts/:userId
 * Get all linked accounts for user
 */
router.get('/:userId', authUserParam('linked-accounts.list'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.params.userId;

    // Get tokens from token manager (checks database and memory)
    const tokens = await tokenManager.getUserTokens(userId);

    // Map to linked account format
    const linkedAccounts = tokens.map((token, index) => ({
      id: `${token.provider}_${index}`,
      provider: token.provider,
      email: token.email,
      emailEnabled: true,
      calendarEnabled: true,
      createdAt: new Date().toISOString(),
    }));

    console.log(`Found ${linkedAccounts.length} linked accounts for user ${userRef(userId)}`);

    res.json({
      success: true,
      linkedAccounts: linkedAccounts,
    });
  } catch (error) {
    console.error('Failed to fetch linked accounts:', error);
    res.status(500).json({
      error: 'Failed to fetch linked accounts',
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

/**
 * POST /linked-accounts/:userId
 * Create new linked account (store OAuth tokens)
 */
router.post('/:userId', authUserParam('linked-accounts.create'), requireAccountProof, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const userId = req.params.userId;
    const validated = createLinkedAccountSchema.parse(req.body);

    const accountId = `acc_${Date.now()}`;

    // Store token in memory and in the Supabase linked_accounts table (token.manager.ts). Tokens are not encrypted at
    // rest there; that belongs in token.manager.ts, not this route.
    // With a server auth code (Android 12.16.7+), keep Google's refresh token so the Daily Brief keeps working after the first hour.
    // If the exchange fails, the access token the app sent is stored as before.
    const exchanged = validated.provider === 'google' && validated.server_auth_code
      ? await exchangeGoogleServerAuthCode(validated.server_auth_code)
      : null;
    await tokenManager.storeTokenFromLinkedAccount(
      userId,
      validated.provider,
      validated.email,
      exchanged?.accessToken ?? validated.access_token,
      exchanged?.refreshToken || validated.refresh_token || null,
      exchanged ? { expiresAt: exchanged.expiresAt, scopes: exchanged.scopes } : {}
    );
    if (validated.server_auth_code) console.log(`Server auth code ${exchanged ? (exchanged.refreshToken ? 'exchanged, refresh token kept' : 'exchanged, no refresh token returned') : 'not exchanged'}`);

    console.log(`Linked account created: ${validated.provider} - ${userRef(validated.email)}`);
    console.log(`Token stored for user ${userRef(userId)}`);

    res.status(201).json({
      success: true,
      linked_account: {
        id: accountId,
        provider: validated.provider,
        email: validated.email,
        email_enabled: validated.email_enabled,
        calendar_enabled: validated.calendar_enabled,
        created_at: new Date().toISOString(),
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({
        error: 'Validation failed',
        issues: error.errors,
      });
    }

    console.error('Failed to create linked account:', error);
    res.status(500).json({
      error: 'Failed to create linked account',
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

/**
 * PATCH /linked-accounts/:userId/:accountId
 * Update linked account permissions
 */
router.patch('/:userId/:accountId', authUserParam('linked-accounts.update'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId, accountId } = req.params;
    const validated = updatePermissionsSchema.parse(req.body);

    // TODO: Update in database
    // const { data: account, error } = await supabase
    //   .from('oauth_tokens')
    //   .update({
    //     email_enabled: validated.email_enabled,
    //     calendar_enabled: validated.calendar_enabled,
    //     updated_at: new Date().toISOString(),
    //   })
    //   .eq('id', accountId)
    //   .eq('user_id', userId)
    //   .select('id, provider, email, email_enabled, calendar_enabled')
    //   .single();

    console.log(`Updated permissions for account ${accountId}: email=${validated.email_enabled}, calendar=${validated.calendar_enabled}`);

    res.json({
      success: true,
      message: 'Permissions updated',
      linked_account: {
        id: accountId,
        ...validated,
        updated_at: new Date().toISOString(),
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({
        error: 'Validation failed',
        issues: error.errors,
      });
    }

    console.error('Failed to update permissions:', error);
    res.status(500).json({
      error: 'Failed to update permissions',
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

/**
 * DELETE /linked-accounts/:userId/:accountId
 * Delete linked account and revoke tokens
 */
router.delete('/:userId/:accountId', authUserParam('linked-accounts.delete'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId, accountId } = req.params;

    // TODO: Fetch token to revoke
    // const { data: account } = await supabase
    //   .from('oauth_tokens')
    //   .select('provider, access_token, refresh_token')
    //   .eq('id', accountId)
    //   .eq('user_id', userId)
    //   .single();

    // TODO: Revoke token with provider
    // if (account) {
    //   if (account.provider === 'google') {
    //     await revokeGoogleToken(decrypt(account.access_token));
    //   } else if (account.provider === 'microsoft') {
    //     await revokeMicrosoftToken(decrypt(account.access_token));
    //   }
    // }

    // TODO: Delete from database
    // await supabase
    //   .from('oauth_tokens')
    //   .delete()
    //   .eq('id', accountId)
    //   .eq('user_id', userId);

    console.log(`Deleted linked account: ${accountId}`);

    res.json({
      success: true,
      message: 'Linked account deleted',
    });
  } catch (error) {
    console.error('Failed to delete linked account:', error);
    res.status(500).json({
      error: 'Failed to delete linked account',
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

/**
 * POST /linked-accounts/:userId/:accountId/refresh
 * Refresh OAuth token
 */
router.post('/:userId/:accountId/refresh', authUserParam('linked-accounts.refresh'), async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { userId, accountId } = req.params;

    // TODO: Fetch current token
    // const { data: account } = await supabase
    //   .from('oauth_tokens')
    //   .select('*')
    //   .eq('id', accountId)
    //   .eq('user_id', userId)
    //   .single();

    // TODO: Refresh token with provider
    // const newTokens = account.provider === 'google'
    //   ? await refreshGoogleToken(decrypt(account.refresh_token))
    //   : await refreshMicrosoftToken(decrypt(account.refresh_token));

    // TODO: Update in database
    // await supabase
    //   .from('oauth_tokens')
    //   .update({
    //     access_token: encrypt(newTokens.access_token),
    //     token_expires_at: newTokens.expires_at,
    //     updated_at: new Date().toISOString(),
    //   })
    //   .eq('id', accountId);

    res.json({
      success: true,
      message: 'Token refreshed',
    });
  } catch (error) {
    console.error('Failed to refresh token:', error);
    res.status(500).json({
      error: 'Failed to refresh token',
      message: error instanceof Error ? error.message : 'Unknown error',
    });
  }
});

export default router;
