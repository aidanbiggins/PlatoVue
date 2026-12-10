/**
 * FilterBar and the admin data window.
 *
 * The master date range never starts before the window (the provider moves
 * it there). The bar says so: the start date picker cannot go earlier, one
 * muted line names where the data starts, and "All" starts at the window.
 * With no window (CSV, demo, Everything) none of this shows.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

import { FilterBar } from '../FilterBar';
import type { DataDateRange, MetricFilters } from '../../../types/metrics';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { DashboardContext } from '../../../hooks/dashboardContextObject';

const WINDOW_START = new Date(2025, 7, 25);

const filters: MetricFilters = {
  dateRange: { startDate: new Date(2026, 0, 1), endDate: new Date(2026, 2, 1, 23, 59, 59, 999) },
  useWeighted: false,
  normalizeByLoad: false,
};

function renderBar(windowStart: Date | null, onChange = jest.fn(), dataDateRange?: DataDateRange) {
  const bar = (
    <DataMaskingProvider>
      <FilterBar filters={filters} requisitions={[]} users={[]} onChange={onChange} dataDateRange={dataDateRange} />
    </DataMaskingProvider>
  );
  render(
    windowStart === null
      ? bar
      : <DashboardContext.Provider value={{ dataWindowStart: windowStart } as any}>{bar}</DashboardContext.Provider>
  );
  // The bar starts collapsed
  fireEvent.click(screen.getByRole('button', { name: /filters/i }));
  return onChange;
}

describe('FilterBar with an admin data window', () => {
  it('shows where the data starts and stops the start date picker there', () => {
    renderBar(WINDOW_START);
    expect(screen.getByText('Data starts Aug 25, 2025 (admin data window)')).toBeTruthy();
    expect(screen.getByLabelText('Start date').getAttribute('min')).toBe('2025-08-25');
    // The end date is not bounded by the window.
    expect(screen.getByLabelText('End date').getAttribute('min')).toBeNull();
  });

  it('starts "All" at the window', () => {
    const onChange = renderBar(WINDOW_START);
    fireEvent.click(screen.getByRole('button', { name: /^All/ }));
    const range = onChange.mock.calls[onChange.mock.calls.length - 1][0].dateRange;
    expect(range.startDate.getTime()).toBe(WINDOW_START.getTime());
  });

  it('names a data span that starts no earlier than the window, and its adjust click stays inside it', () => {
    // A hire on a role still open is years older than the window; no hire or offer in the selected range.
    // The loaded hires end in Dec 2025, before the selected Jan–Mar 2026.
    const span: DataDateRange = { earliestHire: new Date(2023, 2, 1), latestHire: new Date(2025, 11, 1), earliestOffer: null, latestOffer: null, allTimeHires: 3, allTimeOffers: 0 };
    const onChange = renderBar(WINDOW_START, jest.fn(), { ...span });
    const banner = screen.getByText(/No hires or offers in selected period/);
    expect(banner.textContent).toContain('Data spans Aug 2025');
    fireEvent.click(banner);
    const start = onChange.mock.calls[onChange.mock.calls.length - 1][0].dateRange.startDate as Date;
    expect(start.getTime()).toBeGreaterThanOrEqual(WINDOW_START.getTime());
  });

  it('offers no adjust banner when all the loaded data lies before the window', () => {
    renderBar(WINDOW_START, jest.fn(), { earliestHire: new Date(2023, 2, 1), latestHire: new Date(2025, 0, 1), earliestOffer: null, latestOffer: null, allTimeHires: 1, allTimeOffers: 0 });
    expect(screen.queryByText(/No hires or offers in selected period/)).toBeNull();
  });

  it('shows no line and no minimum without a window', () => {
    const onChange = renderBar(null);
    expect(screen.queryByText(/admin data window/)).toBeNull();
    expect(screen.getByLabelText('Start date').getAttribute('min')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^All/ }));
    // Nothing known about the data: "All" reaches five years back, as before.
    const range = onChange.mock.calls[onChange.mock.calls.length - 1][0].dateRange;
    expect(range.startDate.getTime()).toBeLessThan(WINDOW_START.getTime());
  });
});
