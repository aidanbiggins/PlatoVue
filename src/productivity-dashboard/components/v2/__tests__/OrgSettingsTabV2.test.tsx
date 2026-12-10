/**
 * OrgSettingsTabV2 — permission-surface regression tests.
 *
 * Members and invites are governed by is_org_admin() only (migrations 043/044),
 * so the tab must gate those controls on the org role rather than on the
 * 'super_admin' flag that useAuth() reports ahead of it. And a write the server
 * refuses must leave the row on screen with the server's message shown, not a
 * green "Member removed".
 *
 * Candidate name access (migrations 080 and 110): the "Candidate names" level picker is
 * on every member row for an admin, the caller's own included; a flip calls
 * the grant/revoke RPC, re-reads the caller's permissions, and comes back if
 * the server refuses; the audit list under the table is the check on it.
 */

import React from 'react';
import { act, render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { OrgSettingsTabV2 } from '../OrgSettingsTabV2';
import { SETTINGS_ARTICLES } from '../../../help/guides/settings';
import type { OrganizationMembership, UserRole } from '../../../types/auth';
import type { CandidateNamePermissionRow, CandidateNamesAuditRow } from '../../../services/organizationService';

const ORG = {
  id: 'org-1',
  name: 'Contoso Ltd',
  slug: 'contoso',
  created_at: '2026-01-01T00:00:00Z',
  created_by: null,
  deleted_at: null,
};

const membership = (role: 'admin' | 'member'): OrganizationMembership => ({
  id: 'membership-self',
  organization_id: ORG.id,
  organization: ORG,
  user_id: 'me',
  role,
  created_at: '2026-01-01T00:00:00Z',
});

let mockUserRole: UserRole | null = 'member';
let mockCurrentOrg = ORG;
let mockMemberships: OrganizationMembership[] = [membership('member')];
const mockRefreshPermissions = jest.fn();

const mockNavigate = jest.fn();
// Desktop unless a phone test says otherwise (jsdom has no matchMedia).
let mockPhone = false;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone }));
// The access editor reads the sidebar's page list; its provider import is stubbed as the sidebar's own tests do.
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('react-router-dom', () => ({ ...jest.requireActual('react-router-dom'), useNavigate: () => mockNavigate }));
jest.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({
    currentOrg: mockCurrentOrg,
    refreshMemberships: jest.fn(),
    refreshPermissions: (...a: any[]) => mockRefreshPermissions(...a),
    userRole: mockUserRole,
    supabaseUser: { id: 'me', email: 'me@example.com' },
    user: { id: 'me', email: 'me@example.com', memberships: mockMemberships, currentOrgId: ORG.id, isSuperAdmin: false },
  }),
}));

const mockGetMembers = jest.fn();
const mockGetInvites = jest.fn();
const mockRemoveMember = jest.fn();
const mockSetLevel = jest.fn();
const mockListNamePermissions = jest.fn();
const mockGetNamesAudit = jest.fn();
const mockGetMcpNames = jest.fn();
const mockSetMcpNames = jest.fn();

// Clearing imported data lives in the Danger zone and reads the dashboard
// context for the same reason; it is a thin wrapper over the shared modal.
jest.mock('../ClearImportedData', () => ({ ClearImportedData: () => null }));

jest.mock('../../../services/organizationService', () => ({
  getOrganizationMembers: (...a: any[]) => mockGetMembers(...a),
  getOrganizationInvites: (...a: any[]) => mockGetInvites(...a),
  // Emails come from get_org_members for admins; tests keep the id fallback.
  getOrgMemberEmails: () => Promise.resolve(new Map()),
  updateOrganization: jest.fn(),
  createInvite: jest.fn(),
  deleteInvite: jest.fn(),
  updateMemberRole: jest.fn(),
  removeMember: (...a: any[]) => mockRemoveMember(...a),
  getInviteUrl: (t: string) => `https://app.test/invite/${t}`,
  deleteOrganizationWithData: jest.fn(),
  setCandidateNamesLevel: (...a: any[]) => mockSetLevel(...a),
  candidateNameLevelOf: (p: string | null | undefined) => (p === 'candidate_names.view' ? 'full' : p === 'candidate_names.initials' ? 'initials' : 'none'),
  listCandidateNamePermissions: (...a: any[]) => mockListNamePermissions(...a),
  getCandidateNamesAudit: (...a: any[]) => mockGetNamesAudit(...a),
  getMcpShowPeopleNames: (...a: any[]) => mockGetMcpNames(...a),
  setMcpShowPeopleNames: (...a: any[]) => mockSetMcpNames(...a),
}));

