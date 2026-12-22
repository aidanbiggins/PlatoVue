/**
 * The Monday email on or off, per member and organization
 * (weekly_digest_prefs, migration 136). Each member reads and sets only
 * their own row; with no row the email is on (owner, 2026-12-21: on by
 * default for members of organizations with their own data). The email's
 * own off link writes the same row.
 *
 * Before migration 136 is applied the table is missing: the read answers
 * `available: false` and the setting stays out of sight.
 */
import { supabase } from '../../lib/supabase';

const TABLE = 'weekly_digest_prefs';
const MISSING_TABLE_CODES = new Set(['PGRST205', '42P01']);

export type WeeklyDigestPref = { available: true; enabled: boolean } | { available: false };

function isMissingTable(error: { code?: string } | null, status?: number): boolean {
  return status === 404 || (!!error?.code && MISSING_TABLE_CODES.has(error.code));
}

/** Whether this member gets the Monday email in this organization. Throws when it cannot be read. */
export async function getWeeklyDigestPref(organizationId: string, userId: string): Promise<WeeklyDigestPref> {
  if (!supabase) return { available: false };
  const { data, error, status } = await supabase
    .from(TABLE)
    .select('enabled')
    .eq('user_id', userId)
    .eq('organization_id', organizationId)
    .maybeSingle();
  if (isMissingTable(error, status)) return { available: false };
  if (error) throw new Error(error.message);
  const enabled = (data as { enabled?: unknown } | null)?.enabled;
  return { available: true, enabled: enabled !== false };
}

/** Turn this member's Monday email on or off. Throws when the server refuses. */
export async function setWeeklyDigestEnabled(organizationId: string, userId: string, enabled: boolean): Promise<void> {
  if (!supabase) throw new Error('Not connected to the server.');
  const { error } = await supabase
    .from(TABLE)
    .upsert({ user_id: userId, organization_id: organizationId, enabled, updated_at: new Date().toISOString() }, { onConflict: 'user_id,organization_id' });
  if (error) throw new Error(error.message);
}

const TEST_ERRORS: Record<string, string> = {
  no_resend_key: 'Email sending is not set up on the server.',
  no_unsub_secret: 'Email sending is not set up on the server.',
  forbidden: 'Only platform staff can send a test.',
  no_caller_email: 'Your account has no email address.',
  content_refused: 'This week\'s email did not pass the privacy check, so it was not sent.',
};

/**
 * A platform super admin's preview: this week's email for them in this
 * organization (a made-up sample when there is no draft) to their own
 * address. Records nothing.
 */
export async function sendWeeklyDigestTest(organizationId: string): Promise<{ sample: boolean }> {
  if (!supabase) throw new Error('Supabase is not configured');
  const url = process.env.REACT_APP_SUPABASE_URL;
  if (!url) throw new Error('REACT_APP_SUPABASE_URL is not configured');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('Sign in again to send a test.');
  const res = await fetch(`${url}/functions/v1/weekly-digest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ test_to_self: true, organization_id: organizationId }),
  });
  const body = await res.json().catch(() => ({})) as { error?: string; sample?: boolean };
  if (!res.ok) throw new Error((body.error && TEST_ERRORS[body.error]) || 'The test email could not be sent. Try again in a moment.');
  return { sample: body.sample === true };
}
