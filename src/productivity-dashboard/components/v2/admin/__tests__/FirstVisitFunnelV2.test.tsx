/**
 * The Organizations page's First visit view: one row per new organization,
 * sortable, counts that open exactly their events in the shared evidence
 * drawer (fixed codes only), and a row that opens all of its events.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { EvidenceProvider } from '../../evidence/EvidenceProvider';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { FirstVisitFunnelV2 } from '../FirstVisitFunnelV2';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

const mockFetch = jest.fn();
jest.mock('../../../../services/adminOrganizationsService', () => ({
  fetchFirstVisitFunnel: (...a: any[]) => mockFetch(...a),
}));

const ev = (id: string, type: string, at: string, codes: Record<string, string | number | boolean> = {}) => ({ id, type, at: new Date(at), codes });
const row = (over: Record<string, unknown>) => ({
  organization_id: 'x', name: 'X', created_at: '2026-12-01T18:00:00Z', deleted_at: null, timezone: 'UTC',
  has_greenhouse: false, creator_email_confirmed: true, first_run_shown: 0, sample_data_loaded: 0, sample_data_failed: 0,
  sample_data_failed_classes: [], gh_connect_succeeded: 0, gh_first_sync_ready: 0, gh_first_sync_minutes: null,
  csv_import_succeeded: 0, first_value_shown: 0, first_value_opened: 0, return_days: 0, events: [],
  ...over,
});

const ROWS = [
  row({
    organization_id: 'alder', name: 'Alder Hiring', created_at: '2026-12-01T18:00:00Z', timezone: 'America/Los_Angeles',
    first_run_shown: 1, sample_data_loaded: 1, sample_data_failed: 2, sample_data_failed_classes: ['other', 'persist'], return_days: 1,
    events: [
      ev('e1', 'first_run_shown', '2026-12-01T18:05:00Z', { role: 'admin' }),
      ev('e2', 'sample_data_failed', '2026-12-01T18:06:00Z', { demo: 'basic', error_class: 'persist' }),
      ev('e3', 'sample_data_failed', '2026-12-01T18:07:00Z', { demo: 'basic', error_class: 'other' }),
      ev('e4', 'sample_data_loaded', '2026-12-01T18:08:00Z', { demo: 'basic' }),
      ev('e5', 'session_started', '2026-12-02T08:30:00Z', { viewport: 'mobile', local_day: '2026-12-02' }),
    ],
  }),
  row({
    organization_id: 'birch', name: 'Birch Talent', created_at: '2026-12-10T12:00:00Z', has_greenhouse: true, first_run_shown: null,
    creator_email_confirmed: null, gh_connect_succeeded: 2, gh_first_sync_ready: 1, gh_first_sync_minutes: 37, return_days: 3,
    events: [
      ev('g1', 'gh_connect_succeeded', '2026-12-10T12:10:00Z', { credential: 'v3_oauth' }),
      ev('g2', 'gh_first_sync_ready', '2026-12-10T12:47:00Z'),
      ev('g3', 'gh_connect_succeeded', '2026-12-11T09:00:00Z', { credential: 'harvest_key' }),
    ],
  }),
];

function show() {
  return render(
    <MemoryRouter>
      <DataMaskingProvider>
        <EvidenceProvider><FirstVisitFunnelV2 /></EvidenceProvider>
      </DataMaskingProvider>
    </MemoryRouter>,
  );
}

const bodyNames = () => screen.getAllByRole('row').slice(1).map(r => (r.textContent || '').match(/Alder Hiring|Birch Talent/)?.[0]);

beforeEach(() => {
  mockFetch.mockReset();
  mockFetch.mockResolvedValue(ROWS);
  localStorage.setItem('dataMaskingEnabled', 'false');
});

it('lists new organizations newest first, with counts and a reason where a count does not apply', async () => {
  show();
  await screen.findByText('Alder Hiring');
  expect(mockFetch).toHaveBeenCalledTimes(1);
  expect(bodyNames()).toEqual(['Birch Talent', 'Alder Hiring']);
  const birch = screen.getByText('Birch Talent').closest('tr')!;
  // Greenhouse: first run is not counted; no creator recorded.
  expect(within(birch).getByText('Not counted with Greenhouse connected')).toBeTruthy();
  expect(within(birch).getByText('No creator recorded')).toBeTruthy();
  expect(within(birch).getByRole('button', { name: 'Birch Talent: first sync ready 37 minutes after connecting' }).textContent).toBe('37 min');
  const alder = screen.getByText('Alder Hiring').closest('tr')!;
  expect(within(alder).getByText('other, persist')).toBeTruthy();
  expect(within(alder).getByRole('button', { name: 'Alder Hiring: Example data failed, 2' })).toBeTruthy();
});

it('sorts by any column, and back', async () => {
  show();
  await screen.findByText('Alder Hiring');
  fireEvent.click(screen.getByRole('columnheader', { name: 'Came back, sortable' }));
  expect(bodyNames()).toEqual(['Birch Talent', 'Alder Hiring']);
  fireEvent.click(screen.getByRole('columnheader', { name: 'Came back, sorted descending' }));
  expect(bodyNames()).toEqual(['Alder Hiring', 'Birch Talent']);
  fireEvent.click(screen.getByRole('columnheader', { name: 'Organization, sortable' }));
  const names = bodyNames();
  expect([...names].sort()).toEqual(['Alder Hiring', 'Birch Talent']);
  fireEvent.click(screen.getByRole('columnheader', { name: /^Organization, sorted/ }));
  expect(bodyNames()).toEqual([...names].reverse());
});

it('a count opens exactly its events in the shared drawer, codes only', async () => {
  show();
  await screen.findByText('Alder Hiring');
  fireEvent.click(screen.getByRole('button', { name: 'Alder Hiring: Example data failed, 2' }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getByText('Alder Hiring · Example data failed')).toBeTruthy();
  expect(within(drawer).getByText('Example data failed (2)')).toBeTruthy();
  expect(within(drawer).getByText('demo: basic · error_class: persist')).toBeTruthy();
  expect(within(drawer).getByText('demo: basic · error_class: other')).toBeTruthy();
  // Not the other events.
  expect(within(drawer).queryByText('role: admin')).toBeNull();
});

it('sync ready opens only the first connect and first sync ready its minutes are measured between', async () => {
  show();
  await screen.findByText('Birch Talent');
  fireEvent.click(screen.getByRole('button', { name: 'Birch Talent: first sync ready 37 minutes after connecting' }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getByText('Greenhouse connected (1)')).toBeTruthy();
  expect(within(drawer).getByText('First sync ready (1)')).toBeTruthy();
  expect(within(drawer).getByText('credential: v3_oauth')).toBeTruthy();
  expect(within(drawer).queryByText('credential: harvest_key')).toBeNull();
});

it('came back opens the return sessions and says the timezone', async () => {
  show();
  await screen.findByText('Alder Hiring');
  fireEvent.click(screen.getByRole('button', { name: 'Alder Hiring: came back on 1 later day' }));
  const drawer = await screen.findByRole('dialog');
  // Created 18:00 UTC on Dec 1 is still Dec 1 in Los Angeles, whatever the viewer's zone.
  expect(within(drawer).getByText(/within 7 days of Dec 1, 2026, in America\/Los_Angeles\.$/)).toBeTruthy();
  // One row per day counted: the drawer's count is the cell's.
  expect(within(drawer).getByText('Came back (1)')).toBeTruthy();
  expect(within(drawer).getByText('viewport: mobile · local_day: 2026-12-02')).toBeTruthy();
});

it('a row opens all of its organization\'s counted events', async () => {
  show();
  await screen.findByText('Alder Hiring');
  fireEvent.click(screen.getByRole('row', { name: 'Alder Hiring: open its first-visit events' }));
  const drawer = await screen.findByRole('dialog');
  expect(within(drawer).getByText('Alder Hiring · First visit')).toBeTruthy();
  for (const label of ['First run (1)', 'Example data loaded (1)', 'Example data failed (2)', 'Came back (1)']) {
    expect(within(drawer).getByText(label)).toBeTruthy();
  }
});

it('says so when there are no new organizations, or the load fails', async () => {
  mockFetch.mockResolvedValueOnce([]);
  const { unmount } = show();
  expect(await screen.findByText('No new organizations')).toBeTruthy();
  unmount();
  mockFetch.mockRejectedValueOnce(new Error('boom'));
  show();
  expect((await screen.findByRole('alert')).textContent).toMatch(/couldn.t load first visits/i);
});
