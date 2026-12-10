// "Avg time tax" is the average over every hiring manager in scope whose time
// tax was measured. It used to average the cycle chart's bars, which stop at
// the top 12 managers (5 on a phone), so it left out everyone past the cap
// and read one number on a laptop and another on a phone.

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';

import { HMFrictionTabV2 } from '../HMFrictionTabV2';
import { EvidenceProvider } from '../evidence';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { HiringManagerFriction, MetricFilters } from '../../../types/metrics';
import type { Requisition } from '../../../types/entities';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');

jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../services', () => ({ exportHMFrictionCSV: jest.fn() }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useMask: jest.fn() }));
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');
const { useMask } = require('../../../contexts/DataMaskingContext');
const { useIsMobile } = require('../../../hooks/useIsMobile');

function makeReq(hmId: string, reqId: string): Requisition {
  return {
    req_id: reqId,
    req_number: reqId,
    req_title: 'Process Engineer',
    function: 'Engineering',
    job_family: 'Software',
    level: 'L4',
    location_type: 'Onsite',
    location_region: 'Americas',
    location_city: null,
    opened_at: new Date(NOW.getTime() - 30 * DAY),
    closed_at: null,
    status: 'Open',
    hiring_manager_id: hmId,
    recruiter_id: 'rec_1',
    business_unit: 'ALPHA',
  } as Requisition;
}

/**
 * A manager with a measured cycle of `cycleHours` and the given time tax.
 * A longer cycle ranks higher on the chart, so the first rows are its bars.
 */
function hm(i: number, timeTaxPercent: number | null, cycleHours: number): HiringManagerFriction {
  const measured = timeTaxPercent !== null;
  return {
    hmId: `hm_${i}`,
    hmName: `Hiring Manager ${String(i).padStart(2, '0')}`,
    reqsInRange: 1,
    feedbackLatencyMedian: 24,
    decisionLatencyMedian: 24,
    decisionSampleSize: 3,
    feedbackSampleSize: 3,
    openDecisions: { count: 0, medianWaitDays: null, maxWaitDays: null },
    missingFeedback: { count: 0, ofInterviews: 3, medianDaysOverdue: null },
    offerAcceptanceRate: null,
    hmWeight: 1,
    hmWeightDefaultReason: null,
    loopCount: 3,
    composition: {
      activeTimeHours: measured ? cycleHours - 48 : null,
      feedbackLatencyHours: 24,
      decisionLatencyHours: 24,
      totalLatencyHours: 48,
      timeTaxPercent,
      stageBreakdown: {
        sourcingHours: measured ? cycleHours - 48 : null,
        screeningHours: null,
        hmReviewHours: null,
        interviewHours: null,
        feedbackHours: 24,
        decisionHours: 24,
      },
    },
    evidence: { feedbackWaits: [], decisionWaits: [], openDecisions: [], missingFeedback: [] },
  };
}

// Thirteen measured managers, longest cycle first: five at 10%, seven at
// 20%, and the thirteenth, past the desktop cap of 12, at 90%. One more has
// no stage dates and no time tax at all.
//   All 13 measured: (5×10 + 7×20 + 90) / 13 = 21.5 → 22%
//   The old desktop bars (top 12): 190 / 12 → 16%; the old phone bars (top 5): 10%
const FRICTION: HiringManagerFriction[] = [
  ...Array.from({ length: 13 }, (_, i) => hm(i, i < 5 ? 10 : i < 12 ? 20 : 90, 2000 - i * 100)),
  hm(13, null, 0),
];

function mount(isMobile: boolean) {
  useIsMobile.mockReturnValue(isMobile);
  useMask.mockReturnValue({ mask: (v: string) => v, isMasked: false });
  useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions: FRICTION.map((f, i) => makeReq(f.hmId, `R${i + 1}`)),
        candidates: [],
        events: [],
        users: [],
        config: DEFAULT_CONFIG,
        lastImportAt: NOW,
      },
      filters: {
        dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
        useWeighted: false,
        normalizeByLoad: false,
      } as MetricFilters,
      hmFriction: FRICTION,
    },
  });
  return render(<EvidenceProvider><HMFrictionTabV2 /></EvidenceProvider>);
}

describe('HM Friction — Avg time tax reads every measured hiring manager', () => {
  it('averages all 13 measured managers on a laptop, not the 12 the chart draws', () => {
    mount(false);
    expect(screen.getByRole('button', { name: 'Avg time tax: 22%' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Avg time tax: 16%' })).toBeNull();
  });

  it('reads the same on a phone, where the chart draws only 5', () => {
    mount(true);
    expect(screen.getByRole('button', { name: 'Avg time tax: 22%' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Avg time tax: 10%' })).toBeNull();
  });

  it('opens on the same managers it averages, and names the one it leaves out', () => {
    mount(false);
    fireEvent.click(screen.getByRole('button', { name: 'Avg time tax: 22%' }));

    // The tile opens the shared evidence drawer over the managers it averages.
    const panel = screen.getByRole('dialog', { name: 'Avg time tax' });
    const counts = Array.from(panel.querySelectorAll('[data-time-tax-bucket] [data-bucket-count]')).map(el => Number(el.textContent));
    expect(counts.reduce((sum, n) => sum + n, 0)).toBe(13);
    expect(within(panel).getByText(/^1 hiring manager not shown and not in the average/)).toBeTruthy();
  });

  it('shows — when no hiring manager in scope has a measured time tax', () => {
    const unmeasured = [hm(0, null, 0), hm(1, null, 0)];
    useIsMobile.mockReturnValue(false);
    useMask.mockReturnValue({ mask: (v: string) => v, isMasked: false });
    useDashboard.mockReturnValue({
      state: {
        dataStore: {
          requisitions: unmeasured.map((f, i) => makeReq(f.hmId, `R${i + 1}`)),
          candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: NOW,
        },
        filters: {
          dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
          useWeighted: false,
          normalizeByLoad: false,
        } as MetricFilters,
        hmFriction: unmeasured,
      },
    });
    render(<EvidenceProvider><HMFrictionTabV2 /></EvidenceProvider>);
    expect(screen.getByRole('button', { name: 'Avg time tax: —' })).toBeTruthy();
  });
});
