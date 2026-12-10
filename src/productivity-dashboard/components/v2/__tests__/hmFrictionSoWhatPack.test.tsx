// HM Friction: the So-what fact pack says what the page says.
//
// `top_slow_hms` sorted by the total wait alone, with unknown totals last and
// no tie-break. A total needs both waits, so every manager missing one fell
// to list order: a manager with no measured wait at all was named among the
// five slowest while managers with 80-day waits were left out, and the AI
// Quick take is told to "name the slowest HMs". It now ranks the way the
// latency heatmap does and never lists a manager with no measured wait.
//
// The Fast HMs tile counted weights read from one decision without saying so,
// while its own drill-down greys them as too few to call a pattern.

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';

import { HMFrictionTabV2 } from '../HMFrictionTabV2';
import { EvidenceProvider } from '../evidence';
import { DEFAULT_CONFIG } from '../../../types/config';
import { calculateTimeComposition } from '../../../services/complexityScoring';
import type { HiringManagerFriction, HMWaitObservation, MetricFilters } from '../../../types/metrics';
import type { Requisition } from '../../../types/entities';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');

// The fact pack the tab registers, captured instead of sent.
const mockPack: { current: { data: Record<string, unknown> } | null } = { current: null };
jest.mock('../../../hooks/useSoWhat', () => ({
  useSoWhatRegister: (pack: { data: Record<string, unknown> } | null) => { mockPack.current = pack; },
}));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../services', () => ({ exportHMFrictionCSV: jest.fn() }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useMask: jest.fn() }));
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));
jest.mock('recharts', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  const Nothing = () => null;
  return {
    ResponsiveContainer: Pass, BarChart: Pass, ScatterChart: Pass,
    Bar: Nothing, Scatter: Nothing, XAxis: Nothing, YAxis: Nothing, ZAxis: Nothing,
    CartesianGrid: Nothing, Tooltip: Nothing, ReferenceLine: Nothing,
  };
});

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

function wait(kind: 'feedback' | 'decision', hours: number, i: number): HMWaitObservation {
  const startedAt = new Date(NOW.getTime() - 60 * DAY + i * DAY);
  return { candidateId: `cand_${kind}_${i}`, reqId: 'R1', kind, startedAt, endedAt: new Date(startedAt.getTime() + hours * 3_600_000), hours, stage: null };
}

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** A manager built the way complexityScoring builds one: medians from the wait rows. */
function hm(opts: { name: string; feedbackWaits?: number[]; decisionWaits?: number[]; hmWeight?: number }): HiringManagerFriction {
  const fb = opts.feedbackWaits ?? [];
  const dec = opts.decisionWaits ?? [];
  const feedbackLatencyMedian = median(fb);
  const decisionLatencyMedian = median(dec);
  return {
    hmId: `hm_${opts.name.replace(/\W+/g, '_')}`,
    hmName: opts.name,
    reqsInRange: 1,
    feedbackLatencyMedian,
    decisionLatencyMedian,
    decisionSampleSize: dec.length,
    feedbackSampleSize: fb.length,
    openDecisions: { count: 0, medianWaitDays: null, maxWaitDays: null },
    missingFeedback: { count: 0, ofInterviews: fb.length, medianDaysOverdue: null },
    offerAcceptanceRate: null,
    hmWeight: opts.hmWeight ?? 1,
    hmWeightDefaultReason: null,
    loopCount: 8,
    stageMoves: { timed: 0, overLimit: 0, underHour: 0 },
    composition: calculateTimeComposition(feedbackLatencyMedian, decisionLatencyMedian),
    evidence: {
      feedbackWaits: fb.map((h, i) => wait('feedback', h, i)),
      decisionWaits: dec.map((h, i) => wait('decision', h, i)),
      openDecisions: [],
      missingFeedback: [],
    },
  };
}

function mount(friction: HiringManagerFriction[]) {
  mockPack.current = null;
  useIsMobile.mockReturnValue(false);
  useMask.mockReturnValue({ mask: (v: string) => v, isMasked: false });
  useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions: friction.map((f, i) => makeReq(f.hmId, `R${i + 1}`)),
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
      hmFriction: friction,
    },
  });
  return render(<EvidenceProvider><HMFrictionTabV2 /></EvidenceProvider>);
}

type SlowRow = { feedback_latency_hrs: number | null; decision_latency_hrs: number | null };
const slowRows = () => (mockPack.current!.data.top_slow_hms as SlowRow[]);
const waitsOf = (f: HiringManagerFriction) => [f.feedbackLatencyMedian, f.decisionLatencyMedian];

