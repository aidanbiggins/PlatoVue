import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { WeeklyEmailSetting } from '../WeeklyEmailSetting';

const ORG = 'org-1';
const ME = 'user-1';
let mockRole: string | null = 'member';
let mockRead: { data: unknown; error: { code?: string; message: string } | null; status: number } = { data: null, error: null, status: 200 };
let mockUpsertError: { message: string } | null = null;
const mockUpsert = jest.fn();
const mockEq = jest.fn();
const mockFrom = jest.fn();
const mockFetch = jest.fn();

jest.mock('../../../../lib/supabase', () => ({
  supabase: {
    from: (...a: unknown[]) => mockFrom(...a),
    auth: { getSession: async () => ({ data: { session: { access_token: 'jwt' } } }) },
  },
}));
jest.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ currentOrg: { id: ORG, name: 'Acme' }, supabaseUser: { id: ME }, userRole: mockRole }),
}));

beforeEach(() => {
  mockRole = 'member';
  mockRead = { data: null, error: null, status: 200 };
  mockUpsertError = null;
  mockUpsert.mockReset();
  mockEq.mockReset();
  mockFrom.mockReset();
  mockFetch.mockReset();
  mockFrom.mockImplementation(() => {
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = (...a: unknown[]) => { mockEq(...a); return q; };
    q.maybeSingle = async () => mockRead;
    q.upsert = async (...a: unknown[]) => { mockUpsert(...a); return { error: mockUpsertError }; };
    return q;
  });
  process.env.REACT_APP_SUPABASE_URL = 'https://proj.supabase.co';
  (global as unknown as { fetch: unknown }).fetch = mockFetch;
});

const theSwitch = () => screen.findByRole('switch', { name: 'Email me every Monday' });

describe('WeeklyEmailSetting', () => {
  it('is on when no choice is saved, reading only my own row in this organization', async () => {
    render(<WeeklyEmailSetting />);
    expect((await theSwitch()).getAttribute('aria-checked')).toBe('true');
    expect(mockFrom).toHaveBeenCalledWith('weekly_digest_prefs');
    expect(mockEq).toHaveBeenCalledWith('user_id', ME);
    expect(mockEq).toHaveBeenCalledWith('organization_id', ORG);
  });

  it('shows a saved off as off', async () => {
    mockRead = { data: { enabled: false }, error: null, status: 200 };
    render(<WeeklyEmailSetting />);
    expect((await theSwitch()).getAttribute('aria-checked')).toBe('false');
  });

  it('turning it off writes my own row, and a refusal puts the switch back', async () => {
    render(<WeeklyEmailSetting />);
    fireEvent.click(await theSwitch());
    await screen.findByText('Saved. No Monday email.');
    expect(mockUpsert).toHaveBeenCalledTimes(1);
    const [row, options] = mockUpsert.mock.calls[0];
    expect(row).toMatchObject({ user_id: ME, organization_id: ORG, enabled: false });
    expect(options).toEqual({ onConflict: 'user_id,organization_id' });
    expect((await theSwitch()).getAttribute('aria-checked')).toBe('false');

    mockUpsertError = { message: 'permission denied' };
    fireEvent.click(await theSwitch());
    await screen.findByText('Your email setting could not be saved. The previous one is still in effect.');
    expect((await theSwitch()).getAttribute('aria-checked')).toBe('false');
  });

  it.each([
    ['PGRST205', 404],
    ['42P01', 400],
  ])('hides the switch quietly while the table is missing (%s)', async (code, status) => {
    mockRead = { data: null, error: { code, message: 'missing' }, status };
    render(<WeeklyEmailSetting />);
    expect(await screen.findByText('The Monday email is not available yet.')).toBeTruthy();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: /Send me this week/ })).toBeNull();
  });

  it('offers "Send me this week\'s" only to platform super admins', async () => {
    render(<WeeklyEmailSetting />);
    await theSwitch();
    expect(screen.queryByRole('button', { name: /Send me this week/ })).toBeNull();
  });

  it('a super admin\'s test send asks for their own preview in this organization', async () => {
    mockRole = 'super_admin';
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ ok: true, sent_to: 'self', sample: true }) });
    render(<WeeklyEmailSetting />);
    fireEvent.click(await screen.findByRole('button', { name: /Send me this week/ }));
    await screen.findByText('Sent to your address: a sample, as you have no email this week.');
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('https://proj.supabase.co/functions/v1/weekly-digest');
    expect(JSON.parse(init.body)).toEqual({ test_to_self: true, organization_id: ORG });
    expect(init.headers.Authorization).toBe('Bearer jwt');
  });
});
