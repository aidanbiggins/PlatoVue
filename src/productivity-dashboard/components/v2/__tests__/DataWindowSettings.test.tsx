/**
 * DataWindowSettings shows the admin what each window keeps, counted from
 * their rows; recommends by the service's rules; saves only for admins.
 */
import React from 'react';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DataWindowSettings } from '../DataWindowSettings';

const mockRpc = jest.fn();
jest.mock('../../../../lib/supabase', () => ({
  supabase: { rpc: (...a: any[]) => mockRpc(...a) },
}));

const mockUpdateConfig = jest.fn();
let mockCurrentWindow: number | null = null;
let mockIsMobile = false;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockIsMobile }));
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: { dataStore: { config: { dataWindowDays: mockCurrentWindow } } },
    updateConfig: (...a: any[]) => mockUpdateConfig(...a),
  }),
}));

const PROFILE = [
  { window_days: 180, events: 87515, candidates: 59324, oldest_event: null, oldest_application: null },
  { window_days: 400, events: 160000, candidates: 90000, oldest_event: null, oldest_application: null },
  { window_days: 548, events: 264394, candidates: 135626, oldest_event: null, oldest_application: null },
  { window_days: 730, events: 303290, candidates: 148868, oldest_event: null, oldest_application: null },
  { window_days: null, events: 500000, candidates: 200000, oldest_event: '2021-04-09', oldest_application: '2021-04-23' },
];

beforeEach(() => {
  mockRpc.mockReset().mockResolvedValue({ data: PROFILE, error: null });
  mockUpdateConfig.mockReset().mockResolvedValue({ saved: true });
  mockCurrentWindow = null;
  mockIsMobile = false;
});

