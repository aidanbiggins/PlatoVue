// Velocity Insights: loading is not the same as empty.
//
// The two decay charts in the analysis section printed "No offer data" / "No
// requisition data" whenever their series were empty — including the whole
// window in which the metrics Worker was still running on a large tenant.
// Both are claims about the data, so they now pulse while DiagnoseTabV2's
// readiness rule (hooks/useMetricsReadiness) reports `computing`.

import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

import { VelocityInsightsTabV2, bucketLabel } from '../VelocityInsightsTabV2';
import { EvidenceProvider } from '../../evidence';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import type { VelocityMetrics } from '../../../../types/velocityTypes';
import type { MetricFilters } from '../../../../types';

jest.mock('../VelocityCopilotPanelV2', () => ({
  VelocityCopilotPanelV2: ({ onViewEvidence }: { onViewEvidence: (insight: unknown) => void }) => (
    <>
      <button onClick={() => onViewEvidence({ type: 'info', title: 'Evidence test', description: 'Retained evidence' })}>View test evidence</button>
      <button onClick={() => onViewEvidence({ type: 'info', title: 'Fast hires move quicker', description: 'Cohort evidence', evidence: 'cohort' })}>View cohort evidence</button>
    </>
  ),
}));

jest.mock('../../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
jest.mock('../../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
// The Pipeline health card's evidence hook reads the dashboard store (and its
// module pulls in the worker loaders); an empty store is enough here.
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], candidates: [], users: [] } } }),
}));
jest.mock('../../../../services', () => ({
  calculatePipelineHealth: jest.fn(() => null),
  generateHistoricalBenchmarks: jest.fn(() => null),
}));

const EMPTY_METRICS: VelocityMetrics = {
  candidateDecay: {
    dataPoints: [],
    medianDaysToDecision: null,
    overallAcceptanceRate: null,
    totalOffers: 0,
    totalAccepted: 0,
    totalDeclined: 0,
    totalPending: 0,
    totalClosed: 0,
    decaySampleSize: 0,
    decayRatePerDay: null,
    decayStartDay: null,
    offerCandidateIds: [],
    acceptedCandidateIds: [],
    declinedCandidateIds: [],
    pendingCandidateIds: [],
    closedCandidateIds: [],
  },
  reqDecay: {
    dataPoints: [],
    medianDaysToFill: null,
    overallFillRate: 0,
    totalReqs: 0,
    totalFilled: 0,
    decayRatePerDay: null,
    decayStartDay: null,
  },
  cohortComparison: null,
  cohortSampleHires: 0,
  insights: [],
};

// The analysis is open on arrival: no accordion to expand first.
function renderAnalysis(computing: boolean) {
  return render(<VelocityInsightsTabV2 metrics={EMPTY_METRICS} computing={computing} />);
}

describe('Workload vs. Hiring Speed follows the master filters', () => {
  // Twelve hires in range, all on an Engineering role: enough to compare
  // workloads, until a Function filter leaves none of them in scope.
  const range = { startDate: new Date(2026, 5, 1), endDate: new Date(2026, 8, 1) };
  const reqs = [{ req_id: 'R1', recruiter_id: 'rec-1', function: 'Engineering', opened_at: new Date(2026, 0, 1), status: 'Open' }] as any[];
  const hires = Array.from({ length: 12 }, (_, i) => ({
    candidate_id: `H${i}`, req_id: 'R1', disposition: 'Hired', applied_at: new Date(2026, 4, 1), hired_at: new Date(2026, 6, 1 + i),
  })) as any[];

  it('says the hires in scope are too few rather than dropping the section', () => {
    render(<VelocityInsightsTabV2 metrics={EMPTY_METRICS} requisitions={reqs} candidates={hires} events={[]}
      filters={{ dateRange: range, functions: ['Sales'], useWeighted: false, normalizeByLoad: false } as MetricFilters} />);
    expect(screen.getByText('Workload vs hiring speed')).toBeTruthy();
    expect(screen.getByText(/Fewer than 10 hires in .* have a measurable application-to-hire time/)).toBeTruthy();
  });
});

