// The three rules a link from outside the app passes through: where sign-in
// may send someone afterwards, which workspace the link opens in, and what
// the Monday email's link parameters say and leave behind.
import { safeReturnUrl } from '../safeReturnUrl';
import { requestedWorkspace, workspaceToOpen } from '../workspaceLink';
import { dropEmailLandingParams, emailLinkPathKind, isEmailLandingSearch, readEmailLanding } from '../emailLink';

describe('safeReturnUrl', () => {
  it.each([
    '/open-req-status/r1?src=weekly_email&wk=2026-12-14&workspace=o2',
    '/command-center?src=weekly_email&wk=2026-12-14',
    '/settings/integrations/greenhouse',
    '/connect/approve?authorization_id=abc',
    '/',
    '/help#search',
  ])('keeps a path on this site unchanged: %s', url => {
    expect(safeReturnUrl(url)).toBe(url);
  });

  it.each([
    '//evil.com',
    '//evil.com/path',
    '/\\evil.com',
    '\\\\evil.com',
    '/\t/evil.com',
    '/\n/evil.com',
    'https://evil.com',
    'http://evil.com/x',
    'HTTPS://evil.com',
    // eslint-disable-next-line no-script-url
    'javascript:alert(1)',
    'data:text/html,hi',
    ' /x',
    '/x y',
    'evil.com',
    'settings',
    '',
  ])('refuses anything else and goes home: %j', url => {
    expect(safeReturnUrl(url)).toBe('/');
  });

  it('goes home with nothing to go to', () => {
    expect(safeReturnUrl(null)).toBe('/');
    expect(safeReturnUrl(undefined)).toBe('/');
  });
});

describe('workspace links', () => {
  it('reads the workspace the address asks for', () => {
    expect(requestedWorkspace('?workspace=org-2&src=weekly_email')).toBe('org-2');
    expect(requestedWorkspace('workspace=org-2')).toBe('org-2');
    expect(requestedWorkspace('?workspace=')).toBeNull();
    expect(requestedWorkspace('')).toBeNull();
  });

  it('switches a member of the named workspace into it', () => {
    expect(workspaceToOpen('org-2', ['org-1', 'org-2'], 'org-1')).toBe('org-2');
  });

  it('does not switch someone who is not a member, whoever they are', () => {
    // A super admin who is not a member is not a member here either.
    expect(workspaceToOpen('org-9', ['org-1', 'org-2'], 'org-1')).toBeNull();
    expect(workspaceToOpen('org-9', [], null)).toBeNull();
  });

  it('does nothing when the person is already there or the link names no workspace', () => {
    expect(workspaceToOpen('org-1', ['org-1', 'org-2'], 'org-1')).toBeNull();
    expect(workspaceToOpen(requestedWorkspace('?src=weekly_email'), ['org-1', 'org-2'], 'org-1')).toBeNull();
  });
});

describe('Monday email links', () => {
  it('reads the week from a weekly email link and nothing else', () => {
    expect(readEmailLanding('?src=weekly_email&wk=2026-12-14')).toEqual({ wk: '2026-12-14' });
    expect(readEmailLanding('?src=weekly_email&wk=last-week')).toEqual({ wk: null });
    expect(readEmailLanding('?src=weekly_email')).toEqual({ wk: null });
    expect(readEmailLanding('?src=other&wk=2026-12-14')).toBeNull();
    expect(readEmailLanding('')).toBeNull();
    expect(isEmailLandingSearch('?wk=2026-12-14&src=weekly_email')).toBe(true);
    expect(isEmailLandingSearch('?src=newsletter')).toBe(false);
  });

  it('names the kind of page with a fixed code, never the address', () => {
    expect(emailLinkPathKind('/open-req-status/req-123')).toBe('role');
    expect(emailLinkPathKind('/open-req-status/req-123/')).toBe('role');
    expect(emailLinkPathKind('/command-center')).toBe('command_center');
    expect(emailLinkPathKind('/')).toBe('command_center');
    expect(emailLinkPathKind('/open-req-status')).toBe('other');
    expect(emailLinkPathKind('/diagnose/overview')).toBe('other');
    expect(emailLinkPathKind('/candidates/app-1')).toBe('other');
  });

  it('drops src and wk and keeps every other parameter, repeated keys included', () => {
    const rest = new URLSearchParams(dropEmailLandingParams('?src=weekly_email&wk=2026-12-14&businessUnits=BETA&businessUnits=Ops&workspace=org-2&view=friction'));
    expect(rest.has('src')).toBe(false);
    expect(rest.has('wk')).toBe(false);
    expect(rest.getAll('businessUnits')).toEqual(['BETA', 'Ops']);
    expect(rest.get('workspace')).toBe('org-2');
    expect(rest.get('view')).toBe('friction');
    expect(dropEmailLandingParams('?src=weekly_email&wk=2026-12-14')).toBe('');
  });

  it("leaves another link's src alone", () => {
    expect(dropEmailLandingParams('?src=share&wk=3')).toBe('src=share&wk=3');
  });
});
