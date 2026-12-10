// HM Friction KPI tiles: unknown is not zero.
//
// Regression cover. With no hiring manager in scope, "Avg time tax" rendered
// "0%" and "Latency impact" rendered "0d" — a team with no measurable data
// read as a team with a perfect record. The average offer acceptance rate had
// the same shape: averaging an empty cohort produced 0%, which claimed every
// offer had been declined, and it was drawn on the decay chart as a reference
// line. Null now propagates: the tiles render an em dash and the reference
// line is not drawn.

import React from 'react';
import { render, screen } from '@testing-library/react';

import { HMFrictionTabV2 } from '../HMFrictionTabV2';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters } from '../../../types/metrics';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');

const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};

// Person names on this screen go through the masking provider; these tests
// assert on the real names, so masking is a pass-through here.
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));

jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));

// AnimatedEntry / AnimatedCardRow use IntersectionObserver (absent in jsdom).
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('../../../services', () => ({ exportHMFrictionCSV: jest.fn() }));

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');

function renderWithFriction(hmFriction: unknown[]) {
  useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions: [],
        candidates: [],
        events: [],
        users: [],
        config: DEFAULT_CONFIG,
        lastImportAt: NOW,
      },
      filters: FILTERS,
      hmFriction,
    },
  });
  return render(<HMFrictionTabV2 />);
}

// The KPI tile label and its value sit in the same card.
function tileValue(label: string): string {
  const labelNode = screen.getByText(label);
  const card = labelNode.closest('div[class*="glass-panel"], button') as HTMLElement;
  return (card?.textContent || '').replace(label, '').trim();
}

describe('HM Friction KPI tiles with nothing to average', () => {
  beforeEach(() => {
    renderWithFriction([]);
  });

  it('shows an em dash for Avg time tax, not 0%', () => {
    const value = tileValue('Avg time tax');
    expect(value).toContain('—');
    expect(value).not.toContain('0%');
    expect(value).toContain('No hiring managers in scope');
  });

  it('shows an em dash for Median wait, not 0d', () => {
    const value = tileValue('Median wait');
    expect(value).toContain('—');
    expect(value).not.toMatch(/\b0d\b/);
  });

  it('never draws an average offer acceptance line at 0%', () => {
    expect(screen.queryByText(/Avg:\s*0%/)).toBeNull();
  });
});
