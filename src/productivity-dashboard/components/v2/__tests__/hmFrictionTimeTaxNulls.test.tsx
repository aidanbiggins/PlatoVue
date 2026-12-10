// An HM whose candidates carry no stage timestamps has no measurable time
// tax. The tab has to say so ("—"), keep them out of the average and the
// distribution, and still let the user open the evidence behind the waits.

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';

import { HMFrictionTabV2 } from '../HMFrictionTabV2';
import { EvidenceProvider } from '../evidence';
import { DEFAULT_CONFIG } from '../../../types/config';
import { calculateHMFrictionMetrics } from '../../../services/complexityScoring';
import type { HiringManagerFriction, MetricFilters } from '../../../types/metrics';
import { EventType, type Event, type Requisition } from '../../../types/entities';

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

const { useDashboard } = require('../../../hooks/useDashboardContext');
const { useMask } = require('../../../contexts/DataMaskingContext');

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
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date(NOW.getTime() - 30 * DAY),
    closed_at: null,
    status: 'Open',
    hiring_manager_id: hmId,
    recruiter_id: 'rec_1',
    business_unit: 'ALPHA',
    headcount_type: null,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
  } as Requisition;
}

/** An HM with real waits but no stage timestamps at all. */
function unmeasuredHM(hmId: string, hmName: string): HiringManagerFriction {
  return {
    hmId,
    hmName,
    reqsInRange: 1,
    feedbackLatencyMedian: 72,
    decisionLatencyMedian: 120,
    decisionSampleSize: 2,
    feedbackSampleSize: 2,
    openDecisions: { count: 0, medianWaitDays: null, maxWaitDays: null },
    missingFeedback: { count: 0, ofInterviews: 2, medianDaysOverdue: null },
    offerAcceptanceRate: null,
    hmWeight: 1,
    hmWeightDefaultReason: null,
    loopCount: 3,
    // No candidate entered and then left a stage before offer.
    stageMoves: { timed: 0, overLimit: 0, underHour: 0 },
    composition: {
      activeTimeHours: null,
      feedbackLatencyHours: 72,
      decisionLatencyHours: 120,
      totalLatencyHours: 192,
      timeTaxPercent: null,
      stageBreakdown: {
        sourcingHours: null,
        screeningHours: null,
        hmReviewHours: null,
        interviewHours: null,
        feedbackHours: 72,
        decisionHours: 120,
      },
    },
    evidence: {
      feedbackWaits: [
        { candidateId: 'cand_dana_carver', reqId: 'R1', kind: 'feedback', startedAt: new Date('2026-05-01'), endedAt: new Date('2026-05-04'), hours: 72, stage: null },
      ],
      decisionWaits: [],
      openDecisions: [],
      missingFeedback: [],
    },
  };
}

