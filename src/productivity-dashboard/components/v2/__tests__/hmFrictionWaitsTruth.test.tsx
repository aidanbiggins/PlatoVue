// HM Friction: every wait number is a measured one.
//
// An unmeasured feedback or decision median used to enter as 0, so the cycle
// chart's tooltip and the Median wait table printed "0h" where the heatmap
// printed "—". The tile beside them once added up each manager's two medians,
// then every completed wait (a sum of waits is not a meaningful number); it is
// now the median of the completed waits the drawers list. The cycle chart ranked by a cycle that was unknown for
// every manager, so its phone top 5 fell alphabetically. And a weight read
// from one decision was painted as a firm "Very slow" reading.

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';

import { HMFrictionTabV2 } from '../HMFrictionTabV2';
import { EvidenceProvider } from '../evidence';
import { DEFAULT_CONFIG } from '../../../types/config';
import { calculateTimeComposition } from '../../../services/complexityScoring';
import type { HiringManagerFriction, HMWaitObservation, MetricFilters, StageTimeBreakdown } from '../../../types/metrics';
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

// The cycle chart's rows, as the tab hands them to the bar chart.
const mockCycleRows: { current: Array<Record<string, unknown>> } = { current: [] };
jest.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  BarChart: ({ children, data }: { children: React.ReactNode; data: Array<Record<string, unknown>> }) => {
    mockCycleRows.current = data;
    return <div>{children}</div>;
  },
  ScatterChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Bar: () => null,
  Scatter: () => null,
  XAxis: () => null,
  YAxis: () => null,
  ZAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
  ReferenceLine: () => null,
}));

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

/**
 * A manager built the way complexityScoring builds one: the medians come from
 * the wait rows, and the composition from the service's own function.
 */
function hm(opts: {
  id: string;
  name: string;
  feedbackWaits?: number[];
  decisionWaits?: number[];
  stageTimes?: Partial<StageTimeBreakdown>;
  loopCount?: number;
  hmWeight?: number;
}): HiringManagerFriction {
  const fb = opts.feedbackWaits ?? [];
  const dec = opts.decisionWaits ?? [];
  const feedbackLatencyMedian = median(fb);
  const decisionLatencyMedian = median(dec);
  return {
    hmId: opts.id,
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
    loopCount: opts.loopCount ?? 8,
    stageMoves: { timed: 0, overLimit: 0, underHour: 0 },
    composition: calculateTimeComposition(feedbackLatencyMedian, decisionLatencyMedian, opts.stageTimes),
    evidence: {
      feedbackWaits: fb.map((h, i) => wait('feedback', h, i)),
      decisionWaits: dec.map((h, i) => wait('decision', h, i)),
      openDecisions: [],
      missingFeedback: [],
    },
  };
}