describe('DataWindowSettings', () => {
  it('retains the save confirmation when the accepted setting updates in context', async () => {
    const { rerender } = render(<DataWindowSettings orgId="org1" canEdit />);
    await screen.findByLabelText('13 months');
    fireEvent.click(screen.getByLabelText('13 months'));
    fireEvent.click(screen.getByRole('button', { name: /Apply data window/ }));
    await screen.findByText('Saved.');
    mockCurrentWindow = 400;
    rerender(<DataWindowSettings orgId="org1" canEdit />);
    expect(screen.getByText('Saved.')).toBeTruthy();
    mockCurrentWindow = 180;
    rerender(<DataWindowSettings orgId="org1" canEdit />);
    expect(screen.queryByText('Saved.')).toBeNull();
  });

  it.each([
    ['missing window', PROFILE.slice(1)],
    ['duplicate window', [...PROFILE, PROFILE[0]]],
    ['missing count', PROFILE.map(row => ({ ...row, candidates: null }))],
    ['negative count', PROFILE.map(row => ({ ...row, events: -1 }))],
    ['invalid date', PROFILE.map(row => ({ ...row, oldest_event: 'not-a-date' }))],
  ])('does not recommend a misleading zero-memory option for a %s', async (label, data) => {
    mockRpc.mockResolvedValue({ data, error: null });
    render(<DataWindowSettings orgId="org1" canEdit />);
    await screen.findByRole('button', { name: 'Retry estimates' });
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByText('Recommended')).toBeNull();
  });

  it('makes stalled profiling retryable after the request deadline', async () => {
    jest.useFakeTimers();
    try {
      mockRpc.mockReturnValue(new Promise(() => {}));
      render(<DataWindowSettings orgId="org1" canEdit />);
      await act(async () => { jest.advanceTimersByTime(30000); });
      expect(screen.getByRole('button', { name: 'Retry estimates' })).toBeTruthy();
      expect(screen.queryByRole('status')).toBeNull();
    } finally { jest.useRealTimers(); }
  });

  it('uses readable mobile choices without a wide comparison table', async () => {
    mockIsMobile = true;
    render(<DataWindowSettings orgId="org1" canEdit />);
    await screen.findByRole('radiogroup', { name: 'Compare data windows' });
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(5);
    fireEvent.click(screen.getByLabelText('13 months'));
    fireEvent.click(screen.getByRole('button', { name: /Apply data window/ }));
    await waitFor(() => expect(mockUpdateConfig).toHaveBeenCalledWith(expect.objectContaining({ dataWindowDays: 400 })));
  });

  it('profiles the org once and shows what each window keeps, with a recommendation', async () => {
    render(<DataWindowSettings orgId="org1" canEdit />);
    expect(await screen.findByText(/500,000 events and 200,000 candidates/)).toBeTruthy();
    expect(mockRpc).toHaveBeenCalledWith('data_window_profile', { p_org: 'org1' });
    expect(screen.getByText('160,000')).toBeTruthy();
    const thirteen = screen.getByLabelText('13 months').closest('label')!;
    expect(thirteen.textContent).toContain('Recommended');
    expect(screen.getByText(/13 months covers the listed core operational lookbacks/)).toBeTruthy();
    // Everything is the current setting and over the phone limit.
    const everything = screen.getByLabelText('Everything').closest('label')!;
    expect(everything.textContent).toContain('Current');
    expect(everything.textContent).toContain('High memory risk');
  });

  it('says when the counts were taken', async () => {
    render(<DataWindowSettings orgId="org1" canEdit />);
    expect(await screen.findByText(/counted just now/)).toBeTruthy();
  });

  it('shows the nightly count date when the profile is stored', async () => {
    mockRpc.mockResolvedValue({ data: PROFILE.map(r => ({ ...r, computed_at: '2026-09-11T03:50:00+00:00' })), error: null });
    render(<DataWindowSettings orgId="org1" canEdit />);
    expect(await screen.findByText(/counted nightly \(last /)).toBeTruthy();
  });

  it('lets an admin choose a window and saves it into the org config', async () => {
    render(<DataWindowSettings orgId="org1" canEdit />);
    await screen.findByText(/500,000 events/);
    fireEvent.click(screen.getByLabelText('13 months'));
    expect(screen.getByText(/retains candidates active from/)).toBeTruthy();
    expect(screen.getByText(/All-time totals/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /apply data window/i }));
    await waitFor(() => expect(mockUpdateConfig).toHaveBeenCalledWith(expect.objectContaining({ dataWindowDays: 400 })));
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });

  it('is read-only for members', async () => {
    render(<DataWindowSettings orgId="org1" canEdit={false} />);
    await screen.findByText(/500,000 events/);
    expect((screen.getByLabelText('13 months') as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('button', { name: /apply data window/i })).toBeNull();
    expect(screen.getByText(/Only an organization admin can change this/)).toBeTruthy();
  });

  it('leads with the window in force, even when the estimates cannot load', async () => {
    mockCurrentWindow = 400;
    mockRpc.mockResolvedValue({ data: null, error: { message: 'permission denied' } });
    render(<DataWindowSettings orgId="org1" canEdit />);
    expect(screen.getByText(/^Current window: 13 months \(candidates active since [A-Z][a-z]{2} \d{1,2}, \d{4}, plus every open req\)$/)).toBeTruthy();
    await screen.findByRole('button', { name: 'Retry estimates' });
    expect(screen.getByText(/^Current window: 13 months/)).toBeTruthy();
    // What a window trades is in the page's help, not under the current window.
    expect(screen.queryByText(/Choose how much history PlatoVue loads/)).toBeNull();
  });

  it('says everything is loaded when no window is set', () => {
    mockCurrentWindow = null;
    render(<DataWindowSettings orgId="org1" canEdit />);
    expect(screen.getByText('Current window: Everything (all available history)')).toBeTruthy();
  });

  it('has no panel of its own and saves through the save bar', async () => {
    const { container } = render(<DataWindowSettings orgId="org1" canEdit />);
    await screen.findByText(/500,000 events/);
    expect(container.querySelector('.glass-panel')).toBeNull();
    expect(screen.queryByRole('region', { name: /Unsaved changes/ })).toBeNull();
    fireEvent.click(screen.getByLabelText('13 months'));
    expect(screen.getByRole('region', { name: 'Unsaved changes to the data window' })).toBeTruthy();
  });

  it('says so when the profile cannot be read', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'permission denied' } });
    render(<DataWindowSettings orgId="org1" canEdit />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: /retry/i })).toBeTruthy();
  });

  it('does not claim a refused save succeeded and retains the choice for retry', async () => {
    mockUpdateConfig.mockResolvedValueOnce({ saved: false, error: 'Your previous settings are still in effect.' });
    render(<DataWindowSettings orgId="org1" canEdit />);
    await screen.findByText(/500,000 events/);
    fireEvent.click(screen.getByLabelText('13 months'));
    fireEvent.click(screen.getByRole('button', { name: /apply data window/i }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('Saved.')).toBeNull();
    expect((screen.getByLabelText('13 months') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /apply data window/i }));
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });

  it('handles a rejected profile request and retries without reloading the page', async () => {
    mockRpc.mockRejectedValueOnce(new Error('network unavailable'));
    render(<DataWindowSettings orgId="org1" canEdit />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(await screen.findByText(/500,000 events/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('handles a thrown save without losing the selected window', async () => {
    mockUpdateConfig.mockRejectedValueOnce(new Error('network unavailable'));
    render(<DataWindowSettings orgId="org1" canEdit />);
    await screen.findByText(/500,000 events/);
    fireEvent.click(screen.getByLabelText('13 months'));
    fireEvent.click(screen.getByRole('button', { name: /apply data window/i }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('Saved.')).toBeNull();
  });

  it('does not show the previous organization profile while the next one loads', async () => {
    const { rerender } = render(<DataWindowSettings orgId="org1" canEdit />);
    await screen.findByText(/500,000 events/);
    let finish: (value: unknown) => void = () => {};
    mockRpc.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    rerender(<DataWindowSettings orgId="org2" canEdit />);
    expect(screen.queryByText(/500,000 events/)).toBeNull();
    expect(screen.queryByRole('button', { name: /apply data window/i })).toBeNull();
    await act(async () => { finish({ data: PROFILE.map(row => ({ ...row, events: 10, candidates: 5 })), error: null }); });
    expect(await screen.findByText(/10 events and 5 candidates/)).toBeTruthy();
  });
});