function mount(friction: HiringManagerFriction[]) {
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

describe('HM Friction — an unmeasurable time tax reads as an em dash', () => {
  it('shows — for the KPI when no HM has a measured cycle', () => {
    mount([unmeasuredHM('hm_beta', 'Hiring Manager Beta')]);

    const kpi = screen.getByText('Avg time tax').closest('div')!.parentElement!;
    expect(within(kpi).queryByText('0%')).toBeNull();
    expect(within(kpi).getAllByText('—').length).toBeGreaterThan(0);
    // The dash says why it is a dash.
    expect(within(kpi).getByText('No candidate entered and left a stage before offer')).toBeTruthy();
  });

  it('says the stage moves ran past the 30-day limit, never that there were no stage dates', () => {
    const pastLimit = (id: string, name: string, overLimit: number): HiringManagerFriction => ({
      ...unmeasuredHM(id, name),
      stageMoves: { timed: 0, overLimit, underHour: 0 },
    });
    mount([pastLimit('hm_a', 'Hiring Manager A', 12), pastLimit('hm_b', 'Hiring Manager B', 3)]);

    const kpi = screen.getByText('Avg time tax').closest('div')!.parentElement!;
    expect(within(kpi).getByText('Every move out of a stage before offer ran past the 30-day stage limit')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /^Avg time tax:/ }));
    expect(screen.getByText(/^2 hiring managers not shown and not in the average: 2 whose moves out of stages before offer all fall outside the timed range \(an hour to 30 days\)\.$/)).toBeTruthy();
    expect(screen.queryByText(/no stage (dates|timestamps)|carry no stage/i)).toBeNull();
  });

  it('names a missing wait as the reason when a cycle was timed', () => {
    const timedNoDecision: HiringManagerFriction = {
      ...unmeasuredHM('hm_c', 'Hiring Manager C'),
      decisionLatencyMedian: null,
      decisionSampleSize: 0,
      stageMoves: { timed: 5, overLimit: 0, underHour: 0 },
      composition: {
        activeTimeHours: 200,
        feedbackLatencyHours: 72,
        decisionLatencyHours: null,
        totalLatencyHours: null,
        timeTaxPercent: null,
        stageBreakdown: {
          sourcingHours: 200, screeningHours: null, hmReviewHours: null, interviewHours: null,
          feedbackHours: 72, decisionHours: null,
        },
      },
    };
    mount([timedNoDecision, { ...timedNoDecision, hmId: 'hm_d', hmName: 'Hiring Manager D' }]);

    const kpi = screen.getByText('Avg time tax').closest('div')!.parentElement!;
    expect(within(kpi).getByText('No manager has a timed cycle and both waits')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Avg time tax:/ }));
    expect(screen.getByText(/^2 hiring managers not shown and not in the average: 2 missing a feedback or decision wait\.$/)).toBeTruthy();
  });

  it('opens the evidence drawer from the Avg time tax KPI when one HM is in scope', () => {
    mount([unmeasuredHM('hm_beta', 'Hiring Manager Beta')]);

    fireEvent.click(screen.getByRole('button', { name: /^Avg time tax:/ }));

    expect(screen.getByText(/How waiting for feedback and decisions/)).toBeTruthy();
    // The formula names the missing input rather than printing a number.
    expect(screen.getByText(/no candidate entered and then left a stage before offer \(lead through final\) in the window/i)).toBeTruthy();
  });

  it('opens the evidence drawer from a hiring manager row', () => {
    mount([unmeasuredHM('hm_beta', 'Hiring Manager Beta')]);

    fireEvent.click(screen.getAllByLabelText('Show why Hiring Manager Beta adds time tax')[0]);

    expect(screen.getByText(/How waiting for feedback and decisions/)).toBeTruthy();
    expect(screen.getByText('median 3.0d over 2 scorecards')).toBeTruthy();
  });
});

describe('HM Friction — the no-moves reason names the stages it counted', () => {
  // Only moves out of lead or applied, screen, HM screen, onsite and final
  // are counted. A candidate who went final to offer, then offer to hired,
  // moved between stages twice; the page used to say no candidate moved.
  it('never says no candidate moved when the only move left an offer', () => {
    const stageEvent = (id: string, at: string, from: string, to: string): Event => ({
      event_id: id, candidate_id: 'c1', req_id: 'R1', event_type: EventType.STAGE_CHANGE,
      from_stage: from, to_stage: to, actor_user_id: 'rec_1', event_at: new Date(at), metadata_json: null,
    });
    const [row] = calculateHMFrictionMetrics(
      [makeReq('hm_kofi', 'R1')],
      [
        stageEvent('e1', '2026-05-01T00:00:00Z', 'FINAL', 'OFFER'),
        stageEvent('e2', '2026-05-10T00:00:00Z', 'OFFER', 'HIRED'),
      ],
      [],
      {} as MetricFilters,
      DEFAULT_CONFIG,
    );
    expect(row.stageMoves).toEqual({ timed: 0, overLimit: 0, underHour: 0 });

    mount([{ ...row, hmName: 'Hiring Manager Kofi' }]);
    const kpi = screen.getByText('Avg time tax').closest('div')!.parentElement!;
    expect(within(kpi).getByText('No candidate entered and left a stage before offer')).toBeTruthy();

    // One manager in scope: the tile opens their evidence drawer.
    fireEvent.click(screen.getByRole('button', { name: /^Avg time tax:/ }));
    expect(screen.getByText(/no candidate entered and then left a stage before offer \(lead through final\) in the window, so there is no cycle to divide by/)).toBeTruthy();
    expect(screen.queryByText(/no candidate moved|moving between stages|no stage moves/i)).toBeNull();
  });
});

