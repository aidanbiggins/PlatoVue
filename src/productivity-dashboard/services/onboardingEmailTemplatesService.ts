/**
 * Super-admin editing of the onboarding emails' wording (migration 127; Greenhouse ready, 135).
 *
 * Reads and saves go through admin_onboarding_email_templates() and
 * admin_save_onboarding_email_template(), which refuse anyone but a super
 * admin and write an audit row (never the wording). "Send me a test" calls the
 * onboarding-emails function in test_to_self mode: it sends the SAVED wording
 * to the caller's own address and nowhere else.
 */

import { supabase } from '../../lib/supabase';
import { EMAIL_KINDS, type OnboardingEmailDraft, type OnboardingEmailKind, type OnboardingEmailTemplate } from '../utils/onboardingEmailTemplate';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

function toTemplate(row: any): OnboardingEmailTemplate {
  return {
    kind: EMAIL_KINDS.find(k => k.kind === row.kind)?.kind ?? 'welcome',
    subject: text(row.subject),
    body: text(row.body),
    button_label: text(row.button_label),
    footer: text(row.footer),
    reply_to: typeof row.reply_to === 'string' && row.reply_to ? row.reply_to : null,
    updated_at: text(row.updated_at),
    updated_by: typeof row.updated_by === 'string' ? row.updated_by : null,
  };
}

export async function fetchOnboardingEmailTemplates(): Promise<OnboardingEmailTemplate[]> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.rpc('admin_onboarding_email_templates');
  if (error) throw error;
  return ((data ?? []) as any[]).map(toTemplate);
}

/** Saves one email. A rule the server refuses comes back as the Error's message. */
export async function saveOnboardingEmailTemplate(kind: OnboardingEmailKind, draft: OnboardingEmailDraft): Promise<OnboardingEmailTemplate> {
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await supabase.rpc('admin_save_onboarding_email_template', {
    p_kind: kind,
    p_subject: draft.subject,
    p_body: draft.body,
    p_button_label: draft.button_label,
    p_footer: draft.footer,
    p_reply_to: draft.reply_to.trim() || null,
  });
  if (error) throw new Error(error.message);
  return toTemplate(Array.isArray(data) ? data[0] : data);
}

function functionUrl(): string {
  const url = process.env.REACT_APP_SUPABASE_URL;
  if (!url) throw new Error('REACT_APP_SUPABASE_URL is not configured');
  return `${url}/functions/v1/onboarding-emails`;
}

const TEST_ERRORS: Record<string, string> = {
  no_resend_key: 'Email sending is not set up on the server.',
  forbidden: 'Only platform staff can send a test.',
  no_caller_email: 'Your account has no email address.',
};

/** Sends the saved wording of `kind` to the signed-in super admin's own address. */
export async function sendOnboardingEmailTest(kind: OnboardingEmailKind): Promise<void> {
  if (!supabase) throw new Error('Supabase is not configured');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('Sign in again to send a test.');
  const res = await fetch(functionUrl(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ kind, test_to_self: true }),
  });
  const body = await res.json().catch(() => ({})) as { error?: string };
  if (!res.ok) throw new Error((body.error && TEST_ERRORS[body.error]) || 'The test email could not be sent. Try again in a moment.');
}
