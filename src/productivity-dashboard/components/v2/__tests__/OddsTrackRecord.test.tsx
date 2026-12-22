import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { OddsTrackRecord } from '../OddsTrackRecord';
import { oddsToneRecords, readStoredOddsTrackRecord } from '../../../services/oddsTrackRecordService';
import type { EvidenceLookup } from '../../../services/evidenceRows';
import type { OddsTone, PastOdds, StoredOddsTrackRecord } from '../../../types/oddsTrackRecord';

let mockOrg: { id: string } | null = { id: 'org-1' };
let mockLoad: () => Promise<StoredOddsTrackRecord | null> = async () => null;
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: mockOrg }) }));
jest.mock('../../../services/oddsTrackRecordService', () => ({ ...jest.requireActual('../../../services/oddsTrackRecordService'), loadOddsTrackRecord: () => mockLoad() }));
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: () => undefined, closeEvidence: () => undefined }) }));

const past = (tone: OddsTone, odds: number, filled: number, n: number, stage: string | null = null): PastOdds[] =>
  Array.from({ length: n }, (_, i) => ({ req_id: `${tone}-${i}`, stage, day: '2026-03-02', odds, tone, filled: i < filled }));
const record = (over: Partial<StoredOddsTrackRecord> = {}): StoredOddsTrackRecord => ({
  version: 1, as_of: '2026-12-21', days: ['2026-01-19', '2026-12-14'], skipped_days: 0, minimum: 30,
  role: { past: [...past('success', 0.9, 5, 10), ...past('warning', 0.6, 3, 10), ...past('danger', 0.2, 1, 20)], unresolved: 4 },
  stage: { past: past('success', 0.9, 1, 7, 'ONSITE'), unresolved: 0 }, ...over,
});
const lookup = { reqById: new Map([['success-0', { req_id: 'success-0', req_title: 'Platform Engineer' }]]) } as unknown as EvidenceLookup;

beforeEach(() => { mockOrg = { id: 'org-1' }; mockLoad = async () => record(); });

it('shows, for each colour, what was said beside what filled, and marks the colour on screen now', async () => {
  render(<OddsTrackRecord box="role" tone="success" lookup={lookup} />);
  const green = (await screen.findByText('Enough if rates hold')).closest('li')!;
  expect(within(green).getByText('90%')).not.toBeNull();
  expect(within(green).getByText('50%')).not.toBeNull();
  expect(within(green).getByText('now')).not.toBeNull();
  expect(within(screen.getByText('Pipeline at risk').closest('li')!).queryByText('now')).toBeNull();
  expect(screen.getByText(/40 past roles since .*2026.* 4 more have no outcome yet\./)).not.toBeNull();
});

it('opens the past roles behind a count; one outside the reader\'s data is not named', async () => {
  render(<OddsTrackRecord box="role" tone="success" lookup={lookup} />);
  fireEvent.click(await screen.findByRole('button', { name: /5 of 10 filled from those people/ }));
  expect(screen.getByText('Platform Engineer')).not.toBeNull();
  expect(screen.getAllByText('A role outside your view')).toHaveLength(9);
  expect(screen.getAllByText('Filled', { selector: '.text-success' })).toHaveLength(5);
  expect(screen.getAllByText('Not filled')).toHaveLength(5);
});

it('says "Not checked yet" below the minimum and with no record, and says so when it cannot be read', async () => {
  const { unmount } = render(<OddsTrackRecord box="stage" tone="success" lookup={lookup} />);
  expect(await screen.findByText('Not checked yet: 7 of the 30 past stages needed.')).not.toBeNull();
  unmount();
  mockLoad = async () => null;
  const none = render(<OddsTrackRecord box="role" lookup={lookup} />);
  expect(await screen.findByText('Not checked yet.')).not.toBeNull();
  none.unmount();
  mockLoad = () => Promise.reject(new Error('x'));
  render(<OddsTrackRecord box="role" lookup={lookup} />);
  expect(await screen.findByText('Past estimates could not be read just now.')).not.toBeNull();
});

it('draws nothing without a signed-in organization', () => {
  mockOrg = null;
  const { container } = render(<OddsTrackRecord box="role" lookup={lookup} />);
  expect(container.innerHTML).toBe('');
});

it('reads only the shape it knows, and the colour counts add up to the total', () => {
  expect(readStoredOddsTrackRecord({ ...record(), version: 2 })).toBeNull();
  expect(readStoredOddsTrackRecord(undefined)).toBeNull();
  const box = record().role;
  expect(oddsToneRecords(box).reduce((n, tone) => n + tone.past.length, 0)).toBe(box.past.length);
  expect(oddsToneRecords({ past: [], unresolved: 0 })[0]).toMatchObject({ said: null, happened: null });
});
