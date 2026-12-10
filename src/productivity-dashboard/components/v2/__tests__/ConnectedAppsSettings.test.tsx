import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConnectedAppsSettings } from '../ConnectedAppsSettings';
import { SETTINGS_ARTICLES } from '../../../help/guides/settings';

/** The page's help (the "?" beside its heading opens it): every line of its text. */
const helpText = () => {
  const article = SETTINGS_ARTICLES.find(a => a.id === 'settings-connected-apps');
  return (article?.sections ?? []).flatMap(s => [...(s.paragraphs ?? []), ...(s.bullets ?? [])]).join('\n');
};

let mockCanManage = false;
const mockListGrants = jest.fn();
const mockRevokeGrant = jest.fn();
const mockFrom = jest.fn();

jest.mock('../../../../lib/supabase', () => ({
  supabase: {
    auth: {
      oauth: {
        listGrants: (...a: unknown[]) => mockListGrants(...a),
        revokeGrant: (...a: unknown[]) => mockRevokeGrant(...a),
      },
    },
    from: (...a: unknown[]) => mockFrom(...a),
  },
}));
jest.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ canManageMembers: mockCanManage, currentOrg: { id: 'o1', name: 'Contoso' } }),
}));
// Desktop unless a phone test says otherwise (jsdom has no matchMedia).
let mockPhone = false;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone }));

const grant = { client: { id: 'c1', name: 'Claude', uri: 'https://claude.ai', logo_uri: '' }, scopes: ['openid', 'email'], granted_at: '2026-10-01T12:00:00Z' };

function auditQuery(rows: unknown[]) {
  const q: any = {};
  q.select = jest.fn(() => q);
  q.eq = jest.fn(() => q);
  q.order = jest.fn(() => q);
  q.limit = jest.fn(async () => ({ data: rows, error: null }));
  return q;
}

beforeEach(() => {
  mockCanManage = false;
  mockListGrants.mockReset().mockResolvedValue({ data: [grant], error: null });
  mockRevokeGrant.mockReset().mockResolvedValue({ data: {}, error: null });
  mockFrom.mockReset().mockImplementation(() => auditQuery([
    { id: 'r1', created_at: '2026-10-02T09:00:00Z', user_id: 'abcdef12-0000-0000-0000-000000000000', tool: 'whoami', status: 'ok' },
  ]));
});

describe('ConnectedAppsSettings', () => {
  it('shows the server address and the Claude Code command; the steps are in the help', async () => {
    render(<ConnectedAppsSettings />);
    expect(screen.getByText('https://app.platovue.com/api/mcp')).toBeTruthy();
    expect(screen.getByText('claude mcp add --transport http platovue https://app.platovue.com/api/mcp --callback-port 3118')).toBeTruthy();
    expect(screen.queryByText(/Add custom connector/)).toBeNull();
    expect(helpText()).toMatch(/Choose Add custom connector/);
    expect(helpText()).toMatch(/type \/mcp in Claude Code/);
    await screen.findByText('Claude');
  });

  it('lists grants and disconnects one after a confirmation', async () => {
    render(<ConnectedAppsSettings />);
    expect(await screen.findByText('Claude')).toBeTruthy();
    expect(screen.getByText('openid, email')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect Claude' }));
    expect(mockRevokeGrant).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    mockListGrants.mockResolvedValue({ data: [], error: null });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }));

    await waitFor(() => expect(mockRevokeGrant).toHaveBeenCalledWith({ clientId: 'c1' }));
    expect(await screen.findByText('No apps connected')).toBeTruthy();
  });

  it('says so when nothing is connected', async () => {
    mockListGrants.mockResolvedValue({ data: [], error: null });
    render(<ConnectedAppsSettings />);
    expect(await screen.findByText('No apps connected')).toBeTruthy();
  });

  it('leads with a written line when grants cannot load, keeps the provider words as detail, and retries', async () => {
    // settings-15: 'Auth session missing!' used to be the red bar's headline.
    mockListGrants.mockResolvedValue({ data: null, error: { message: 'upstream exploded' } });
    render(<ConnectedAppsSettings />);
    expect(await screen.findByText('Your connected apps could not be loaded.')).toBeTruthy();
    // The provider's words sit behind Details, and the empty-table copy is not shown under an error.
    expect(screen.queryByText('upstream exploded')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(screen.getByText('upstream exploded')).toBeTruthy();
    expect(screen.queryByText(/No data available/)).toBeNull();
    expect(screen.queryByText('No apps connected')).toBeNull();
    mockListGrants.mockResolvedValue({ data: [], error: null });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText('Your connected apps could not be loaded.')).toBeNull());
    expect(mockListGrants).toHaveBeenCalledTimes(2);
  });

  it('says the sign-in expired when the failure is an auth failure', async () => {
    mockListGrants.mockResolvedValue({ data: null, error: { message: 'Auth session missing!' } });
    render(<ConnectedAppsSettings />);
    expect(await screen.findByText('Your sign-in expired. Sign in again to see your connected apps.')).toBeTruthy();
    expect(screen.queryByText(/No data available/)).toBeNull();
  });

  it('keeps the activity log from a member', async () => {
    render(<ConnectedAppsSettings />);
    await screen.findByText('Claude');
    expect(screen.queryByText('Activity')).toBeNull();
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('shows an admin the last 50 requests for the organization; the logging promise is in the help', async () => {
    mockCanManage = true;
    render(<ConnectedAppsSettings />);
    expect(await screen.findByText('whoami')).toBeTruthy();
    expect(screen.getByText('Activity')).toBeTruthy();
    expect(screen.getByText('The last 50 requests from connected apps in Contoso.')).toBeTruthy();
    expect(screen.getByText('abcdef12...')).toBeTruthy();
    expect(screen.queryByText(/It never stores the question or the answer/)).toBeNull();
    expect(helpText()).toMatch(/It never stores the question or the answer/);
    expect(mockFrom).toHaveBeenCalledWith('mcp_audit');
    const q = mockFrom.mock.results[0].value;
    expect(q.eq).toHaveBeenCalledWith('organization_id', 'o1');
    expect(q.limit).toHaveBeenCalledWith(50);
  });
});

describe('ConnectedAppsSettings on a phone', () => {
  beforeEach(() => { mockPhone = true; });
  afterEach(() => { mockPhone = false; });

  it('leads with the apps already connected, as cards that keep Disconnect, then the setup', async () => {
    mockCanManage = true;
    render(<ConnectedAppsSettings />);
    await screen.findByText('Claude');
    const cards = ['Your connected apps', 'Connect PlatoVue to Claude', 'Activity'];
    const titles = screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent ?? '');
    expect(titles.filter(t => cards.includes(t))).toEqual(cards);
    // Cards, not a sideways-scrolling table.
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect Claude' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getByText('whoami')).toBeTruthy();
  });

  it('folds the Claude Code command away; the server address stays in view', async () => {
    render(<ConnectedAppsSettings />);
    await screen.findByText('Claude');
    expect(screen.getByText('https://app.platovue.com/api/mcp')).toBeTruthy();
    const fold = screen.getByRole('button', { name: 'Using Claude Code?' });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(/claude mcp add/)).toBeNull();
    fireEvent.click(fold);
    expect(screen.getByText(/claude mcp add/)).toBeTruthy();
  });
});
