/**
 * The "Last week" preset: the previous full week, Monday to Sunday, sitting
 * between This week and 30d, and named again when the range is read back.
 */
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

import { FilterBar } from '../FilterBar';
import type { MetricFilters } from '../../../types/metrics';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';

beforeAll(() => {
  (global as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

// Wednesday Oct 7, 2026, mid-afternoon.
const NOW = new Date(2026, 9, 7, 15, 0, 0);

function renderBar(dateRange: MetricFilters['dateRange'], onChange = jest.fn()) {
  render(
    <DataMaskingProvider>
      <FilterBar
        filters={{ dateRange, useWeighted: false, normalizeByLoad: false }}
        requisitions={[]}
        users={[]}
        onChange={onChange}
      />
    </DataMaskingProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: /filters/i }));
  return onChange;
}

describe('FilterBar Last week preset', () => {
  beforeEach(() => { jest.useFakeTimers('modern'); jest.setSystemTime(NOW); });
  afterEach(() => { jest.useRealTimers(); });

  it('sits between This week and 30d', () => {
    renderBar({ startDate: new Date(2026, 6, 9), endDate: NOW });
    const labels = screen.getAllByRole('button')
      .map(button => button.textContent?.trim())
      .filter(text => text === 'This week' || text === 'Last week' || text === '30d');
    expect(labels).toEqual(['This week', 'Last week', '30d']);
  });

  it('sets the previous Monday to Sunday as whole days', () => {
    const onChange = renderBar({ startDate: new Date(2026, 6, 9), endDate: NOW });
    fireEvent.click(screen.getByRole('button', { name: 'Last week' }));
    const { startDate, endDate } = onChange.mock.calls[onChange.mock.calls.length - 1][0].dateRange;
    expect(startDate).toEqual(new Date(2026, 8, 28, 0, 0, 0, 0));
    expect(endDate).toEqual(new Date(2026, 9, 4, 23, 59, 59, 999));
  });

  it('names the range Last week when it is read back', () => {
    renderBar({ startDate: new Date(2026, 8, 28), endDate: new Date(2026, 9, 4, 23, 59, 59, 999) });
    expect(screen.getByRole('button', { name: 'Last week' }).getAttribute('aria-pressed')).toBe('true');
  });
});
