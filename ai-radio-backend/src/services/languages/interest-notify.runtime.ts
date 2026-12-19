/**
 * Production wiring of services/languages/interest-notify.ts: Supabase (service role) for the rows, the people's push settings and sign-in
 * identities, and the existing PushNotificationService for the send. Nothing here runs on import and no job calls it.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '../../config/environment';
import { pushNotificationService } from '../notifications/push.service';
import { languageControls } from './controls';
import { emailVariants } from '../user/account-deletion';
import type { InterestRow, MarkStatus, NotifyDeps, NotifyStore, Recipient } from './interest-notify';

export function supabaseNotifyStore(db: SupabaseClient): NotifyStore {
  return {
    async claim(language, limit, dryRun) {
      const { data, error } = await db.rpc('language_interest_claim', { p_language: language, p_limit: limit, p_dry_run: dryRun });
      if (error) throw new Error('language_interest_claim failed');
      return ((data ?? []) as Array<{ row_id: number; row_user_id: string | null; row_install_id: string | null }>).map((r) => ({
        id: Number(r.row_id), userId: r.row_user_id, installId: r.row_install_id,
      }));
    },
    async mark(id: number, status: MarkStatus) {
      const patch: Record<string, unknown> = { notify_status: status };
      if (status === 'sent') patch.notified_at = new Date().toISOString();
      const { error } = await db.from('language_interest').update(patch).eq('id', id);
      if (error) throw new Error('language_interest mark failed');
    },
  };
}

/**
 * Device tokens and push preference. A signed-in row: the address is looked up from the auth id at send time (it is never stored in
 * language_interest) and user_settings is read under that address. An install row: user_settings keyed by the install id, which is how the
 * app registers a device before sign-in. Absent settings = no device.
 */
export function supabaseRecipientResolver(db: SupabaseClient): (row: InterestRow) => Promise<Recipient> {
  return async (row) => {
    let keys: string[] = [];
    if (row.userId) {
      const { data, error } = await db.auth.admin.getUserById(row.userId);
      if (error) throw new Error('auth lookup failed');
      keys = emailVariants(data?.user?.email ?? '');
    } else if (row.installId) {
      keys = [row.installId];
    }
    if (keys.length === 0) return { pushEnabled: true, tokens: [] };
    const { data, error } = await db.from('user_settings').select('device_tokens, notifications_enabled').in('user_id', keys);
    if (error) throw new Error('settings lookup failed');
    const rows = (data ?? []) as Array<{ device_tokens: string[] | null; notifications_enabled: boolean | null }>;
    // Any matching row that switched notifications off wins: an opt-out is never overridden by another row.
    if (rows.some((r) => r.notifications_enabled === false)) return { pushEnabled: false, tokens: [] };
    return { pushEnabled: true, tokens: [...new Set(rows.flatMap((r) => r.device_tokens ?? []))] };
  };
}

export function productionNotifyDeps(db: SupabaseClient, log: (m: string) => void = console.log): NotifyDeps {
  return {
    store: supabaseNotifyStore(db),
    resolveRecipient: supabaseRecipientResolver(db),
    send: (tokens, m) => pushNotificationService.sendToUser(tokens, { title: m.title, body: m.body, data: m.data }),
    isLanguageEnabled: (l) => languageControls.isEnabled(l),
    pausedReason: () => languageControls.pausedReason(),
    pushConfigured: () => !!(env.FCM_SERVER_KEY || (env.APNS_KEY_ID && env.APNS_TEAM_ID && env.APNS_PRIVATE_KEY)),
    log,
  };
}
