// The two onboarding emails a new workspace's creator gets (owner, 2026-10-17:
// "Welcome + one nudge"): a welcome when the workspace is created, and one
// reminder two days later only if the workspace still has no data. And one
// to the admin who connected Greenhouse when its first sync has the reqs and
// candidates in (owner, 2026-12-21: "Greenhouse data is ready"). Workspace
// name and links only; no candidate data, no numbers.

export type OnboardingKind = 'welcome' | 'nudge' | 'gh_ready';

export const ONBOARDING_KINDS: readonly OnboardingKind[] = ['welcome', 'nudge', 'gh_ready'];

export function isOnboardingKind(value: unknown): value is OnboardingKind {
  return typeof value === 'string' && (ONBOARDING_KINDS as readonly string[]).includes(value);
}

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
 * to have none of its own data yet (see hasOwnData).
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

/**
 * Whether a workspace has its own data, for the reminder: any requisition,
 * unless all it holds is example data (organizations.example_data_at set,
 * migration 133, and no Greenhouse connection). Owner, 2026-12-21: a
 * workspace with only example data still gets the reminder to connect its
 * own. When the flag cannot be read it counts as not set (as before 133).
 */
export function hasOwnData(facts: { anyRequisition: boolean; exampleDataAt: string | null; greenhouseConnected: boolean }): boolean {
  if (!facts.anyRequisition) return false;
  return !(facts.exampleDataAt && !facts.greenhouseConnected);
}

/**
 * The Greenhouse-ready email goes out only for a connection made in the last
 * 7 days, so an organization that connected long ago never gets it (the
 * migration also marks every organization whose first sync had already
 * finished as done, unsent).
 */
export const GH_READY_WINDOW_HOURS = 7 * 24;

/** The two resources the waiting screen opens the dashboard on (GreenhouseOnboardingScreen). */
export const GH_READY_RESOURCES = ['jobs', 'applications'] as const;

export interface GhSyncRow {
  resource: string;
  status: string | null;
  sync_mode: string | null;
  started_at: string | null;
  completed_at: string | null;
}

/**
 * Whether the first pull of one resource has finished since Greenhouse was
 * connected: it completed, or it has moved on to a delta pass (a delta pass
 * starts only after a completed one), and that pass is not older than the
 * connection.
 */
function resourceFirstPassDone(row: GhSyncRow | undefined, connectedAt: number): boolean {
  if (!row) return false;
  const done = row.status === 'completed' || row.sync_mode === 'delta';
  if (!done) return false;
  const at = Date.parse(row.completed_at ?? row.started_at ?? '');
  return Number.isFinite(at) && at >= connectedAt;
}

/** Jobs and applications have both finished their first pull since the connection. */
export function ghFirstSyncDone(rows: GhSyncRow[], connectedAt: string): boolean {
  const connected = Date.parse(connectedAt);
  if (!Number.isFinite(connected)) return false;
  return GH_READY_RESOURCES.every(resource => resourceFirstPassDone(rows.find(r => r.resource === resource), connected));
}

export type GhReadyDecision =
  | 'due'
  | 'already_sent'
  | 'org_gone'
  | 'no_connector'
  | 'staff'
  | 'too_old'
  | 'not_ready';

/**
 * Whether the admin who connected Greenhouse gets "Your Greenhouse data is
 * in PlatoVue" now. Once only (the ledger), only for a connection made in the
 * last 7 days, never for a deleted workspace or one a platform super admin
 * created or connected (staff test workspaces), and only once jobs and
 * applications have finished their first pull.
 */
export function ghReadyDecision(input: {
  now: Date;
  org: Pick<OnboardingOrg, 'deleted_at' | 'created_by'> | null;
  integration: { created_at: string; created_by: string | null };
  syncRows: GhSyncRow[];
  alreadySent: boolean;
  superAdminIds: ReadonlySet<string>;
}): GhReadyDecision {
  if (input.alreadySent) return 'already_sent';
  if (!input.org || input.org.deleted_at) return 'org_gone';
  const connector = input.integration.created_by;
  if (!connector) return 'no_connector';
  if (input.superAdminIds.has(connector) || (!!input.org.created_by && input.superAdminIds.has(input.org.created_by))) return 'staff';
  const connectedAt = Date.parse(input.integration.created_at);
  const ageHours = (input.now.getTime() - connectedAt) / 3_600_000;
  if (!Number.isFinite(ageHours) || ageHours < 0 || ageHours >= GH_READY_WINDOW_HOURS) return 'too_old';
  return ghFirstSyncDone(input.syncRows, input.integration.created_at) ? 'due' : 'not_ready';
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
  if (kind === 'gh_ready') {
    const { text, html } = render(
      [
        `Your workspace "${org.name}" finished its first Greenhouse sync. Your roles and candidates are ready to look at.`,
        'From now on it syncs every 10 minutes.',
      ],
      { label: 'Open PlatoVue', href },
      'You are getting this because you connected Greenhouse to PlatoVue.',
    );
    return { subject: 'Your Greenhouse data is in PlatoVue', text, html };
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
