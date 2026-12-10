/**
 * Quality on a phone opens on its answer: Late-stage fallout comes first and
 * the two waits that explain it follow. Every tile still opens its rows.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { QualityTabV2 } from '../QualityTabV2';
import { EvidenceProvider } from '../evidence';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters } from '../../../types/metrics';
import type { Requisition } from '../../../types/entities';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));
jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = jest.requireMock('../../../hooks/useDashboardContext') as { useDashboard: jest.Mock };

const START = new Date('2026-06-01T00:00:00Z');
const END = new Date('2026-09-01T00:00:00Z');

it('leads with Late-stage fallout, then the waits, inside the same column', () => {
  const requisitions = [{ req_id: 'r1', recruiter_id: 'recA', req_title: 'Process Engineer', function: 'Engineering', hiring_manager_id: 'hm1', opened_at: START, closed_at: null, status: 'Open' } as unknown as Requisition];
  useDashboard.mockReturnValue({
    state: {
      dataStore: { requisitions, candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: END },
      filters: { dateRange: { startDate: START, endDate: END }, useWeighted: false, normalizeByLoad: false } as MetricFilters,
    },
  });
  render(<MemoryRouter><EvidenceProvider><QualityTabV2 /></EvidenceProvider></MemoryRouter>);
  const fallout = screen.getByText('Late-stage fallout');
  const firstTouch = screen.getByText('Application to first touch');
  expect(fallout.compareDocumentPosition(firstTouch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Rejected at onsite/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Application to first touch/ })).toBeTruthy();
});
