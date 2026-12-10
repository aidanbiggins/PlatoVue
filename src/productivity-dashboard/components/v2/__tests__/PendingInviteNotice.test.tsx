import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PendingInviteNotice } from '../PendingInviteNotice';

const mockSwitch = jest.fn();
const mockRefresh = jest.fn();
jest.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({
    supabaseUser: { id: 'user-1', email: 'me@example.com' },
    refreshMemberships: (...a: any[]) => mockRefresh(...a),
    switchOrganization: (...a: any[]) => mockSwitch(...a),
  }),
}));

const mockPending = jest.fn();
const mockAccept = jest.fn();
jest.mock('../../../services/organizationService', () => ({
  getMyPendingInvites: (...a: any[]) => mockPending(...a),
  acceptInvite: (...a: any[]) => mockAccept(...a),
}));

const INVITE = { id: 'i1', token: 't1', organization_id: 'org-9', organization_name: 'Contoso Ltd', role: 'member', expires_at: '2099-01-01T00:00:00Z' };

beforeEach(() => {
  sessionStorage.clear();
  mockSwitch.mockReset();
  mockRefresh.mockReset().mockResolvedValue(undefined);
  mockPending.mockReset().mockResolvedValue([INVITE]);
  mockAccept.mockReset().mockResolvedValue({ id: 'm1', organization_id: 'org-9' });
});

describe('PendingInviteNotice', () => {
  it('renders nothing when there are no open invites', async () => {
    mockPending.mockResolvedValue([]);
    const { container } = render(<PendingInviteNotice />);
    await waitFor(() => expect(mockPending).toHaveBeenCalled());
    expect(container.querySelector('[data-testid="pending-invite"]')).toBeNull();
  });

  it('shows the invitation and joins the organization on Accept', async () => {
    render(<PendingInviteNotice />);
    expect(await screen.findByText('Contoso Ltd')).toBeTruthy();
    fireEvent.click(screen.getByText('Accept'));
    await waitFor(() => expect(mockSwitch).toHaveBeenCalledWith('org-9'));
    expect(mockAccept).toHaveBeenCalledWith('t1', 'user-1');
    await waitFor(() => expect(screen.queryByTestId('pending-invite')).toBeNull());
  });

  it('"Not now" hides the invitation for the session', async () => {
    render(<PendingInviteNotice />);
    fireEvent.click(await screen.findByText('Not now'));
    expect(screen.queryByTestId('pending-invite')).toBeNull();
    expect(JSON.parse(sessionStorage.getItem('platovue.pendingInvites.dismissed') || '[]')).toEqual(['i1']);
  });
});
