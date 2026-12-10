import React from 'react';
import { render, screen } from '@testing-library/react';
import { SyncStatusStrip } from '../SyncStatusStrip';
import type { AtsSyncStatus } from '../../../hooks/useAtsSyncStatus';
import type { Freshness } from '../../../types';

const sync: AtsSyncStatus = { connected: true, inProgress: false, active: null, lastCompletedAt: new Date(), newDataSince: () => false, resources: [], lastError: null };
const freshness = { state: 'current', checkedAt: new Date() } as unknown as Freshness;

it.each(['current', 'updated'])('never lets %s freshness hide a sync error', state => {
  render(<SyncStatusStrip sync={{ ...sync, lastError: 'events failed' }} loadedAt={new Date()} freshness={{ ...freshness, state } as Freshness} />);
  expect(screen.getByText('Greenhouse sync incomplete')).toBeTruthy();
  expect(screen.queryByText(/Up to date|^Updated/)).toBeNull();
});

it('shows a retry after reconciliation fails even when a delta says current', () => {
  render(<SyncStatusStrip sync={{ ...sync, reconciliation: 'error' }} loadedAt={new Date()} freshness={freshness} onRefresh={() => {}} />);
  expect(screen.getByText('Refresh incomplete · showing saved data')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Retry refresh' })).toBeTruthy();
});

it('does not call saved data fully verified while reconciliation runs', () => {
  render(<SyncStatusStrip sync={{ ...sync, reconciliation: 'checking' }} loadedAt={new Date()} freshness={freshness} />);
  expect(screen.getByText(/Verifying complete data/)).toBeTruthy();
  expect(screen.queryByText(/Up to date/)).toBeNull();
});