const OTHER_MEMBER: OrganizationMembership = {
  id: 'membership-other',
  organization_id: ORG.id,
  organization: ORG,
  user_id: 'other',
  role: 'member',
  created_at: '2026-02-01T00:00:00Z',
};

const PENDING_INVITE = {
  id: 'invite-1',
  organization_id: ORG.id,
  email: 'newhire@example.com',
  role: 'admin' as const,
  token: 'secret-token',
  invited_by: 'me',
  created_at: '2026-09-01T00:00:00Z',
  expires_at: '2099-01-01T00:00:00Z',
  accepted_at: null,
};

const OTHER_GRANTED: CandidateNamePermissionRow = {
  permission: 'candidate_names.view',
  user_id: 'other',
  granted_by: 'me',
  granted_at: '2026-09-01T00:00:00Z',
};

const AUDIT_ROWS: CandidateNamesAuditRow[] = [
  { id: 1, organization_id: ORG.id, user_id: 'other', action: 'read', target_user_id: null, person_keys: ['gh:1'], requested: 50, returned: 48, reason: null, at: '2026-09-20T10:00:00Z' },
  { id: 2, organization_id: ORG.id, user_id: null, action: 'ingest', target_user_id: null, person_keys: null, requested: 12, returned: null, reason: null, at: '2026-09-19T10:00:00Z' },
  { id: 3, organization_id: ORG.id, user_id: 'me', action: 'grant', target_user_id: 'other', person_keys: null, requested: null, returned: null, reason: null, at: '2026-09-18T10:00:00Z' },
];

beforeEach(() => {
  mockCurrentOrg = ORG;
  mockUserRole = 'member';
  mockMemberships = [membership('member')];
  mockGetMembers.mockReset().mockResolvedValue([membership('member'), OTHER_MEMBER]);
  mockGetInvites.mockReset().mockResolvedValue([PENDING_INVITE]);
  mockRemoveMember.mockReset();
  mockRefreshPermissions.mockReset().mockResolvedValue(undefined);
  mockSetLevel.mockReset().mockResolvedValue(undefined);
  mockListNamePermissions.mockReset().mockResolvedValue([]);
  mockGetNamesAudit.mockReset().mockResolvedValue([]);
  mockGetMcpNames.mockReset().mockResolvedValue(false);
  mockSetMcpNames.mockReset().mockResolvedValue(undefined);
});

function asAdmin() {
  mockUserRole = 'admin';
  mockMemberships = [membership('admin')];
}