describe('Velocity decay charts readiness gating', () => {
  it('keeps evidence content present until its drawer finishes closing', async () => {
    render(<VelocityInsightsTabV2 metrics={EMPTY_METRICS} requisitions={[]} candidates={[]} events={[]} filters={{} as MetricFilters} />);
    fireEvent.click(screen.getByRole('button', { name: 'View test evidence' }));
    const dialog = await screen.findByRole('dialog', { name: 'Evidence test' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close', exact: true }));
    expect(dialog.isConnected).toBe(true);
    expect(within(dialog).getByText('Retained evidence')).toBeTruthy();
    await waitFor(() => expect(dialog.isConnected).toBe(false));
  });

  it('pulses instead of claiming there is no offer or requisition data while computing', () => {
    const { container } = renderAnalysis(true);
    expect(container.querySelector('.animate-pulse')).toBeTruthy();
    expect(screen.queryByText('No offer data')).toBeNull();
    expect(screen.queryByText('No requisition data')).toBeNull();
  });

  it('states both findings once the pass has landed', () => {
    const { container } = renderAnalysis(false);
    expect(screen.getByText('No offer data')).toBeTruthy();
    expect(screen.getByText('No requisition data')).toBeTruthy();
    expect(container.querySelector('.animate-pulse')).toBeNull();
  });

  // The buckets hold decided offers with a known time in process only. A
  // window where every offer is still pending once read "No offer data.
  // There are no offers in this date range" beside "0 of 0 decided · 12
  // still pending" on the Offer accept rate tile.
  it('does not claim there are no offers when offers exist but none is decided with a known time', async () => {
    render(
      <DataMaskingProvider><EvidenceProvider>
        <VelocityInsightsTabV2 metrics={{
          ...EMPTY_METRICS,
          candidateDecay: { ...EMPTY_METRICS.candidateDecay, totalOffers: 15, totalAccepted: 2, totalDeclined: 0, totalPending: 12, totalClosed: 1, decaySampleSize: 0, overallAcceptanceRate: 1 },
        }} />
      </EvidenceProvider></DataMaskingProvider>
    );
    expect(screen.queryByText('No offer data')).toBeNull();
    expect(screen.queryByText(/There are no offers/)).toBeNull();
    expect(screen.getByText('No decided offers with a known time in process')).toBeTruthy();
    const open = screen.getByRole('button', { name: /^15 offers extended in range: 2 decided with no application/ });
    expect(open.textContent).toBe('15 offers extended in range: 2 decided with no application or first-contact date on or before the offer · 12 still pending · 1 closed, no decision');
    // The numbers open their rows: the offers, by outcome.
    fireEvent.click(open);
    expect(await screen.findByRole('dialog', { name: /Offer accept rate/ })).toBeTruthy();
  });
});

describe('Velocity KPI tiles name their population', () => {
  const METRICS: VelocityMetrics = {
    ...EMPTY_METRICS,
    candidateDecay: {
      ...EMPTY_METRICS.candidateDecay,
      // 15 offers: 7 accepted, 3 declined, 3 pending, 2 closed without a decision.
      dataPoints: [
        { bucket: '0-14 days', minDays: 0, maxDays: 14, count: 5, rate: 0.6, cumulativeRate: 0.6, candidateIds: [], acceptedCandidateIds: [] },
        { bucket: '15-21 days', minDays: 15, maxDays: 21, count: 5, rate: 0.8, cumulativeRate: 0.7, candidateIds: [], acceptedCandidateIds: [] },
      ],
      overallAcceptanceRate: 7 / 10,
      totalOffers: 15,
      totalAccepted: 7,
      totalDeclined: 3,
      totalPending: 3,
      totalClosed: 2,
      decaySampleSize: 10,
      decayStartDay: 0,
    },
    reqDecay: { ...EMPTY_METRICS.reqDecay, totalReqs: 20, totalFilled: 4, overallFillRate: 0.2 },
  };

  // Offer acceptance lives on the Offers page: Velocity no longer carries the
  // accept-rate tile (it once repeated Offers' tile, subtitle and drawer), and
  // a one-line link stands in its place.
  it('has no offer accept rate tile, and links to the Offers page in its place', () => {
    render(<MemoryRouter><VelocityInsightsTabV2 metrics={METRICS} /></MemoryRouter>);
    expect(screen.queryByText('Offer accept rate')).toBeNull();
    expect(screen.queryByText('7 of 10 decided · 3 still pending · 2 closed, no decision')).toBeNull();
    // The other tiles stay.
    expect(screen.getByText('Median time to fill')).toBeTruthy();
    expect(screen.getByText('Fill rate')).toBeTruthy();
    expect(screen.getByText('Decay start')).toBeTruthy();
    expect(screen.getByText('4 of 20 reqs filled · closed or open 30+ days')).toBeTruthy();
    const line = document.querySelector('[data-moved-to="diagnose:offers"]') as HTMLElement;
    expect(line.textContent).toBe('The offer accept rate lives on Offers.');
    expect(within(line).getByRole('button', { name: 'Offers' })).toBeTruthy();
  });

  it('opens the Offers page from that link', () => {
    function Where() { return <span data-testid="where">{useLocation().pathname}</span>; }
    render(
      <MemoryRouter initialEntries={['/velocity']}>
        <Routes>
          <Route path="/velocity" element={<VelocityInsightsTabV2 metrics={METRICS} />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    );
    fireEvent.click(within(document.querySelector('[data-moved-to="diagnose:offers"]') as HTMLElement).getByRole('button', { name: 'Offers' }));
    expect(screen.getByTestId('where').textContent).toMatch(/offers/);
  });

  // Overview owns the Pipeline health card; Velocity points at it.
  it('does not repeat the Pipeline health card, and links to Overview in its place', () => {
    render(<MemoryRouter><VelocityInsightsTabV2 metrics={METRICS} /></MemoryRouter>);
    expect(screen.queryByRole('button', { name: /Configure/ })).toBeNull();
    const line = document.querySelector('[data-moved-to="diagnose:overview"]') as HTMLElement;
    expect(line.textContent).toBe('Pipeline health lives on Overview.');
    expect(within(line).getByRole('button', { name: 'Overview' })).toBeTruthy();
  });

  it('reads a day-0 decay start as the first day, not as a missing value', () => {
    render(<VelocityInsightsTabV2 metrics={METRICS} />);
    expect(screen.getByText('First day')).toBeTruthy();
    expect(screen.getByText('Accept rate below its peak from 0–14 days in process')).toBeTruthy();
  });
});

describe('Velocity page labels and help', () => {
  it('names the Candidate decay panel in the limited-data banner, as the panel is titled', () => {
    const metrics: VelocityMetrics = {
      ...EMPTY_METRICS,
      candidateDecay: { ...EMPTY_METRICS.candidateDecay, totalOffers: 5, totalAccepted: 3, totalDeclined: 2, decaySampleSize: 5, overallAcceptanceRate: 0.6 },
    };
    render(<VelocityInsightsTabV2 metrics={metrics} />);
    expect(screen.getByText(/Candidate decay: 5 decided offers with a known time in process, \d+ needed/)).toBeTruthy();
    expect(screen.queryByText(/Offer decay/)).toBeNull();
  });

  // The decay's sample is the decided offers with an application or
  // first-contact date on or before the offer, not every decided offer: 12
  // decided, 4 of them undated, read "12 of 12 decided" beside "8 decided
  // offers, 10 needed".
  it('names the decay sample as decided offers with a known time in process, beside the tile that counts every decided offer', () => {
    const metrics: VelocityMetrics = {
      ...EMPTY_METRICS,
      candidateDecay: {
        ...EMPTY_METRICS.candidateDecay,
        dataPoints: [{ bucket: '0-14 days', minDays: 0, maxDays: 14, count: 8, rate: 1, cumulativeRate: 1, candidateIds: [], acceptedCandidateIds: [] }],
        totalOffers: 12, totalAccepted: 12, totalDeclined: 0, decaySampleSize: 8, overallAcceptanceRate: 1,
      },
    };
    render(<VelocityInsightsTabV2 metrics={metrics} />);
    expect(screen.getByText('8 decided offers with a known time in process, 10 needed')).toBeTruthy();
    expect(screen.getByText(/Candidate decay: 8 decided offers with a known time in process, 10 needed/)).toBeTruthy();
  });

  // The fast-vs-slow gate counts hires; fastHires.count counts requisitions.
  // Passing the reqs showed "3 of 10 needed" beside a cohort table that was
  // already on the page.
  it('quotes the fast-vs-slow gate\'s hires, and says nothing once the cohort is shown', () => {
    const cohort = (count: number) => ({
      count, reqIds: [], hiredCandidateIds: Array.from({ length: count * 2 }, (_, i) => `h-${count}-${i}`), avgTimeToFill: 20, medianTimeToFill: 20,
      avgHMLatency: null, referralPercent: 0, avgPipelineDepth: 0, avgInterviewsPerHire: null, hiresWithInterviewRecords: 0, avgSubmittalsPerHire: 0,
    });
    const { unmount } = render(<VelocityInsightsTabV2 metrics={{
      ...EMPTY_METRICS,
      cohortComparison: { fastHires: cohort(3), slowHires: cohort(3), allHires: cohort(12), factors: [] },
      cohortSampleHires: 24,
    }} />);
    expect(screen.queryByText(/Fast vs slow hires:/)).toBeNull();
    unmount();

    render(<VelocityInsightsTabV2 metrics={{ ...EMPTY_METRICS, cohortSampleHires: 3 }} />);
    expect(screen.getByText(/Fast vs slow hires: 3 hires with an application date, 10 needed/)).toBeTruthy();
  });

  it('keeps a 44px tap target on the chart help below the md breakpoint', () => {
    renderAnalysis(false);
    const summaries = screen.getAllByRole('button', { name: 'How to read this chart' });
    expect(summaries.length).toBeGreaterThan(0);
    for (const summary of summaries) {
      expect(summary.classList.contains('min-h-11')).toBe(true);
      expect(summary.classList.contains('md:min-h-9')).toBe(true);
      expect(summary.classList.contains('min-h-9')).toBe(false);
    }
  });
});

describe('Velocity insight drawer, fast vs slow', () => {
  const cohort = (count: number, avgTimeToFill: number, hires = count) => ({
    count, reqIds: [], hiredCandidateIds: Array.from({ length: hires }, (_, i) => `h-${count}-${i}`), avgTimeToFill, medianTimeToFill: avgTimeToFill,
    avgHMLatency: null, referralPercent: 0, avgPipelineDepth: 0, avgInterviewsPerHire: null, hiresWithInterviewRecords: 0, avgSubmittalsPerHire: 0,
  });
  const METRICS: VelocityMetrics = {
    ...EMPTY_METRICS,
    cohortComparison: {
      fastHires: cohort(6, 20),
      slowHires: cohort(6, 70),
      allHires: cohort(24, 40),
      factors: [
        { factor: 'Referral Source %', fastHiresValue: 15, slowHiresValue: 27, delta: -12, unit: '%', impactLevel: 'high' },
      ],
    },
  };

  it('names each value by its cohort and keeps the cohort tiles neutral', async () => {
    render(<VelocityInsightsTabV2 metrics={METRICS} requisitions={[]} candidates={[]} events={[]} filters={{} as MetricFilters} />);
    fireEvent.click(screen.getByRole('button', { name: 'View cohort evidence' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fast hires move quicker' });
    const row = within(dialog).getByText('Referral source %').parentElement as HTMLElement;
    expect(row.textContent).toMatch(/Fast 15%/);
    expect(row.textContent).toMatch(/Slow 27%/);
    expect(row.textContent).not.toMatch(/\bvs\b/);
    const tiles = within(dialog).getByRole('button', { name: /fast and 6 slow requisitions/ });
    expect(tiles.querySelector('[class*="success"], [class*="destructive"]')).toBeNull();
  });

  // The cohorts are requisitions, each with its own hires: "Fast hires (n=6)"
  // counted reqs under a hires label.
  it('names the cohorts as requisitions and counts their hires apart', async () => {
    const metrics: VelocityMetrics = {
      ...METRICS,
      cohortComparison: { ...METRICS.cohortComparison!, fastHires: cohort(6, 20, 9), slowHires: cohort(6, 70, 7) },
    };
    render(<VelocityInsightsTabV2 metrics={metrics} requisitions={[]} candidates={[]} events={[]} filters={{} as MetricFilters} />);
    expect(screen.getByText('Fastest 25% of reqs (n=6 · 9 hires) against slowest 25% (n=6 · 7 hires)')).toBeTruthy();
    // How a req's time to hire is taken is in the page's help and the section's "?", not under the title.
    expect(screen.queryByText(/fastest hire on each req/)).toBeNull();
    expect(screen.getByRole('button', { name: 'About Fast vs slow hires' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'View cohort evidence' }));
    const dialog = await screen.findByRole('dialog', { name: 'Fast hires move quicker' });
    expect(within(dialog).getByText('Fast reqs (n=6 · 9 hires)')).toBeTruthy();
    expect(within(dialog).getByText('Slow reqs (n=6 · 7 hires)')).toBeTruthy();
    expect(within(dialog).queryByText(/Fast hires \(n=/)).toBeNull();
  });
});

describe('bucketLabel', () => {
  it('writes a decay range with the en dash, leaving the bucket key alone', () => {
    const key = '15-21 days';
    expect(bucketLabel(key)).toBe('15–21 days');
    expect(key).toBe('15-21 days');
    expect(bucketLabel('90+ days')).toBe('90+ days');
  });
});
