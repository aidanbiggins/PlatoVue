import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ConnectApprovePage } from '../ConnectApprovePage';

const calls: string[] = [];
const mockOauth = {
  getAuthorizationDetails: jest.fn(),
  approveAuthorization: jest.fn(),
  denyAuthorization: jest.fn(),
};
const mockRpc = jest.fn();

jest.mock('../../../lib/supabase', () => ({
  supabase: {
    auth: {
      oauth: {
        getAuthorizationDetails: (...a: unknown[]) => mockOauth.getAuthorizationDetails(...a),
        approveAuthorization: (...a: unknown[]) => mockOauth.approveAuthorization(...a),
        denyAuthorization: (...a: unknown[]) => mockOauth.denyAuthorization(...a),
      },
    },
    rpc: (...a: unknown[]) => mockRpc(...a),
  },
}));
jest.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 'u1',
      memberships: [
        { organization_id: 'o1', organization: { id: 'o1', name: 'Contoso', deleted_at: null } },
        { organization_id: 'o2', organization: { id: 'o2', name: 'Acme', deleted_at: null } },
        { organization_id: 'o3', organization: { id: 'o3', name: 'Gone Co', deleted_at: '2026-01-01' } },
      ],
    },
  }),
}));
// The public shell pulls in the landing nav and footer; the page body is what is under test.
jest.mock('../../landing/PublicPageShell', () => ({
  PublicPageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

const assign = jest.fn();
const originalLocation = window.location;

beforeEach(() => {
  calls.length = 0;
  assign.mockReset();
  Object.defineProperty(window, 'location', { configurable: true, value: { ...originalLocation, assign } });
  mockOauth.getAuthorizationDetails.mockReset().mockResolvedValue({
    data: { authorization_id: 'a1', client: { id: 'c1', name: 'Claude', uri: 'https://claude.ai', logo_uri: '' }, user: { id: 'u1', email: 'x@y.z' }, scope: 'openid' },
    error: null,
  });
  mockOauth.approveAuthorization.mockReset().mockImplementation(async () => {
    calls.push('approve');
    return { data: { redirect_url: 'https://claude.ai/api/mcp/auth_callback?code=1' }, error: null };
  });
  mockOauth.denyAuthorization.mockReset().mockResolvedValue({ data: { redirect_url: 'https://claude.ai/api/mcp/auth_callback?error=access_denied' }, error: null });
  mockRpc.mockReset().mockImplementation(async () => { calls.push('rpc'); return { data: null, error: null }; });
});

afterEach(() => {
  Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
});

const open = (search = '?authorization_id=a1') => render(
  <MemoryRouter initialEntries={[`/connect/approve${search}`]}><ConnectApprovePage /></MemoryRouter>,
);

describe('ConnectApprovePage', () => {
  it('shows the client, where it returns to, what Claude sees and live organizations ticked', async () => {
    open();
    expect(await screen.findByRole('heading', { name: /Connect Claude to PlatoVue/ })).toBeTruthy();
    expect(screen.getByText('claude.ai')).toBeTruthy();
    expect(screen.getByText('What Claude will see')).toBeTruthy();
    expect(screen.getByText(/never candidate names\./)).toBeTruthy();
    expect(screen.getByText(/pay bands and offer pay if you are allowed to see pay/)).toBeTruthy();
    expect(screen.getByText(/logged for your admins/)).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: 'Contoso' }) as HTMLElement).getAttribute('data-state')).toBe('checked');
    expect((screen.getByRole('checkbox', { name: 'Acme' }) as HTMLElement).getAttribute('data-state')).toBe('checked');
    expect(screen.queryByText('Gone Co')).toBeNull();
    expect(mockOauth.getAuthorizationDetails).toHaveBeenCalledWith('a1');
  });

  it('saves the ticked organizations, then approves, then redirects', async () => {
    open();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Acme' }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://claude.ai/api/mcp/auth_callback?code=1'));
    expect(mockRpc).toHaveBeenCalledWith('mcp_set_client_organizations', { p_client_id: 'c1', p_org_ids: ['o1'] });
    expect(mockOauth.approveAuthorization).toHaveBeenCalledWith('a1');
    expect(calls).toEqual(['rpc', 'approve']);
  });

  it('does not approve when saving the organizations fails', async () => {
    mockRpc.mockImplementation(async () => ({ data: null, error: { message: 'boom' } }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(/nothing was approved/)).toBeTruthy();
    expect(mockOauth.approveAuthorization).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it('blocks Approve with no organization ticked', async () => {
    open();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Contoso' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Acme' }));
    expect((screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Choose at least one organization/)).toBeTruthy();
  });

  it('denies and redirects without saving organizations', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Deny' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://claude.ai/api/mcp/auth_callback?error=access_denied'));
    expect(mockOauth.denyAuthorization).toHaveBeenCalledWith('a1');
    expect(mockRpc).not.toHaveBeenCalled();
    expect(mockOauth.approveAuthorization).not.toHaveBeenCalled();
  });

  it('refuses to follow a non-web redirect', async () => {
    mockOauth.approveAuthorization.mockResolvedValue({ data: { redirect_url: ['java', 'script:alert(1)'].join('') }, error: null });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(/safe address/)).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
  });

  it('says so when the request cannot be loaded or no id is given', async () => {
    mockOauth.getAuthorizationDetails.mockResolvedValue({ data: null, error: { message: 'Authorization not found' } });
    const { unmount } = open();
    expect(await screen.findByText('Authorization not found')).toBeTruthy();
    unmount();
    open('');
    expect(await screen.findByText('No connection request')).toBeTruthy();
  });
});
