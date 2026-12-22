/**
 * Links in the Monday email carry ?src=weekly_email&wk=<week start, YYYY-MM-DD>
 * (the week the email covers, weekly_digests.week_start). On landing the app
 * records one email_link_opened event, then drops those two parameters and
 * keeps every other one (filters, ?workspace=, ?view=).
 *
 * The event never carries the address: only the week and a fixed code for
 * the kind of page ('role', 'command_center', 'other'), so no role id leaves.
 */

export const EMAIL_LINK_SRC = 'weekly_email';

export type EmailLinkPathKind = 'role' | 'command_center' | 'other';

export interface EmailLanding {
  /** The week the email covered, or null when the link's wk is missing or malformed. */
  wk: string | null;
}

function paramsOf(search: string): URLSearchParams {
  return new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
}

/** Whether the address is a link from the weekly email. */
export function isEmailLandingSearch(search: string): boolean {
  return paramsOf(search).get('src') === EMAIL_LINK_SRC;
}

/** The email link the address carries, or null when it is not one. */
export function readEmailLanding(search: string): EmailLanding | null {
  const params = paramsOf(search);
  if (params.get('src') !== EMAIL_LINK_SRC) return null;
  const wk = params.get('wk');
  return { wk: wk && /^\d{4}-\d{2}-\d{2}$/.test(wk) ? wk : null };
}

/** The kind of page an email link opened: a role's page, Command Center, or anything else. */
export function emailLinkPathKind(pathname: string): EmailLinkPathKind {
  const path = pathname.split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  if (/^\/open-req-status\/[^/]+$/.test(path)) return 'role';
  if (path === '/' || path === '/command-center') return 'command_center';
  return 'other';
}

/**
 * The query without the email's two parameters (src only when it is the
 * email's), every other parameter kept as it is, repeated keys included.
 * Returned without the leading "?", possibly empty.
 */
export function dropEmailLandingParams(search: string): string {
  const params = paramsOf(search);
  if (params.get('src') !== EMAIL_LINK_SRC) return params.toString();
  params.delete('src');
  params.delete('wk');
  return params.toString();
}
