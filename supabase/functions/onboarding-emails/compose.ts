// The two onboarding emails a new workspace's creator gets (owner, 2026-10-17:
// "Welcome + one nudge"): a welcome when the workspace is created, and one
// reminder two days later only if the workspace still has no data. Workspace
// name and links only; no candidate data, no numbers.

export type OnboardingKind = 'welcome' | 'nudge';

export interface OnboardingOrg {
  id: string;
  name: string;
  created_at: string;
  created_by: string | null;
  deleted_at: string | null;
}

/** A workspace is due the reminder from 48 hours after it was created, for five days. */
export const NUDGE_AFTER_HOURS = 48;
export const NUDGE_WINDOW_HOURS = 7 * 24;

/**
 * Whether a workspace gets this email at all: it still exists, someone
 * created it, and that someone is not a platform super admin (their test
 * workspaces). The reminder also needs the workspace to be in its window and
 * still empty (no requisitions: not imported, not synced, no example data).
 */
export function isDue(
  kind: OnboardingKind,
  org: OnboardingOrg,
  ctx: { now: Date; creatorIsSuperAdmin: boolean; hasData: boolean },
): boolean {
  if (org.deleted_at || !org.created_by || ctx.creatorIsSuperAdmin) return false;
  if (kind === 'welcome') return true;
  const ageHours = (ctx.now.getTime() - new Date(org.created_at).getTime()) / 3_600_000;
  return ageHours >= NUDGE_AFTER_HOURS && ageHours < NUDGE_WINDOW_HOURS && !ctx.hasData;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

interface Email { subject: string; text: string; html: string }

function render(paragraphs: string[], link: { label: string; href: string }, footer: string): { text: string; html: string } {
  const text = [...paragraphs, '', `${link.label}: ${link.href}`, ...(footer ? ['', footer] : [])].join('\n');
  const p = (s: string) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.5">${escapeHtml(s).replace(/\n/g, '<br>')}</p>`;
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:24px">
${paragraphs.map(p).join('\n')}
<p style="margin:20px 0"><a href="${escapeHtml(link.href)}" style="display:inline-block;background:#f59e0b;color:#111827;text-decoration:none;font-weight:600;padding:10px 16px;border-radius:8px">${escapeHtml(link.label)}</a></p>
${footer ? `<p style="margin:0;font-size:13px;color:#6b7280">${escapeHtml(footer)}</p>\n` : ''}</div></body></html>`;
  return { text, html };
}

/**
 * The wording a super admin edits (onboarding_email_templates, migration 127).
 * Plain text: paragraphs are separated by a blank line, single newlines stay
 * line breaks. The only placeholder is {workspace}.
 */
export interface OnboardingTemplate {
  subject: string;
  body: string;
  button_label: string;
  footer: string;
}

export const WORKSPACE_PLACEHOLDER = '{workspace}';

const fill = (text: string, workspace: string) => text.split(WORKSPACE_PLACEHOLDER).join(workspace);

/** Paragraphs are separated by one or more blank lines; blank paragraphs are dropped. */
export function splitParagraphs(body: string): string[] {
  return body.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/).map(p => p.trim()).filter(Boolean);
}

export function composeOnboardingEmail(kind: OnboardingKind, org: Pick<OnboardingOrg, 'name'>, appUrl: string, template?: OnboardingTemplate | null): Email {
  const href = appUrl.replace(/\/+$/, '') + '/';
  if (template) {
    const { text, html } = render(
      splitParagraphs(template.body).map(paragraph => fill(paragraph, org.name)),
      { label: fill(template.button_label, org.name), href },
      fill(template.footer, org.name),
    );
    // A subject is one line: a name or template with a line break cannot add headers.
    return { subject: fill(template.subject, org.name).replace(/\s+/g, ' ').trim(), text, html };
  }
  if (kind === 'welcome') {
    const { text, html } = render(
      [
        `Your PlatoVue workspace "${org.name}" is ready.`,
        'There are three ways to start:',
        '1. See it with example data. One click, and you can open every page.\n2. Connect Greenhouse. It syncs every 10 minutes. A Greenhouse Site Admin creates the credential, and PlatoVue gives you the steps to send them.\n3. Upload a CSV or Excel export from any other ATS.',
      ],
      { label: 'Open PlatoVue', href },
      'You are getting this because you created a PlatoVue workspace.',
    );
    return { subject: 'Your PlatoVue workspace is ready', text, html };
  }
  const { text, html } = render(
    [
      `Your workspace "${org.name}" has no data yet.`,
      'The quickest way to look around is the example data. It is one click from the first screen.',
      'When you want your own numbers, connect Greenhouse or upload a CSV export.',
    ],
    { label: 'Open PlatoVue', href },
    'This is the only reminder we will send.',
  );
  return { subject: 'Your PlatoVue workspace is still empty', text, html };
}
