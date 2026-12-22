/**
 * The wording of the onboarding emails (migration 127; Greenhouse ready, 135), as the editor
 * sees it: the rules the server enforces on save, and the preview, written
 * the same way supabase/functions/onboarding-emails/compose.ts renders. If
 * one changes, change the other.
 *
 * Plain text. Paragraphs are separated by a blank line; a single newline stays
 * a line break. {workspace} is the only placeholder.
 */

export type OnboardingEmailKind = 'welcome' | 'nudge' | 'gh_ready';

export interface OnboardingEmailTemplate {
  kind: OnboardingEmailKind;
  subject: string;
  body: string;
  button_label: string;
  footer: string;
  reply_to: string | null;
  updated_at: string;
  updated_by: string | null;
}

/** What the editor holds while typing: every field is text. */
export interface OnboardingEmailDraft {
  subject: string;
  body: string;
  button_label: string;
  footer: string;
  reply_to: string;
}

export const WORKSPACE_PLACEHOLDER = '{workspace}';
export const PREVIEW_WORKSPACE = 'Your workspace';
export const LIMITS = { subject: 150, body: 4000, button: 40, footer: 300 } as const;

/**
 * `name` is the title as it reads mid-sentence ("the reminder email"), and
 * `migration` the one that seeds the kind's row, named when the row is missing.
 */
export const EMAIL_KINDS: { kind: OnboardingEmailKind; title: string; name: string; when: string; migration: string }[] = [
  { kind: 'welcome', title: 'Welcome', name: 'welcome', when: 'Sent when someone creates a workspace.', migration: '127' },
  { kind: 'nudge', title: 'Reminder', name: 'reminder', when: 'Sent once, 48 hours after a workspace is created, only if it still has no data.', migration: '127' },
  { kind: 'gh_ready', title: 'Greenhouse ready', name: 'Greenhouse ready', when: 'Sent once, to the admin who connected Greenhouse, when the first sync has the jobs and applications in.', migration: '135' },
];

export type DraftErrors = Partial<Record<keyof OnboardingEmailDraft, string>>;

const EMAIL = /^[^@\s<>,;"(){}]+@[^@\s<>,;"(){}]+\.[^@\s<>,;"(){}]+$/;
/** Characters as Postgres char_length counts them (code points), not UTF-16 units. */
const size = (text: string) => [...text].length;
const OTHER_BRACES = /[{}]/;

export function draftOf(template: OnboardingEmailTemplate): OnboardingEmailDraft {
  return {
    subject: template.subject,
    body: template.body,
    button_label: template.button_label,
    footer: template.footer,
    reply_to: template.reply_to ?? '',
  };
}

export function draftsEqual(a: OnboardingEmailDraft, b: OnboardingEmailDraft): boolean {
  return a.subject.trim() === b.subject.trim()
    && a.body.trim() === b.body.trim()
    && a.button_label.trim() === b.button_label.trim()
    && a.footer.trim() === b.footer.trim()
    && a.reply_to.trim() === b.reply_to.trim();
}

const strayBraces = (text: string) => OTHER_BRACES.test(text.split(WORKSPACE_PLACEHOLDER).join(''));
const PLACEHOLDER_MESSAGE = 'Only {workspace} can go in braces. Remove any other { or }.';

/** The server's rules (admin_save_onboarding_email_template), said in the editor's words. */
export function validateDraft(draft: OnboardingEmailDraft): DraftErrors {
  const errors: DraftErrors = {};
  const subject = draft.subject.trim();
  const body = draft.body.trim();
  const button = draft.button_label.trim();
  const footer = draft.footer.trim();
  const reply = draft.reply_to.trim();
  if (!subject) errors.subject = 'Enter a subject.';
  else if (size(subject) > LIMITS.subject) errors.subject = `The subject can be up to ${LIMITS.subject} characters (now ${size(subject)}).`;
  else if (/[\r\n]/.test(subject)) errors.subject = 'The subject must be a single line.';
  else if (strayBraces(subject)) errors.subject = PLACEHOLDER_MESSAGE;
  if (!body) errors.body = 'Enter the message.';
  else if (size(body) > LIMITS.body) errors.body = `The message can be up to ${LIMITS.body} characters (now ${size(body)}).`;
  else if (strayBraces(body)) errors.body = PLACEHOLDER_MESSAGE;
  if (!button) errors.button_label = 'Enter a button label.';
  else if (size(button) > LIMITS.button) errors.button_label = `The button label can be up to ${LIMITS.button} characters (now ${size(button)}).`;
  else if (strayBraces(button)) errors.button_label = PLACEHOLDER_MESSAGE;
  if (size(footer) > LIMITS.footer) errors.footer = `The footer can be up to ${LIMITS.footer} characters (now ${size(footer)}).`;
  else if (strayBraces(footer)) errors.footer = PLACEHOLDER_MESSAGE;
  if (reply && (size(reply) > 254 || !EMAIL.test(reply))) errors.reply_to = 'Enter one email address, or leave this empty.';
  return errors;
}

export interface EmailPreview {
  subject: string;
  paragraphs: string[];
  button: string;
  footer: string;
}

const fill = (text: string, workspace: string) => text.split(WORKSPACE_PLACEHOLDER).join(workspace);

/** Same split as compose.ts: blank lines separate paragraphs; single newlines stay. */
export function splitParagraphs(body: string): string[] {
  return body.replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/).map(p => p.trim()).filter(Boolean);
}

export function renderPreview(draft: OnboardingEmailDraft, workspace: string = PREVIEW_WORKSPACE): EmailPreview {
  return {
    subject: fill(draft.subject, workspace).replace(/\s+/g, ' ').trim(),
    paragraphs: splitParagraphs(draft.body).map(p => fill(p, workspace)),
    button: fill(draft.button_label, workspace).trim(),
    footer: fill(draft.footer, workspace).trim(),
  };
}
