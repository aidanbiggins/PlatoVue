import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UsageSection, activityFilter, describeActivity, relativeTime, screenLabel } from '../UsageSection';

jest.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ currentOrg: { id: 'org-1', name: 'Contoso Ltd' } }),
}));

const mockUsers = jest.fn();
const mockDays = jest.fn();
const mockRecent = jest.fn();
jest.mock('../../../services/pilotMetricsService', () => ({
  fetchUsageByUser: (...a: any[]) => mockUsers(...a),
  fetchUsageByDay: (...a: any[]) => mockDays(...a),
  fetchRecentActivity: (...a: any[]) => mockRecent(...a),
}));

const NOW = new Date('2026-09-09T22:00:00Z');

beforeEach(() => {
  mockUsers.mockReset(); mockDays.mockReset(); mockRecent.mockReset();
});

describe('UsageSection', () => {
  it('lists who used the app, when, and their most used screen', async () => {
    mockUsers.mockResolvedValue([
      { userId: 'u1', email: 'juno@example.com', firstSeen: '2026-09-09T21:33:00Z', lastSeen: '2026-09-09T21:50:00Z', sessions: 1, screenViews: 7, events: 9, topScreen: 'activity' },
      { userId: 'u2', email: 'owner@example.com', firstSeen: '2026-09-01T09:00:00Z', lastSeen: '2026-09-09T20:00:00Z', sessions: 12, screenViews: 140, events: 160, topScreen: 'command-center' },
    ]);
    mockDays.mockResolvedValue([{ day: new Date().toISOString().slice(0, 10), activeUsers: 2, sessions: 3, screenViews: 20 }]);
    mockRecent.mockResolvedValue([
      { at: '2026-09-09T21:50:00Z', email: 'juno@example.com', eventType: 'tab_view', detail: { tab: 'diagnose', subTab: 'activity' } },
      { at: '2026-09-09T21:33:00Z', email: 'juno@example.com', eventType: 'session_started', detail: { viewport: 'desktop' } },
    ]);

    render(<UsageSection />);

    expect((await screen.findAllByText('juno@example.com')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('owner@example.com').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Activity').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Command Center').length).toBeGreaterThan(0);
    expect(screen.getByText('Viewed Activity')).toBeTruthy();
    expect(screen.getByText('Signed in')).toBeTruthy();
    expect(screen.getByText(/Active today:/)).toBeTruthy();
    expect(mockUsers).toHaveBeenCalledWith('org-1', 30);
    expect(mockRecent).toHaveBeenCalledWith('org-1', 50, { userId: null });
  });

  it('filters the member log by person and kind in the database', async () => {
    mockUsers.mockResolvedValue([
      { userId: 'u1', email: 'juno@example.com', firstSeen: '2026-09-09T21:33:00Z', lastSeen: '2026-09-09T21:50:00Z', sessions: 1, screenViews: 7, events: 9, topScreen: 'activity' },
    ]);
    mockDays.mockResolvedValue([]);
    mockRecent.mockResolvedValue([
      { at: '2026-09-09T21:33:00Z', userId: 'u1', email: 'juno@example.com', eventType: 'session_started', detail: {} },
    ]);
    render(<UsageSection />);
    await screen.findByText('Signed in');

    fireEvent.click(screen.getByRole('combobox', { name: 'Person' }));
    fireEvent.click(screen.getByRole('option', { name: 'juno@example.com' }));
    await waitFor(() => expect(mockRecent).toHaveBeenLastCalledWith('org-1', 50, { userId: 'u1' }));

    fireEvent.click(screen.getByRole('combobox', { name: 'Activity' }));
    fireEvent.click(screen.getByRole('option', { name: 'Sign-ins' }));
    await waitFor(() => expect(mockRecent).toHaveBeenLastCalledWith('org-1', 50, { userId: 'u1', eventTypes: ['session_started'] }));

    mockRecent.mockResolvedValue([]);
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(mockRecent).toHaveBeenLastCalledWith('org-1', 50, { userId: null }));
    expect(await screen.findByText('Nothing recorded yet')).toBeTruthy();
  });

  it('says so when nothing has been recorded', async () => {
    mockUsers.mockResolvedValue([]); mockDays.mockResolvedValue([]); mockRecent.mockResolvedValue([]);
    render(<UsageSection />);
    expect(await screen.findByText('No usage recorded yet')).toBeTruthy();
    expect(screen.getByText('Nothing recorded yet')).toBeTruthy();
  });

  it('reports a failed lookup instead of an empty claim', async () => {
    mockUsers.mockResolvedValue(null); mockDays.mockResolvedValue(null); mockRecent.mockResolvedValue(null);
    render(<UsageSection />);
    await waitFor(() => expect(screen.getByText(/could not be loaded/)).toBeTruthy());
  });
});

describe('usage helpers', () => {
  it('formats relative times', () => {
    expect(relativeTime('2026-09-09T21:59:40Z', NOW)).toBe('just now');
    expect(relativeTime('2026-09-09T21:48:00Z', NOW)).toBe('12 min ago');
    expect(relativeTime('2026-09-09T19:00:00Z', NOW)).toBe('3 h ago');
    expect(relativeTime('2026-09-07T22:00:00Z', NOW)).toBe('2 d ago');
    expect(relativeTime('not a date', NOW)).toBe('—');
  });

  it('describes events in plain words', () => {
    expect(describeActivity({ at: '', email: null, eventType: 'session_started', detail: { viewport: 'mobile' } })).toBe('Signed in on a phone');
    expect(describeActivity({ at: '', email: null, eventType: 'tab_view', detail: { tab: 'plan', subTab: 'on-track' } })).toBe('Viewed On-track plan');
    expect(describeActivity({ at: '', email: null, eventType: 'drill_down', detail: { type: 'kpi_ttf' } })).toBe('Drilled into kpi ttf');
    expect(describeActivity({ at: '', email: null, eventType: 'something_new', detail: {} })).toBe('something new');
    expect(describeActivity({ at: '', email: null, eventType: 'email_link_opened', detail: { wk: '2026-12-14', path_kind: 'role' } })).toBe('Opened a role from the weekly email');
    expect(describeActivity({ at: '', email: null, eventType: 'email_link_opened', detail: { wk: '2026-12-14', path_kind: 'command_center' } })).toBe('Opened Command Center from the weekly email');
    expect(describeActivity({ at: '', email: null, eventType: 'email_link_opened', detail: { wk: null, path_kind: 'other' } })).toBe('Opened a link in the weekly email');
    expect(screenLabel('unknown-id')).toBe('unknown-id');
  });

  it('turns "Everything else" into the types the named kinds leave out', () => {
    expect(activityFilter('other', '')).toEqual({
      userId: null,
      excludeTypes: ['session_started', 'tab_view', 'ai_query', 'drill_down', 'tab_error'],
    });
  });
});
