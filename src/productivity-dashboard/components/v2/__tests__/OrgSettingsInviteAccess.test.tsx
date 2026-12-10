/**
 * Invite access (migration 129): an admin decides what a member invitee may
 * see before the invite exists, and can change it while the invite is
 * pending. The invite carries it; accepting copies it to the member in the
 * same step, so there is no moment of full access.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { OrgSettingsTabV2 } from '../OrgSettingsTabV2';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { DEFAULT_CONFIG } from '../../../types/config';

const ORG = { id: 'org-1', name: 'Contoso Ltd', slug: 'contoso', created_at: '2026-01-01T00:00:00Z', created_by: null, deleted_at: null };

jest.mock('../../../../lib/supabase', () => ({ supabase: null }));
jest.mock('../../../hooks/dashboardContextObject', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('react-router-dom', () => ({ ...jest.requireActual('react-router-dom'), useNavigate: () => jest.fn() }));
jest.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({
    currentOrg: { id: 'org-1', name: 'Contoso Ltd', slug: 'contoso', created_at: '2026-01-01T00:00:00Z', created_by: null, deleted_at: null },
    refreshMemberships: jest.fn(),
    refreshPermissions: jest.fn(),
    userRole: 'admin',
    supabaseUser: { id: 'me', email: 'me@example.com' },
    user: {
      id: 'me', email: 'me@example.com', currentOrgId: 'org-1', isSuperAdmin: false,
      memberships: [{ id: 'm-self', organization_id: 'org-1', user_id: 'me', role: 'admin', created_at: '2026-01-01T00:00:00Z',
        organization: { id: 'org-1', name: 'Contoso Ltd', slug: 'contoso', created_at: '2026-01-01T00:00:00Z', created_by: null, deleted_at: null } }],
    },
  }),
}));
jest.mock('../ClearImportedData', () => ({ ClearImportedData: () => null }));

const mockCreateInvite = jest.fn();
const mockGetInvites = jest.fn();
jest.mock('../../../services/organizationService', () => ({
  getOrganizationMembers: () => Promise.resolve([]),
  getOrganizationInvites: (...a: any[]) => mockGetInvites(...a),
  getOrgMemberEmails: () => Promise.resolve(new Map()),
  updateOrganization: jest.fn(),
  createInvite: (...a: any[]) => mockCreateInvite(...a),
  deleteInvite: jest.fn(),
  updateMemberRole: jest.fn(),
  removeMember: jest.fn(),
  getInviteUrl: (t: string) => `https://app.test/invite/${t}`,
  deleteOrganizationWithData: jest.fn(),
  setCandidateNamesLevel: jest.fn(),
  candidateNameLevelOf: () => 'none',
  listCandidateNamePermissions: () => Promise.resolve([]),
  getCandidateNamesAudit: () => Promise.resolve([]),
  getMcpShowPeopleNames: () => Promise.resolve(false),
  setMcpShowPeopleNames: jest.fn(),
}));

const mockSaveInviteAccess = jest.fn();
jest.mock('../../../services/memberAccessService', () => ({
  ...jest.requireActual('../../../services/memberAccessService'),
  listAccess: () => Promise.resolve(new Map()),
  saveInviteAccess: (...a: any[]) => mockSaveInviteAccess(...a),
}));

const PENDING = {
  id: 'invite-1', organization_id: ORG.id, email: 'odile@example.com', role: 'member' as const, token: 'tok',
  invited_by: 'me', created_at: '2026-10-01T00:00:00Z', expires_at: '2099-01-01T00:00:00Z', accepted_at: null,
  access_pages: null, access_locked_filters: null, access_hide_offer_pay: false,
};

beforeEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useDashboard } = require('../../../hooks/dashboardContextObject');
  useDashboard.mockReturnValue({
    state: {
      dataStore: { users: [], requisitions: [], config: DEFAULT_CONFIG },
      filters: { dateRange: { startDate: new Date(2026, 6, 1), endDate: new Date(2026, 9, 1) }, useWeighted: false, normalizeByLoad: false },
    },
  });
  mockGetInvites.mockReset().mockResolvedValue([PENDING]);
  mockCreateInvite.mockReset().mockImplementation((_org, input) => Promise.resolve({
    ...PENDING, id: 'invite-2', email: input.email, role: input.role, ...input.access,
  }));
  mockSaveInviteAccess.mockReset().mockResolvedValue(undefined);
});

const renderPage = () => render(<DataMaskingProvider><OrgSettingsTabV2 /></DataMaskingProvider>);

/** Restrict to one page and hide pay in the open editor, then save. */
function restrictInEditor() {
  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Restricted' }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'None' }));
  fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Open req status' }));
  fireEvent.click(within(dialog).getByRole('checkbox', { name: /Hide base salary/ }));
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save access' }));
}