describe('OrgSettingsTabV2 permission gating', () => {
  it('preserves the organization name and offers recovery instead of a false empty team', async () => {
    mockGetMembers.mockRejectedValueOnce(new Error('Failed to fetch'));
    render(<OrgSettingsTabV2 />);
    await screen.findByRole('button', { name: 'Retry loading team' });
    expect((screen.getByLabelText('Organization name') as HTMLInputElement).value).toBe(ORG.name);
    expect(screen.queryByText('No members yet')).toBeNull();
    expect(screen.queryByText('No pending invites')).toBeNull();
    expect(screen.queryByText('Failed to fetch')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry loading team' }));
    await screen.findByText('newhire@example.com');
    expect(screen.queryByRole('button', { name: 'Retry loading team' })).toBeNull();
  });

  it('never shows an unknown invite count as zero', async () => {
    mockGetMembers.mockRejectedValueOnce(new Error('Failed to fetch'));
    render(<OrgSettingsTabV2 />);
    await screen.findByRole('button', { name: 'Retry loading team' });
    expect(screen.getByText('Team not loaded')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Invites' })).toBeTruthy();
    expect(screen.queryByText('Invites (0)')).toBeNull();
    // No empty table under a header row: one state, one way back.
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('says once when the team and candidate name access both fail to load', async () => {
    asAdmin();
    mockGetMembers.mockRejectedValueOnce(new Error('Failed to fetch'));
    mockListNamePermissions.mockRejectedValueOnce(new Error('Failed to fetch'));
    render(<OrgSettingsTabV2 />);
    expect(await screen.findByText(/couldn’t load your team, invitations or candidate name access/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Retry loading team' })).toHaveLength(1);
    expect(screen.queryByText('No name access yet')).toBeNull();
    expect(screen.queryByText('Team not loaded')).toBeNull();
  });

  it('does not show results from the previous organization after switching', async () => {
    let resolveMembers!: (members: OrganizationMembership[]) => void;
    mockGetMembers.mockImplementationOnce(() => new Promise(resolve => { resolveMembers = resolve; }));
    const { rerender } = render(<OrgSettingsTabV2 />);
    mockCurrentOrg = { ...ORG, id: 'org-2', name: 'Second workspace' };
    mockGetMembers.mockResolvedValue([]);
    mockGetInvites.mockResolvedValue([]);
    rerender(<OrgSettingsTabV2 />);
    await screen.findByText('No members yet');
    await act(async () => resolveMembers([OTHER_MEMBER]));
    expect(screen.queryByText('newhire@example.com')).toBeNull();
    expect(screen.queryByText(/other…/)).toBeNull();
    expect((screen.getByLabelText('Organization name') as HTMLInputElement).value).toBe('Second workspace');
    expect(screen.getByText('Members (0)')).toBeTruthy();
  });

  it('ignores a previous organization’s late member-removal completion', async () => {
    asAdmin();
    let resolveRemoval!: () => void;
    mockRemoveMember.mockImplementation(() => new Promise<void>(resolve => { resolveRemoval = resolve; }));
    const { rerender } = render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    fireEvent.click(screen.getByText('Remove'));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove member' }));
    mockCurrentOrg = { ...ORG, id: 'org-2', name: 'Second workspace' };
    mockGetMembers.mockResolvedValue([]);
    mockGetInvites.mockResolvedValue([]);
    rerender(<OrgSettingsTabV2 />);
    await screen.findByText('No members yet');
    await act(async () => resolveRemoval());
    expect(screen.queryByText('Member removed')).toBeNull();
    expect(screen.getByText('Members (0)')).toBeTruthy();
  });

  it('hides the invite Copy Link button from a plain member', async () => {
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');

    expect(screen.queryByTitle('Copy invite link')).toBeNull();
    expect(screen.queryByText('Remove')).toBeNull();
  });

  it('hides member and invite management from a super admin who is not an admin of this org', async () => {
    mockUserRole = 'super_admin';
    mockMemberships = [membership('member')];

    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');

    // organization_members / organization_invites policies have no super-admin
    // clause: these writes would silently do nothing.
    expect(screen.queryByTitle('Copy invite link')).toBeNull();
    expect(screen.queryByText('Remove')).toBeNull();
    // But renaming/deleting the org is allowed for super admins (migration 044).
    expect(screen.getByText('Delete organization')).toBeTruthy();
  });

  it('shows management controls to an admin of this org', async () => {
    asAdmin();

    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');

    expect(screen.getByTitle('Copy invite link')).toBeTruthy();
    expect(screen.getByText('Remove')).toBeTruthy();
  });
});

describe('OrgSettingsTabV2 candidate name access', () => {
  const pickerFor = (userId: string) => screen.getByRole('combobox', { name: `Candidate names for ${userId}` });
  const choose = (userId: string, label: string) => {
    fireEvent.click(pickerFor(userId));
    fireEvent.click(screen.getByRole('option', { name: label }));
  };

  it('shows the Candidate names picker on every row for an admin, their own included', async () => {
    asAdmin();
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');

    const pickers = await screen.findAllByRole('combobox', { name: /Candidate names for/ });
    expect(pickers).toHaveLength(2);
    expect(pickerFor('me').textContent).toContain('Hidden');
    expect(pickerFor('other').textContent).toContain('Hidden');
    // Role and Remove keep their self-exclusion: only the other row has Remove.
    expect(screen.getAllByRole('button', { name: 'Remove', exact: true })).toHaveLength(1);
    // The grant and audit reads are admin reads and happen for this org.
    expect(mockListNamePermissions).toHaveBeenCalledWith(ORG.id);
    expect(mockGetNamesAudit).toHaveBeenCalledWith(ORG.id);
  });

  it('shows no picker and no audit to a plain member, and never asks for the admin reads', async () => {
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');

    expect(screen.queryByRole('combobox', { name: /Candidate names for/ })).toBeNull();
    expect(screen.queryByText('Candidate name access')).toBeNull();
    expect(mockListNamePermissions).not.toHaveBeenCalled();
    expect(mockGetNamesAudit).not.toHaveBeenCalled();
  });

  it('shows the level, who granted it and when, from the permission row', async () => {
    asAdmin();
    mockListNamePermissions.mockResolvedValue([OTHER_GRANTED]);
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');

    await waitFor(() => expect(pickerFor('other').textContent).toContain('Full names'));
    expect(pickerFor('me').textContent).toContain('Hidden');
    expect(screen.getByText(/Full names · granted by me… on/)).toBeTruthy();
  });

  it('shows an initials-only grant as such', async () => {
    asAdmin();
    mockListNamePermissions.mockResolvedValue([{ ...OTHER_GRANTED, permission: 'candidate_names.initials' }]);
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');

    await waitFor(() => expect(pickerFor('other').textContent).toContain('Initials only'));
    expect(screen.getByText(/Initials only · granted by me… on/)).toBeTruthy();
  });

  it('grants full names on the first pick, then re-reads the caller’s permissions and the rows', async () => {
    asAdmin();
    mockListNamePermissions.mockReset().mockResolvedValueOnce([]).mockResolvedValue([OTHER_GRANTED]);
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    await screen.findAllByRole('combobox', { name: /Candidate names for/ });

    choose('other', 'Full names');
    // Optimistic: the picker moves before the server answers.
    expect(pickerFor('other').textContent).toContain('Full names');
    await waitFor(() => expect(mockSetLevel).toHaveBeenCalledWith(ORG.id, 'other', 'full'));
    await waitFor(() => expect(mockRefreshPermissions).toHaveBeenCalled());
    await screen.findByText('Candidate name access: full names');
    // The server's row replaces the optimistic one.
    await screen.findByText(/Full names · granted by me… on/);
  });

  it('grants initials only', async () => {
    asAdmin();
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    await screen.findAllByRole('combobox', { name: /Candidate names for/ });

    choose('other', 'Initials only');
    expect(pickerFor('other').textContent).toContain('Initials only');
    await waitFor(() => expect(mockSetLevel).toHaveBeenCalledWith(ORG.id, 'other', 'initials'));
    await screen.findByText('Candidate name access: initials only');
  });

  it('revokes when a granted picker is set back to Hidden', async () => {
    asAdmin();
    mockListNamePermissions.mockReset().mockResolvedValueOnce([OTHER_GRANTED]).mockResolvedValue([]);
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    await waitFor(() => expect(pickerFor('other').textContent).toContain('Full names'));

    choose('other', 'Hidden');
    expect(pickerFor('other').textContent).toContain('Hidden');
    await waitFor(() => expect(mockSetLevel).toHaveBeenCalledWith(ORG.id, 'other', 'none'));
    await screen.findByText('Candidate name access revoked');
    await waitFor(() => expect(screen.queryByText(/granted by me… on/)).toBeNull());
  });

  it('does nothing when the same level is picked again', async () => {
    asAdmin();
    mockListNamePermissions.mockResolvedValue([OTHER_GRANTED]);
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    await waitFor(() => expect(pickerFor('other').textContent).toContain('Full names'));

    choose('other', 'Full names');
    await waitFor(() => expect(pickerFor('other').textContent).toContain('Full names'));
    expect(mockSetLevel).not.toHaveBeenCalled();
  });

  it('lets an admin grant themselves', async () => {
    asAdmin();
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    await screen.findAllByRole('combobox', { name: /Candidate names for/ });

    choose('me', 'Full names');
    await waitFor(() => expect(mockSetLevel).toHaveBeenCalledWith(ORG.id, 'me', 'full'));
    await waitFor(() => expect(mockRefreshPermissions).toHaveBeenCalled());
  });

  it('rolls the picker back and shows the server message when the grant is refused', async () => {
    asAdmin();
    mockSetLevel.mockRejectedValue(new Error('Only organization admins can manage candidate names'));
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    await screen.findAllByRole('combobox', { name: /Candidate names for/ });

    choose('other', 'Full names');
    await screen.findByText('Only organization admins can manage candidate names');
    expect(pickerFor('other').textContent).toContain('Hidden');
    expect(screen.queryByText('Candidate name access: full names')).toBeNull();
    expect(mockRefreshPermissions).not.toHaveBeenCalled();
  });

  it('lists the audit rows with who, what, count and when', async () => {
    asAdmin();
    mockGetNamesAudit.mockResolvedValue(AUDIT_ROWS);
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');

    const table = await screen.findByRole('table', { name: /Who viewed, was refused, granted or changed candidate names/ });
    expect(within(table).getByText('Viewed names')).toBeTruthy();
    expect(within(table).getByText('48 of 50')).toBeTruthy();
    expect(within(table).getByText('Scheduled sync')).toBeTruthy();
    expect(within(table).getByText('Imported names')).toBeTruthy();
    expect(within(table).getByText('12')).toBeTruthy();
    expect(within(table).getByText('Granted other…')).toBeTruthy();
    expect(screen.queryByText('No name access yet')).toBeNull();
  });

  it('shows only the notice, not a false empty log, when name access fails to load', async () => {
    asAdmin();
    mockListNamePermissions.mockRejectedValueOnce(new Error('Failed to fetch'));
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    expect(await screen.findByText(/couldn’t load candidate name access/)).toBeTruthy();
    expect(screen.queryByText('No name access yet')).toBeNull();
  });

  it('shows the empty state when nothing has happened yet', async () => {
    asAdmin();
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');

    expect(await screen.findByText('No name access yet')).toBeTruthy();
    expect(screen.queryByRole('table', { name: /Who viewed/ })).toBeNull();
  });
});

// The data window, timezone, interview counting and benchmark sharing moved to
// Settings → Counting rules (CountingRulesSettings.test.tsx).
describe('OrgSettingsTabV2 counting rules', () => {
  it('no longer hosts the data window, interviews or benchmark sections', async () => {
    asAdmin();
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    expect(screen.queryByRole('button', { name: /Data window/ })).toBeNull();
    expect(screen.queryByRole('switch', { name: 'Share anonymous benchmarks with other PlatoVue customers' })).toBeNull();
    expect(screen.queryByText('Interviews')).toBeNull();
  });
});

describe('OrgSettingsTabV2 people names for AI connections', () => {
  const NAME = 'Show people names to AI connections';
  const toggle = () => screen.getByRole('switch', { name: NAME });

  it('is off by default, with the one-line helper text, for an admin', async () => {
    asAdmin();
    render(<OrgSettingsTabV2 />);
    await waitFor(() => expect(mockGetMcpNames).toHaveBeenCalledWith(ORG.id));
    await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('false'));
    expect(screen.getByText('When on, AI assistants connected to PlatoVue see recruiter and hiring manager names instead of Recruiter N and Manager N. Candidate names are never shared.')).toBeTruthy();
  });

  it('calls the rpc with the org id when turned on, then off', async () => {
    asAdmin();
    render(<OrgSettingsTabV2 />);
    await waitFor(() => expect(toggle().hasAttribute('disabled')).toBe(false));
    fireEvent.click(toggle());
    await waitFor(() => expect(mockSetMcpNames).toHaveBeenCalledWith(ORG.id, true));
    await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('true'));
    await waitFor(() => expect(toggle().hasAttribute('disabled')).toBe(false));
    fireEvent.click(toggle());
    await waitFor(() => expect(mockSetMcpNames).toHaveBeenLastCalledWith(ORG.id, false));
  });

  it('rolls back and shows the server message when refused', async () => {
    asAdmin();
    mockSetMcpNames.mockRejectedValue(new Error('Only organization admins can change this'));
    render(<OrgSettingsTabV2 />);
    await waitFor(() => expect(toggle().hasAttribute('disabled')).toBe(false));
    fireEvent.click(toggle());
    await screen.findByText('Only organization admins can change this');
    expect(toggle().getAttribute('aria-checked')).toBe('false');
  });

  it('is not offered to a plain member, and nothing is read', async () => {
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    expect(screen.queryByRole('switch', { name: NAME })).toBeNull();
    expect(mockGetMcpNames).not.toHaveBeenCalled();
  });
});

describe('OrgSettingsTabV2 write failures', () => {
  it.each([
    ['Remove', 'Remove member?', 'Cancel'],
    ['Cancel', 'Cancel this invite?', 'Keep invite'],
  ])('retains the %s confirmation through its exit motion', async (triggerName, title, cancelName) => {
    asAdmin();
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    fireEvent.click(screen.getAllByRole('button', { name: triggerName, exact: true })[0]);
    const dialog = await screen.findByRole('dialog', { name: title });
    fireEvent.click(within(dialog).getByRole('button', { name: cancelName, exact: true }));
    expect(dialog.isConnected).toBe(true);
    await waitFor(() => expect(dialog.isConnected).toBe(false));
    expect(mockRemoveMember).not.toHaveBeenCalled();
  });

  it('keeps the member row and shows the server message when the removal is refused', async () => {
    asAdmin();
    mockRemoveMember.mockRejectedValue(
      new Error('You do not have permission to change members of this organization.')
    );

    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');

    // Removal is confirmed through ConfirmDialog, not window.confirm.
    fireEvent.click(screen.getByText('Remove'));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove member' }));

    await waitFor(() =>
      expect(
        screen.getByText('You do not have permission to change members of this organization.')
      ).toBeTruthy()
    );
    // No false success, and the row the server kept is still listed.
    expect(screen.queryByText('Member removed')).toBeNull();
    expect(screen.getAllByText(/other/).length).toBeGreaterThan(0);
  });
});

describe('OrgSettingsTabV2 workspace name and member list copy', () => {
  it('saves the organization name through the save bar, with no inline Save button', async () => {
    asAdmin();
    const updateOrganization = jest.requireMock('../../../services/organizationService').updateOrganization as jest.Mock;
    updateOrganization.mockReset().mockResolvedValue(undefined);
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');

    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: 'Contoso Ltd Inc' } });
    expect(screen.getByRole('region', { name: 'Unsaved changes to the organization name' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(updateOrganization).toHaveBeenCalledWith('org-1', { name: 'Contoso Ltd Inc' }));
    expect(await screen.findByText('Organization name updated.')).toBeTruthy();
  });

  it('blocks an empty name and discards back to the saved one', async () => {
    asAdmin();
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    const input = screen.getByLabelText('Organization name') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '  ' } });
    expect(screen.getByText('Enter a name for the organization.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(input.value).toBe('Contoso Ltd');
  });

  it('writes roles capitalised, dates the app way, and leaves what the Members columns mean to the help', async () => {
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    expect(screen.getAllByText('Admin').length).toBeGreaterThan(0);
    expect(screen.queryByText('admin')).toBeNull();
    expect(screen.getByText(/^(Jan 31|Feb 1), 2026$/)).toBeTruthy();
    expect(screen.queryByText(/which pages and candidate names each member sees/)).toBeNull();
    const article = SETTINGS_ARTICLES.find(a => a.id === 'settings-org-settings');
    const help = (article?.sections ?? []).flatMap(s => [...(s.paragraphs ?? []), ...(s.bullets ?? [])]).join('\n');
    expect(help).toMatch(/Members lists everyone in the workspace with their role and when they joined/);
    expect(help).toMatch(/Each member has an Access setting/);
    expect(help).toMatch(/Each member has a Candidate names level/);
  });
});

describe('OrgSettingsTabV2 on a phone', () => {
  beforeEach(() => { mockPhone = true; asAdmin(); });
  afterEach(() => { mockPhone = false; });

  it('leads with Invites, then Members, and keeps the Danger zone last', async () => {
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    const cards = ['Invites (1)', 'Members (2)', 'Candidate name access', 'AI connections', 'Workspace', 'Danger zone'];
    const titles = screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent ?? '');
    expect(titles.filter(t => cards.includes(t))).toEqual(cards);
    // The send form is the first control on the page.
    expect(screen.getByLabelText('Invite email address')).toBeTruthy();
    // The "moved to Counting rules" note is the help's job on a phone.
    expect(screen.queryByText(/now live under/)).toBeNull();
  });

  it('keeps the order it has always had from 768px up, with the Counting rules note', async () => {
    mockPhone = false;
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    const cards = ['Workspace', 'AI connections', 'Members (2)', 'Candidate name access', 'Invites (1)', 'Danger zone'];
    const titles = screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent ?? '');
    expect(titles.filter(t => cards.includes(t))).toEqual(cards);
    expect(screen.getByText(/now live under/)).toBeTruthy();
    expect(screen.queryByTestId('flash-status')).toBeNull();
  });

  it('says a copied invite link in a flash, not a notice above the cards', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<OrgSettingsTabV2 />);
    await screen.findByText('newhire@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    await waitFor(() => expect(screen.getByTestId('flash-status').textContent).toBe('Invite link copied to clipboard'));
    expect(writeText).toHaveBeenCalledWith('https://app.test/invite/secret-token');
    expect(screen.getAllByText('Invite link copied to clipboard')).toHaveLength(1);
  });
});