describe('HM Friction fact pack — top_slow_hms ranks as the page does', () => {
  // Listed first, the manager with no measured wait used to take a top-five
  // slot; the 80-day one-sided waits fell out.
  const noWait = hm({ name: 'Aaron No Wait' });
  const bothBig = hm({ name: 'Both Big', feedbackWaits: [960], decisionWaits: [1920] });
  const bothSmall = hm({ name: 'Both Small', feedbackWaits: [5], decisionWaits: [5] });
  const feedback80 = hm({ name: 'Feedback 80d', feedbackWaits: [1920] });
  const feedback80b = hm({ name: 'Feedback 80d B', feedbackWaits: [1920] });
  const decision40 = hm({ name: 'Decision 40d', decisionWaits: [960] });
  const feedback1 = hm({ name: 'Feedback 1d', feedbackWaits: [24] });

  it('never names a manager with no measured wait while a measured one is left out', () => {
    mount([noWait, feedback1, bothSmall, decision40, feedback80, bothBig, feedback80b]);

    const rows = slowRows();
    expect(rows).toHaveLength(5);
    expect(rows.some(r => r.feedback_latency_hrs === null && r.decision_latency_hrs === null)).toBe(false);
    // Totals first, then the longer measured wait, then by name.
    expect(rows.map(r => [r.feedback_latency_hrs, r.decision_latency_hrs])).toEqual(
      [bothBig, bothSmall, feedback80, feedback80b, decision40].map(waitsOf)
    );
  });

  it('lists the latency heatmap’s first five rows, in its order', () => {
    const friction = [noWait, feedback1, bothSmall, decision40, feedback80, bothBig, feedback80b];
    mount(friction);

    const heatmap = screen.getByRole('table', { name: /Median feedback and decision wait/ });
    const byName = new Map(friction.map(f => [f.hmName, f]));
    const heatOrder = within(heatmap).getAllByLabelText(/^Show why .+ adds time tax$/)
      .map(row => byName.get(row.getAttribute('aria-label')!.replace('Show why ', '').replace(' adds time tax', ''))!);
    expect(heatOrder.map(f => f.hmName)).not.toContain('Aaron No Wait');
    expect(slowRows().map(r => [r.feedback_latency_hrs, r.decision_latency_hrs])).toEqual(heatOrder.slice(0, 5).map(waitsOf));
  });

  it('lists fewer than five rather than fill a slot with an unmeasured manager', () => {
    mount([noWait, hm({ name: 'Also No Wait' }), feedback80, bothSmall]);
    expect(slowRows().map(r => [r.feedback_latency_hrs, r.decision_latency_hrs])).toEqual([bothSmall, feedback80].map(waitsOf));
  });
});

describe('HM Friction — Fast HMs says how many rest on too few decisions', () => {
  const firm = () => hm({ name: 'Fast Firm', feedbackWaits: [24], decisionWaits: [10, 10, 10, 10, 10, 10], hmWeight: 0.85 });
  const thin = () => hm({ name: 'Fast Thin', feedbackWaits: [24], decisionWaits: [10], hmWeight: 0.82 });
  const average = () => hm({ name: 'Average', feedbackWaits: [24], decisionWaits: [20, 20, 20, 20, 20], hmWeight: 1 });

  it('keeps the count and adds the low-sample share to the tile and the pack', () => {
    mount([firm(), thin(), average()]);

    const tile = screen.getByRole('button', { name: 'Fast HMs: 2' }).closest('[data-kpi-card]') as HTMLElement;
    // Who counts as fast is in the tile's "?"; the line is only the low-sample count.
    expect(tile.textContent).toContain('1 of them from fewer than 5 decisions');
    expect(tile.textContent).not.toContain('Decide more than 10% faster');

    const data = mockPack.current!.data as { kpis: Record<string, unknown>; top_fast_hms: Array<Record<string, unknown>> };
    expect(data.kpis.fast_hm_count).toBe(2);
    expect(data.kpis.fast_hm_low_sample_count).toBe(1);
    expect(data.top_fast_hms).toEqual([
      { hm_label: 'Fast HM 1', weight: 0.82, decisions: 1 },
      { hm_label: 'Fast HM 2', weight: 0.85, decisions: 6 },
    ]);
  });

  it('adds nothing when every fast weight rests on enough decisions', () => {
    mount([firm(), average()]);

    const tile = screen.getByRole('button', { name: 'Fast HMs: 1' }).closest('[data-kpi-card]') as HTMLElement;
    expect(tile.textContent).not.toContain('Decide more than 10% faster');
    expect(tile.textContent).not.toContain('fewer than');
    expect((mockPack.current!.data.kpis as Record<string, unknown>).fast_hm_low_sample_count).toBe(0);
  });
});

describe('HM Friction — the Median wait table says what it takes the median of', () => {
  it('ranks by the median of completed waits, never by days candidates spent', () => {
    mount([hm({ name: 'Manager A', feedbackWaits: [24, 48], decisionWaits: [72] })]);
    fireEvent.click(screen.getByRole('button', { name: /^Median wait:/ }));

    expect(screen.getByRole('table', { name: 'Hiring managers ranked by the median of their completed feedback and decision waits' })).toBeTruthy();
    expect(screen.queryByRole('table', { name: /candidates spent/ })).toBeNull();
  });
});
