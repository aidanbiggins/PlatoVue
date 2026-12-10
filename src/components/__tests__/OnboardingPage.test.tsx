// OnboardingPage: where a new account makes its organization (and becomes
// its admin), accepts an invite, or signs out of the wrong account.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => {
  const actual = jest.requireActual('react-router-dom');
  return { ...actual, useNavigate: () => mockNavigate };
});

// Closure state so CRA's resetMocks cannot clear it.
const mockAuth = {
  memberships: [] as Array<{ id: string; organization_id: string; role: string; organization?: { name: string } }>,
  refreshMemberships: jest.fn(),
  switchOrganization: jest.fn(),
  signOut: jest.fn(),
};
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'user-1', memberships: mockAuth.memberships },
    supabaseUser: { id: 'user-1', email: 'founder@new.test' },
    refreshMemberships: (...a: unknown[]) => mockAuth.refreshMemberships(...a),
    switchOrganization: (...a: unknown[]) => mockAuth.switchOrganization(...a),
    signOut: (...a: unknown[]) => mockAuth.signOut(...a),
    loading: false,
  }),
}));

const mockOrg = {
  getMyPendingInvites: jest.fn(),
  acceptInvite: jest.fn(),
  createOrganization: jest.fn(),
};
jest.mock('../../productivity-dashboard/services/organizationService', () => ({
  getMyPendingInvites: (...a: unknown[]) => mockOrg.getMyPendingInvites(...a),
  acceptInvite: (...a: unknown[]) => mockOrg.acceptInvite(...a),
  createOrganization: (...a: unknown[]) => mockOrg.createOrganization(...a),
}));

// eslint-disable-next-line import/first
import OnboardingPage from '../OnboardingPage';

function renderPage(entry = '/onboarding') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <OnboardingPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockAuth.memberships = [];
  mockAuth.refreshMemberships = jest.fn().mockResolvedValue(undefined);
  mockAuth.switchOrganization = jest.fn();
  mockAuth.signOut = jest.fn().mockResolvedValue(undefined);
  mockOrg.getMyPendingInvites = jest.fn().mockResolvedValue([]);
  mockOrg.acceptInvite = jest.fn();
  mockOrg.createOrganization = jest.fn();
  mockNavigate.mockReset();
  localStorage.clear();
});

describe('OnboardingPage', () => {
  it('lets a new account create its organization and go straight in', async () => {
    mockOrg.createOrganization.mockResolvedValue({ id: 'org-new', name: 'Acme' });
    renderPage();
    const name = await screen.findByLabelText(/organization name/i);
    expect(screen.getByText(/You'll be the admin of this organization/)).toBeTruthy();
    fireEvent.change(name, { target: { value: '  Acme  ' } });
    fireEvent.click(screen.getByRole('button', { name: /create organization/i }));

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/'));
    expect(mockOrg.createOrganization).toHaveBeenCalledWith({ name: 'Acme' }, 'user-1');
    expect(mockAuth.refreshMemberships).toHaveBeenCalled();
    expect(mockAuth.switchOrganization).toHaveBeenCalledWith('org-new');
  });

  it('keeps the person on the page with the reason when creation fails', async () => {
    mockOrg.createOrganization.mockRejectedValue(new Error('Failed to create organization: permission denied'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    renderPage();
    fireEvent.change(await screen.findByLabelText(/organization name/i), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByRole('button', { name: /create organization/i }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/permission denied/);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('returns to the page the person came from', async () => {
    mockOrg.createOrganization.mockResolvedValue({ id: 'org-new', name: 'Acme' });
    renderPage('/onboarding?returnUrl=%2Fsettings%2Fintegrations%2Fgreenhouse');
    fireEvent.change(await screen.findByLabelText(/organization name/i), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByRole('button', { name: /create organization/i }));
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/settings/integrations/greenhouse'));
  });

  it('lists an invite addressed to this account and accepts it', async () => {
    mockOrg.getMyPendingInvites.mockResolvedValue([{ id: 'inv-1', token: 't'.repeat(64), organization_id: 'org-team', organization_name: 'Team Co', role: 'member', expires_at: '2026-12-01' }]);
    mockOrg.acceptInvite.mockResolvedValue({ organization_id: 'org-team' });
    renderPage();
    expect(await screen.findByText('Team Co')).toBeTruthy();
    expect(screen.queryByText(/Open the link in your invite email/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /accept/i }));
    await waitFor(() => expect(mockAuth.switchOrganization).toHaveBeenCalledWith('org-team'));
    expect(mockOrg.acceptInvite).toHaveBeenCalledWith('t'.repeat(64), 'user-1');
  });

  it('points an invited person at their invite email when nothing is listed', async () => {
    renderPage();
    expect(await screen.findByText(/Invited by your team\? Open the link in your invite email/)).toBeTruthy();
  });

  it('sends a member with nothing pending straight to their organization', async () => {
    mockAuth.memberships = [{ id: 'm1', organization_id: 'org-a', role: 'admin', organization: { name: 'A' } }];
    renderPage();
    await waitFor(() => expect(mockAuth.switchOrganization).toHaveBeenCalledWith('org-a'));
    expect(mockNavigate).toHaveBeenCalledWith('/');
  });

  it('shows who is signed in and signs out of the wrong account', async () => {
    renderPage();
    expect(await screen.findByText('founder@new.test')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /sign out/i }));
    expect(mockAuth.signOut).toHaveBeenCalledTimes(1);
    // No click event is handed on as a return path.
    expect(mockAuth.signOut.mock.calls[0]).toEqual([]);
  });

  it('never writes the email address to the console', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    renderPage();
    await screen.findByLabelText(/organization name/i);
    const logged = [...log.mock.calls, ...warn.mock.calls].flat().map(String).join(' ');
    expect(logged).not.toContain('founder@new.test');
  });
});