function mount(friction: HiringManagerFriction[], isMobile = false) {
  mockCycleRows.current = [];
  useIsMobile.mockReturnValue(isMobile);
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

/** A tile opens the shared evidence drawer; its hiring-manager table is in there. */
const drawer = (title: string) => screen.getByRole('dialog', { name: title });

describe('HM Friction — an unmeasured wait is unknown, never 0h', () => {
  // One: no scorecard on record, one 40-day decision. Two: one 80-day
  // scorecard wait, no decision on record.
  const one = () => hm({ id: 'hm_one', name: 'Hiring Manager One', decisionWaits: [960] });
  const two = () => hm({ id: 'hm_two', name: 'Hiring Manager Two', feedbackWaits: [1920] });

  it('hands the cycle chart null for the missing step, not a 0-hour segment', () => {
    mount([one(), two()]);
    const byName = new Map(mockCycleRows.current.map(r => [r.name, r]));
    expect(byName.get('Hiring Manager One')?.feedback).toBeNull();
    expect(byName.get('Hiring Manager One')?.decision).toBe(960);
    expect(byName.get('Hiring Manager Two')?.decision).toBeNull();
    expect(byName.get('Hiring Manager Two')?.feedback).toBe(1920);
  });

  it('prints — in the Median wait table and the heatmap, and 0h nowhere', () => {
    mount([one(), two()]);
    fireEvent.click(screen.getByRole('button', { name: /^Median wait:/ }));

    const panel = drawer('Median wait');
    const rowOne = within(panel).getAllByLabelText('Show why Hiring Manager One adds time tax')[0];
    const cells = within(rowOne).getAllByRole('cell').map(c => c.textContent);
    // Median wait, feedback, decision.
    expect(cells).toEqual(['Hiring Manager One', '40d (1)', '—', '40d (1)']);

    expect(screen.queryAllByText(/^0h$/)).toHaveLength(0);
    // Neither manager has both waits, so neither has a total wait.
    const heatmap = screen.getByRole('table', { name: /Median feedback and decision wait/ });
    const heatRows = within(heatmap).getAllByLabelText(/^Show why Hiring Manager (One|Two) adds time tax$/);
    for (const row of heatRows) {
      const heatCells = within(row).getAllByRole('cell');
      expect(heatCells[heatCells.length - 1].textContent).toBe('—');
    }
  });
});

describe('HM Friction — Median wait is the middle of the waits its rows list', () => {
  // A: two scorecard waits, 24h and 48h (median 36h), no decision on record.
  // B: one 72h decision wait, no scorecard on record.
  //   Completed waits: 24, 48, 72 -> median 48h = 2.0d.
  //   The old sum was 144h = 6d; the median of the two managers' medians
  //   would be (36 + 72) / 2 = 54h = 2.3d.
  const friction = () => [
    hm({ id: 'hm_a', name: 'Hiring Manager A', feedbackWaits: [24, 48] }),
    hm({ id: 'hm_b', name: 'Hiring Manager B', decisionWaits: [72] }),
  ];

  it('reads the median of the completed waits and says how many', () => {
    mount(friction());
    const tile = screen.getByRole('button', { name: 'Median wait: 2.0d' }).closest('[data-kpi-card]') as HTMLElement;
    expect(tile.textContent).toContain('3 completed waits');
    expect(tile.textContent).not.toContain('summed');
    expect(screen.queryByRole('button', { name: /^Latency impact/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Median wait: 2.3d' })).toBeNull();
  });

  it('is not moved by a wait still open or a decision with no timed last interview', () => {
    const a = hm({ id: 'hm_a', name: 'Hiring Manager A', feedbackWaits: [24, 48], decisionWaits: [72] });
    a.evidence = {
      ...a.evidence!,
      openDecisions: [{ ...wait('decision', 9999, 50), endedAt: null }],
      missingFeedback: [{ ...wait('feedback', 8888, 51), endedAt: null }],
    };
    mount([a]);
    expect(screen.getByRole('button', { name: 'Median wait: 2.0d' })).toBeTruthy();
  });

  it('opens the waits behind it, with each manager’s own median', () => {
    mount(friction());
    fireEvent.click(screen.getByRole('button', { name: 'Median wait: 2.0d' }));

    const panel = drawer('Median wait');
    expect(within(panel).getByText(/with a median of 2\.0d\./)).toBeTruthy();
    const rowA = within(panel).getAllByLabelText('Show why Hiring Manager A adds time tax')[0];
    expect(within(rowA).getAllByRole('cell').map(c => c.textContent)).toEqual(['Hiring Manager A', '1.5d (2)', '1.5d (2)', '—']);

    // Each row opens that manager's drawer, whose wait rows are the ones counted.
    fireEvent.click(rowA);
    expect(screen.getByText('Waits behind the medians (2)')).toBeTruthy();
  });

  it('pages through every manager the tile counts instead of cutting the table at ten', () => {
    // Twelve managers, one 24h scorecard wait each: the tile is 12 waits, a
    // median of 1.0d. The table used to stop at ten.
    const twelve = Array.from({ length: 12 }, (_, i) =>
      hm({ id: `hm_${i}`, name: `Manager ${String(i + 1).padStart(2, '0')}`, feedbackWaits: [24] })
    );
    mount(twelve);
    fireEvent.click(screen.getByRole('button', { name: 'Median wait: 1.0d' }));

    const panel = drawer('Median wait');
    const table = within(panel).getByRole('table', { name: /median of their completed feedback and decision waits/ });
    const names = (scope: HTMLElement) => within(scope).getAllByLabelText(/^Show why Manager \d+ adds time tax$/)
      .map(row => row.getAttribute('aria-label'));
    const firstPage = names(table);
    expect(firstPage).toHaveLength(10);
    expect(within(panel).getByText(/1–10 of\s+12/)).toBeTruthy();

    fireEvent.click(within(panel).getByRole('button', { name: 'Next page' }));
    const secondPage = names(within(panel).getByRole('table', { name: /median of their completed feedback and decision waits/ }));
    expect(secondPage).toHaveLength(2);
    expect(new Set([...firstPage, ...secondPage]).size).toBe(12);
  });
});

describe('HM Friction — the cycle chart ranks by the bar it draws', () => {
  // Seven managers with no timed stage, so no cycle; each has both waits.
  // Names run A..G while the waits grow from A to G: the old ranking (by an
  // unknown cycle, then by name) put A-E on a phone, the five shortest bars.
  const friction = () => ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((letter, i) =>
    hm({ id: `hm_${letter}`, name: `Manager ${letter}`, feedbackWaits: [10 * (i + 1)], decisionWaits: [10 * (i + 1)] })
  );

  it('keeps the five longest bars on a phone, longest first, and says they are waits only', () => {
    mount(friction(), true);
    const header = screen.getByRole('button', { name: /Hiring cycle breakdown/ });
    expect(header.textContent).toContain('top 5 HMs, waits only');
    fireEvent.click(header);

    expect(mockCycleRows.current.map(r => r.name)).toEqual(['Manager G', 'Manager F', 'Manager E', 'Manager D', 'Manager C']);
    expect(mockCycleRows.current.every(r => r.waitsOnly === true)).toBe(true);
    expect(screen.getByText(/^Every bar is waits only/)).toBeTruthy();
  });

  it('matches the heatmap’s top rows on a laptop', () => {
    mount(friction(), false);
    const heatmap = screen.getByRole('table', { name: /Median feedback and decision wait/ });
    const heatOrder = within(heatmap).getAllByLabelText(/^Show why Manager [A-G] adds time tax$/)
      .map(row => row.getAttribute('aria-label')!.replace('Show why ', '').replace(' adds time tax', ''));
    expect(mockCycleRows.current.map(r => r.name)).toEqual(heatOrder);
  });

  it('ranks heatmap rows with no total by their measured wait, after every total', () => {
    mount([
      hm({ id: 'hm_x', name: 'Manager X', feedbackWaits: [10] }),
      hm({ id: 'hm_y', name: 'Manager Y', decisionWaits: [80] }),
      hm({ id: 'hm_z', name: 'Manager Z', feedbackWaits: [5], decisionWaits: [5] }),
    ]);
    const heatmap = screen.getByRole('table', { name: /Median feedback and decision wait/ });
    const heatOrder = within(heatmap).getAllByLabelText(/^Show why Manager [XYZ] adds time tax$/)
      .map(row => row.getAttribute('aria-label')!.replace('Show why ', '').replace(' adds time tax', ''));
    expect(heatOrder).toEqual(['Manager Z', 'Manager Y', 'Manager X']);
  });

  it('does not call a bar with a timed stage waits only', () => {
    mount([
      hm({ id: 'hm_t', name: 'Manager Timed', feedbackWaits: [24], decisionWaits: [48], stageTimes: { sourcingHours: 100 } }),
      hm({ id: 'hm_w', name: 'Manager Waits', feedbackWaits: [24], decisionWaits: [48] }),
    ]);
    const byName = new Map(mockCycleRows.current.map(r => [r.name, r]));
    expect(byName.get('Manager Timed')?.waitsOnly).toBe(false);
    expect(byName.get('Manager Waits')?.waitsOnly).toBe(true);
    expect(screen.getByText(/^1 of 2 bars are waits only/)).toBeTruthy();
  });
});

describe('HM Friction — a weight from too few decisions is marked, not painted', () => {
  it('greys a 1.30x weight read from one decision and says how many', () => {
    mount([
      // Eight interviewed, one resolved decision of 80 days.
      hm({ id: 'hm_slow', name: 'Hiring Manager Slow', feedbackWaits: [960], decisionWaits: [1920], hmWeight: 1.3 }),
      // The same weight from six decisions stays a reading.
      hm({ id: 'hm_firm', name: 'Hiring Manager Firm', feedbackWaits: [960], decisionWaits: [100, 100, 100, 100, 100, 100], hmWeight: 1.3 }),
    ]);

    const allHMs = screen.getByRole('table', { name: /Every hiring manager in scope/ });
    const slowRow = within(allHMs).getByLabelText('Show why Hiring Manager Slow adds time tax');
    // From md up the All hiring managers table puts the detail on a second line
    // under the weight; a phone card keeps ' · 1 decision' on the weight's line.
    expect(slowRow.textContent).toContain('1.30x · 1 decision');
    const detail = slowRow.querySelector<HTMLElement>('span.md\\:block.md\\:text-xs');
    expect(detail?.textContent).toBe(' · 1 decision');
    expect(detail?.querySelector('.md\\:hidden')?.textContent).toBe(' · ');
    const slowWeight = within(slowRow).getByText('1.30x');
    expect(slowWeight.className).toContain('text-muted-foreground');
    expect(within(slowRow).getByText(/Based on 1 decision; fewer than 5 is not enough to call a pattern/)).toBeTruthy();

    const firmRow = within(allHMs).getByLabelText('Show why Hiring Manager Firm adds time tax');
    expect(firmRow.textContent).not.toMatch(/· \d+ decision/);

    // The heatmap greys the same one-wait median and shows its count.
    const heatmap = screen.getByRole('table', { name: /Median feedback and decision wait/ });
    const heatSlow = within(heatmap).getByLabelText('Show why Hiring Manager Slow adds time tax');
    const decisionCell = within(heatSlow).getByText('80d');
    expect(decisionCell.className).toContain('bg-muted/30');
    expect(decisionCell.className).not.toContain('bg-destructive');
    expect(decisionCell.textContent).toBe('80d (1)');
  });
});