it('sends a member invite with the access chosen before it was created', async () => {
  renderPage();
  await screen.findByText('odile@example.com');
  expect(screen.getByText('Access when they join:')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Invite email address'), { target: { value: 'new@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: /Edit access for this invite/ }));
  restrictInEditor();
  expect(screen.getByRole('button', { name: /Edit access for this invite. Now: Restricted · 1 page, offer pay hidden/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
  await waitFor(() => expect(mockCreateInvite).toHaveBeenCalled());
  expect(mockCreateInvite.mock.calls[0][1]).toEqual({
    email: 'new@example.com',
    role: 'member',
    access: { access_pages: ['tab:open-req-status'], access_locked_filters: null, access_hide_offer_pay: true },
  });
  // The form is ready for the next invite, at full access again.
  expect(screen.getByRole('button', { name: /Edit access for this invite. Now: Full access/ })).toBeTruthy();
});

it('sends full access (no columns set) when nothing was chosen', async () => {
  renderPage();
  await screen.findByText('odile@example.com');
  fireEvent.change(screen.getByLabelText('Invite email address'), { target: { value: 'new@example.com' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
  await waitFor(() => expect(mockCreateInvite).toHaveBeenCalled());
  expect(mockCreateInvite.mock.calls[0][1].access).toEqual({ access_pages: null, access_locked_filters: null, access_hide_offer_pay: false });
});

it('changes a pending invite\'s access and shows it on the row', async () => {
  renderPage();
  await screen.findByText('odile@example.com');
  fireEvent.click(screen.getByRole('button', { name: /Edit access for odile@example.com when they join. Now: Full access/ }));
  restrictInEditor();
  await waitFor(() => expect(mockSaveInviteAccess).toHaveBeenCalledWith('invite-1', { pages: ['tab:open-req-status'], lockedFilters: null, hideOfferPay: true }));
  expect(await screen.findByRole('button', { name: /Edit access for odile@example.com when they join. Now: Restricted · 1 page, offer pay hidden/ })).toBeTruthy();
});

it('says so when the invitee joined before the change was saved', async () => {
  const { INVITE_ALREADY_ACCEPTED } = jest.requireActual('../../../services/memberAccessService');
  mockSaveInviteAccess.mockRejectedValue(new Error(INVITE_ALREADY_ACCEPTED));
  renderPage();
  await screen.findByText('odile@example.com');
  fireEvent.click(screen.getByRole('button', { name: /Edit access for odile@example.com when they join/ }));
  restrictInEditor();
  expect(await screen.findByText(INVITE_ALREADY_ACCEPTED)).toBeTruthy();
});

it('offers no access choice for an admin invite', async () => {
  mockGetInvites.mockResolvedValue([{ ...PENDING, role: 'admin' }]);
  renderPage();
  await screen.findByText('odile@example.com');
  expect(screen.getAllByText('Full (admin)').length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: /Edit access for odile@example.com/ })).toBeNull();
});