describe('HM Friction — one unit and honest labels for every wait', () => {
  it('prints a days column in days, never hours, and the hours heatmap in hours from two days up', () => {
    mount([{ ...unmeasuredHM('hm_beta', 'Hiring Manager Beta'), feedbackLatencyMedian: 960, decisionLatencyMedian: 36 }]);

    // "960 hrs" read as a different number from the "40d" on the next page.
    expect(screen.queryByText(/960 hrs/)).toBeNull();
    expect(screen.getAllByText('40d').length).toBeGreaterThan(0);
    // A table column that is in days never mixes in hours: 36 hours is 1.5d there.
    expect(screen.getAllByText('1.5d').length).toBeGreaterThan(0);
    // The heatmap's bands are in hours, so under two days its cell stays in hours.
    expect(screen.getAllByText('36h').length).toBeGreaterThan(0);
    // The heatmap names the manager in full, never "Hiring Manag...".
    expect(screen.queryByText(/Hiring Manag\.\.\./)).toBeNull();
  });

  it('marks a default HM weight as a default, never as a reading, from the reason the service records', () => {
    mount([
      { ...unmeasuredHM('hm_few', 'Hiring Manager Few'), loopCount: 2, hmWeightDefaultReason: 'few_loops' },
      { ...unmeasuredHM('hm_none', 'Hiring Manager None'), decisionLatencyMedian: null, hmWeightDefaultReason: 'no_decision_wait' },
      // Enough interviews and a decision wait of their own, but the median
      // across managers is zero: still the default, never a reading.
      { ...unmeasuredHM('hm_zero', 'Hiring Manager Zero'), hmWeightDefaultReason: 'zero_median' },
      unmeasuredHM('hm_measured', 'Hiring Manager Measured'),
    ]);

    // The reason is read to screen readers and sits in the tooltip.
    expect(screen.getAllByText(/\(Default weight: fewer than 3 candidates interviewed\)/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\(Default weight: no measured decision wait\)/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\(Default weight: a median decision wait of zero across hiring managers/).length).toBeGreaterThan(0);
    // A default row says "default" in visible text, not in grey alone.
    for (const name of ['Few', 'None', 'Zero']) {
      const row = screen.getAllByLabelText(`Show why Hiring Manager ${name} adds time tax`)
        .find(r => r.textContent?.includes('1.00x'));
      expect(row).toBeTruthy();
      // Inline ("1.00x · default") or, in All hiring managers, on a second line under the weight.
      expect(row!.textContent).toMatch(/1\.00x(?: · )?default/);
    }
    // A measured weight carries no default note or marker, even at 1.00x.
    const measuredRow = screen.getAllByLabelText('Show why Hiring Manager Measured adds time tax')
      .find(row => row.textContent?.includes('1.00x'));
    expect(measuredRow).toBeTruthy();
    expect(measuredRow!.textContent).not.toMatch(/Default weight|· default/);
  });

  it('lists every reason a weight defaults in the legend', () => {
    mount([unmeasuredHM('hm_measured', 'Hiring Manager Measured')]);

    fireEvent.click(screen.getByRole('button', { name: 'Understanding HM weight' }));

    expect(screen.getByText('Fewer than 3 candidates interviewed')).toBeTruthy();
    expect(screen.getByText('No measured decision wait')).toBeTruthy();
    expect(screen.getByText(/^A median decision wait of zero across hiring managers/)).toBeTruthy();
  });

  it('names the per-HM offer rate as the offer accept rate', () => {
    mount([{ ...unmeasuredHM('hm_beta', 'Hiring Manager Beta'), offerAcceptanceRate: 0.5 }]);

    expect(screen.getAllByRole('columnheader', { name: /Offer accept rate/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('columnheader', { name: /Accepted \/ extended/ })).toBeNull();
  });
});
