/**
 * InviteAcceptPage: the link tells its holder which door to use.
 *
 * A person whose account was made with Google had no password to remember,
 * and the old page only said "Please log in to accept this invite". Another
 * made a second account under a different email, which an invite can never
 * open. These tests pin every state the page can be in.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { InviteAcceptPage } from '../InviteAcceptPage';
import type { InviteWelcome } from '../../productivity-dashboard/services/organizationService';

const mockToken = 't'.repeat(64);
const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  useParams: () => ({ token: mockToken }),
  useNavigate: () => mockNavigate,
}));

let mockUser: { id: string; email: string } | null = null;
const mockSwitchOrganization = jest.fn();
const mockRefreshMemberships = jest.fn();
const mockSignOut = jest.fn();
jest.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    supabaseUser: mockUser,
    loading: false,
    refreshMemberships: (...a: unknown[]) => mockRefreshMemberships(...a),
    switchOrganization: (...a: unknown[]) => mockSwitchOrganization(...a),
    signOut: (...a: unknown[]) => mockSignOut(...a),
  }),
}));

const mockWelcome = jest.fn();
const mockAcceptInvite = jest.fn();
const mockGetUserMemberships = jest.fn();
jest.mock('../../productivity-dashboard/services/organizationService', () => ({
  getInviteWelcome: (...a: unknown[]) => mockWelcome(...a),
  acceptInvite: (...a: unknown[]) => mockAcceptInvite(...a),
  getUserMemberships: (...a: unknown[]) => mockGetUserMemberships(...a),
}));

const mockGoogle = jest.fn();
const mockPassword = jest.fn();
const mockCreate = jest.fn();
const mockLink = jest.fn();
jest.mock('../../lib/authActions', () => ({
  PASSWORD_MIN_LENGTH: 8,
  continueWithGoogle: (...a: unknown[]) => mockGoogle(...a),
  signInWithPassword: (...a: unknown[]) => mockPassword(...a),
  createAccountWithPassword: (...a: unknown[]) => mockCreate(...a),
  emailSignInLink: (...a: unknown[]) => mockLink(...a),
}));

const EMAIL = 'invitee@example.test';
function welcome(overrides: Partial<InviteWelcome> = {}): InviteWelcome {
  return {
    status: 'open', organization_id: 'org-contoso', organization_name: 'Contoso Ltd', role: 'member',
    invited_email: EMAIL, invited_by_name: 'Admin Alpha', expires_at: '2026-09-30T00:00:00Z',
    account_exists: true, signs_in_with_google: true, signs_in_with_password: false, already_member: false, other_organizations: 1,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  mockUser = null;
  mockNavigate.mockReset();
  mockSwitchOrganization.mockReset();
  mockRefreshMemberships.mockReset().mockResolvedValue(undefined);
  mockSignOut.mockReset().mockResolvedValue(undefined);
  mockWelcome.mockReset().mockResolvedValue(welcome());
  mockAcceptInvite.mockReset().mockResolvedValue({ organization_id: 'org-contoso' });
  mockGetUserMemberships.mockReset().mockResolvedValue([]);
  mockGoogle.mockReset().mockResolvedValue({ ok: true });
  mockPassword.mockReset().mockResolvedValue({ ok: true });
  mockCreate.mockReset().mockResolvedValue({ ok: true, signedIn: true });
  mockLink.mockReset().mockResolvedValue({ ok: true });
});

describe('signed out', () => {
  it('welcomes back a Google account with only the Google door, and says there is no password', async () => {
    render(<InviteAcceptPage />);
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeTruthy();
    expect(screen.getByText(/You already have a PlatoVue account for/)).toBeTruthy();
    expect(screen.getByText(/other organization stays as it is/)).toBeTruthy();
    expect(screen.getByText(/no PlatoVue password to remember/)).toBeTruthy();
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.getByText(/Can't get into that Google account/)).toBeTruthy();
    expect(screen.queryByText(/Forgot your password/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Continue with Google/ }));
    await waitFor(() => expect(mockGoogle).toHaveBeenCalledWith(`/invite/${mockToken}`, EMAIL));
    expect(localStorage.getItem(`platovue_invite_continue:${mockToken}`)).toBe('1');
  });

  it('signs a password account in on the page and joins without a second click', async () => {
    mockWelcome.mockResolvedValue(welcome({ signs_in_with_google: false, signs_in_with_password: true, other_organizations: 0 }));
    const { rerender } = render(<InviteAcceptPage />);
    const email = await screen.findByLabelText('Email') as HTMLInputElement;
    expect(email.value).toBe(EMAIL);
    expect(email.readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: /Continue with Google/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in and join Contoso Ltd' }));
    await waitFor(() => expect(mockPassword).toHaveBeenCalledWith(EMAIL, 'secret123'));
    mockUser = { id: 'user-1', email: EMAIL };
    rerender(<InviteAcceptPage />);
    expect(await screen.findByRole('heading', { name: "You're in Contoso Ltd" })).toBeTruthy();
    expect(mockAcceptInvite).toHaveBeenCalledWith(mockToken, 'user-1');
    expect(mockSwitchOrganization).toHaveBeenCalledWith('org-contoso');
  });

  it('shows the password error and offers the emailed link', async () => {
    mockWelcome.mockResolvedValue(welcome({ signs_in_with_google: false, signs_in_with_password: true }));
    mockPassword.mockResolvedValue({ ok: false, message: 'That email and password do not match.' });
    render(<InviteAcceptPage />);
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: /Sign in and join/ }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));
    await waitFor(() => expect(mockLink).toHaveBeenCalledWith(EMAIL, `/invite/${mockToken}`, false, undefined));
    expect(await screen.findByText(/We sent a sign-in link/)).toBeTruthy();
  });

  it('invites a new person to create an account locked to the invited email', async () => {
    mockWelcome.mockResolvedValue(welcome({ account_exists: false, signs_in_with_google: false, other_organizations: 0 }));
    render(<InviteAcceptPage />);
    expect(await screen.findByRole('heading', { name: "You're invited to Contoso Ltd" })).toBeTruthy();
    expect((screen.getByLabelText('Email') as HTMLInputElement).readOnly).toBe(true);
    expect(screen.getByRole('button', { name: /Continue with Google/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Choose a password'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account and join Contoso Ltd' }));
    // The invite token admits the sign-up (migration 107's hook); a confirmation link returns to the invite.
    await waitFor(() => expect(mockCreate).toHaveBeenCalledWith(EMAIL, 'secret123', mockToken, `/invite/${mockToken}`));
    expect((screen.getByLabelText('Choose a password') as HTMLInputElement).minLength).toBe(8);
  });

  it('says the confirmation link brings a new person back here when the project confirms addresses', async () => {
    mockWelcome.mockResolvedValue(welcome({ account_exists: false, signs_in_with_google: false, other_organizations: 0 }));
    mockCreate.mockResolvedValueOnce({ ok: true, signedIn: false });
    render(<InviteAcceptPage />);
    fireEvent.change(await screen.findByLabelText('Choose a password'), { target: { value: 'secret123' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account and join Contoso Ltd' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Open the confirmation link we emailed you; it brings you back to this invite/);
  });

  it('sends a new person a link that carries the invite, so the account can be made', async () => {
    mockWelcome.mockResolvedValue(welcome({ account_exists: false, signs_in_with_google: false, other_organizations: 0 }));
    render(<InviteAcceptPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Email me a sign-in link' }));
    await waitFor(() => expect(mockLink).toHaveBeenCalledWith(EMAIL, `/invite/${mockToken}`, true, mockToken));
  });

  it('sends only a link when the account has neither Google nor a password', async () => {
    mockWelcome.mockResolvedValue(welcome({ signs_in_with_google: false, signs_in_with_password: false }));
    render(<InviteAcceptPage />);
    fireEvent.click(await screen.findByRole('button', { name: `Email a sign-in link to ${EMAIL}` }));
    await waitFor(() => expect(mockLink).toHaveBeenCalledWith(EMAIL, `/invite/${mockToken}`, false, undefined));
  });
});

describe('signed in', () => {
  it('names both accounts when signed in as someone else, and switches on request', async () => {
    mockUser = { id: 'user-2', email: 'other@example.test' };
    render(<InviteAcceptPage />);
    expect(await screen.findByRole('heading', { name: 'This invite is for a different account' })).toBeTruthy();
    expect(screen.getAllByText(EMAIL).length).toBeGreaterThan(0);
    expect(screen.getByText('other@example.test')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: `Sign out and continue as ${EMAIL}` }));
    expect(mockSignOut).toHaveBeenCalledWith(`/invite/${mockToken}`);
    expect(mockAcceptInvite).not.toHaveBeenCalled();
  });

  it('joins on click and says the other organizations stay', async () => {
    mockUser = { id: 'user-1', email: 'INVITEE@example.test' };
    mockWelcome.mockResolvedValue(welcome({ other_organizations: 2 }));
    render(<InviteAcceptPage />);
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Join Contoso Ltd' }));
    expect(await screen.findByText(/Your other organizations are still there/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open Contoso Ltd' }));
    expect(mockNavigate).toHaveBeenCalledWith('/');
  });

  it('finishes the join on return from Google without a click', async () => {
    localStorage.setItem(`platovue_invite_continue:${mockToken}`, '1');
    mockUser = { id: 'user-1', email: EMAIL };
    render(<InviteAcceptPage />);
    expect(await screen.findByRole('heading', { name: "You're in Contoso Ltd" })).toBeTruthy();
    expect(mockAcceptInvite).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(`platovue_invite_continue:${mockToken}`)).toBeNull();
  });

  it('treats a repeat acceptance as success when the membership exists', async () => {
    mockUser = { id: 'user-1', email: EMAIL };
    mockAcceptInvite.mockRejectedValue(new Error('Invite not found or expired'));
    mockGetUserMemberships.mockResolvedValue([{ organization_id: 'org-contoso' }]);
    render(<InviteAcceptPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Join Contoso Ltd' }));
    expect(await screen.findByRole('heading', { name: "You're in Contoso Ltd" })).toBeTruthy();
  });

  it("shows the server's reason when joining fails", async () => {
    mockUser = { id: 'user-1', email: EMAIL };
    mockAcceptInvite.mockRejectedValue(new Error('Something refused'));
    render(<InviteAcceptPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Join Contoso Ltd' }));
    expect((await screen.findByRole('alert')).textContent).toMatch('Something refused');
  });

  it('opens the organization when the invite was already used', async () => {
    mockUser = { id: 'user-1', email: EMAIL };
    mockWelcome.mockResolvedValue(welcome({ status: 'accepted', already_member: true }));
    render(<InviteAcceptPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Contoso Ltd' }));
    await waitFor(() => expect(mockSwitchOrganization).toHaveBeenCalledWith('org-contoso'));
  });
});

describe('links that cannot be used', () => {
  it('explains an expired invite and who to ask', async () => {
    mockWelcome.mockResolvedValue(welcome({ status: 'expired' }));
    render(<InviteAcceptPage />);
    expect(await screen.findByRole('heading', { name: 'This invite has expired' })).toBeTruthy();
    expect(screen.getByText(/Ask Admin Alpha to send a new one/)).toBeTruthy();
  });

  it('explains a link that matches no invite', async () => {
    mockWelcome.mockResolvedValue(null);
    render(<InviteAcceptPage />);
    expect(await screen.findByRole('heading', { name: "This invite link doesn't work" })).toBeTruthy();
  });

  it('offers a retry when the invite could not be read', async () => {
    mockWelcome.mockRejectedValueOnce(new Error('network')).mockResolvedValue(welcome());
    render(<InviteAcceptPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await act(async () => {});
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeTruthy();
  });
});
