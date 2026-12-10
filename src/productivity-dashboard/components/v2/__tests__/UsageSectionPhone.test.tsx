/**
 * Usage analytics on a phone: Member activity's Person, Activity and sort sit
 * in one View sheet, opened from View at the right end of the card's title
 * row (the card's control row). One full-width line under it says how the
 * list is set; Clear is in the sheet, so nothing on the page appears or goes
 * when the list is narrowed.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { UsageSection } from '../UsageSection';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true }));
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

beforeEach(() => {
  mockUsers.mockResolvedValue([
    { userId: 'u1', email: 'member-one@example.com', firstSeen: '2026-09-09T21:33:00Z', lastSeen: '2026-09-09T21:50:00Z', sessions: 1, screenViews: 7, events: 9, topScreen: 'activity' },
  ]);
  mockDays.mockResolvedValue([]);
  mockRecent.mockResolvedValue([
    { at: '2026-09-09T21:50:00Z', userId: 'u1', email: 'member-one@example.com', eventType: 'tab_view', detail: { tab: 'diagnose', subTab: 'activity' } },
    { at: '2026-09-09T21:33:00Z', userId: 'u1', email: 'member-one@example.com', eventType: 'session_started', detail: {} },
  ]);
});

const activityCard = () => screen.getByRole('heading', { name: 'Member activity' }).closest('section') as HTMLElement;

describe('Member activity on a phone', () => {
  test('one line and a View button on the title row replace the Person, Activity, Clear and Sort rows', async () => {
    render(<UsageSection />);
    await screen.findByText('Signed in');
    const card = activityCard();
    expect(within(card).queryByRole('combobox', { name: 'Person' })).toBeNull();
    expect(within(card).queryByText('Sort by')).toBeNull();
    const line = within(card).getByText('Anyone · all activity · newest first');
    expect(within(card).queryByRole('button', { name: /^Clear/ })).toBeNull();
    const view = within(card).getByRole('button', { name: 'View options: Anyone · all activity · newest first' });
    // View shares the title's row; the line is under the header, not beside View.
    const titleRow = within(card).getByRole('heading', { name: 'Member activity' }).parentElement as HTMLElement;
    expect(titleRow.contains(view)).toBe(true);
    expect(titleRow.contains(line)).toBe(false);
    expect(view.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('the line lowercases only the first word of each label', async () => {
    render(<UsageSection />);
    await screen.findByText('Signed in');
    fireEvent.click(within(activityCard()).getByRole('button', { name: /^View options/ }));
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Activity' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Asked PlatoVue' }));
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Activity, Z to A' }));
    await waitFor(() => expect(within(activityCard()).getByText('Anyone · asked PlatoVue · activity, Z to A')).toBeTruthy());
  });

  test('the sheet narrows the list and sorts it, and clears it; the line says so', async () => {
    render(<UsageSection />);
    await screen.findByText('Signed in');
    fireEvent.click(within(activityCard()).getByRole('button', { name: /^View options/ }));
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Activity' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Sign-ins' }));
    await waitFor(() => expect(mockRecent).toHaveBeenLastCalledWith('org-1', 50, { userId: null, eventTypes: ['session_started'] }));
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Oldest first' }));
    await waitFor(() => expect(within(activityCard()).getByText('Anyone · sign-ins · oldest first')).toBeTruthy());
    mockRecent.mockResolvedValue([]);
    // Clear is in the sheet, only while the list is narrowed.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(mockRecent).toHaveBeenLastCalledWith('org-1', 50, { userId: null }));
    expect(within(activityCard()).getByText('Anyone · all activity · oldest first')).toBeTruthy();
  });
});
