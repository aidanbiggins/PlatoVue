// Contract test for mapOverviewToKPIs → KPIMetric.confidenceMetricId tagging.
//
// Motivated by Codex W4 fixup review: Offers was tagged to
// `offer_acceptance_rate`, which made the card display "Missing an accepted
// date on candidates" caveats when only accepted_at (not extended_at) was
// sparse — misleading, because the Offers COUNT depends on extended_at only.
// Locks in the correct mapping decisions.

import { mapOverviewToKPIs } from '../commandCenterHelpers';
import type { HiringManagerFriction, OverviewMetrics } from '../../../types';

function fakeOverview(overrides: Partial<OverviewMetrics> = {}): OverviewMetrics {
  return {
    totalHires: 10,
    totalOffers: 12,
    totalWeightedHires: 10,
    totalOfferAcceptanceRate: 0.8,
    medianTTF: 35,
    stalledReqCount: 2,
    medianHMDecisionLatency: 48,
    dataDateRange: null,
    recruiterSummaries: [],
    // Anything else the consumer might read — tests don't exercise these.
    ...overrides,
  } as OverviewMetrics;
}

describe('mapOverviewToKPIs — confidenceMetricId tagging', () => {
  it('Median TTF maps to "ttf"', () => {
    const kpis = mapOverviewToKPIs(fakeOverview(), 20, [], 50, 2);
    const ttf = kpis.find(k => k.id === 'ttf');
    expect(ttf?.confidenceMetricId).toBe('ttf');
  });

  it('Accept Rate maps to "offer_acceptance_rate" (legitimate — uses both offer dates)', () => {
    const kpis = mapOverviewToKPIs(fakeOverview(), 20, [], 50, 2);
    const accept = kpis.find(k => k.id === 'accept-rate');
    expect(accept?.confidenceMetricId).toBe('offer_acceptance_rate');
  });

  it('Offers maps to offer_volume (absolute-count mode, not all-candidate coverage)', () => {
    // Scorer was taught to handle outcome fields correctly: offer_volume
    // uses absolute-count thresholds (≥10 HIGH, ≥3 MEDIUM, else LOW) so
    // normal funnel attrition doesn't masquerade as missing data.
    const kpis = mapOverviewToKPIs(fakeOverview(), 20, [], 50, 2);
    const offers = kpis.find(k => k.id === 'offers');
    expect(offers).toBeDefined();
    expect(offers?.confidenceMetricId).toBe('offer_volume');
  });

  it('Stalled Reqs has no confidenceMetricId (hygiene signal, not field completeness)', () => {
    const kpis = mapOverviewToKPIs(fakeOverview(), 20, [], 50, 2);
    const stalled = kpis.find(k => k.id === 'stalled');
    expect(stalled?.confidenceMetricId).toBeUndefined();
  });

  it('Stalled Reqs is graded against open reqs only (ATS status Open); on-hold reqs are named, never counted', () => {
    const kpis = mapOverviewToKPIs(fakeOverview(), 22, [], 50, 2, undefined, undefined, { open: 20, onHold: 2 });
    const stalled = kpis.find(k => k.id === 'stalled');
    expect(stalled?.value).toBe(2);
    expect(stalled?.subtitle).toBe('of 20 open reqs · 2 on hold, not counted');
    // No on-hold reqs: nothing to name.
    expect(mapOverviewToKPIs(fakeOverview(), 20, [], 50, 2, undefined, undefined, { open: 20, onHold: 0 }).find(k => k.id === 'stalled')?.subtitle).toBe('of 20 open reqs');
    // Without the scope the line falls back to the count it was given, open-only.
    expect(mapOverviewToKPIs(fakeOverview(), 20, [], 50, 2).find(k => k.id === 'stalled')?.subtitle).toBe('of 20 open reqs');
  });

  it('HM Latency maps to "hm_feedback_latency" when HM data is present', () => {
    const kpis = mapOverviewToKPIs(fakeOverview({ medianHMDecisionLatency: 48 }), 20, [], 50, 2);
    const hmLatency = kpis.find(k => k.id === 'hm-latency');
    expect(hmLatency?.confidenceMetricId).toBe('hm_feedback_latency');
  });

  it('Pipeline Ratio maps to "pipeline_velocity" when HM data is absent', () => {
    const kpis = mapOverviewToKPIs(
      fakeOverview({ medianHMDecisionLatency: null } as unknown as OverviewMetrics),
      20,
      [],
      50,
      2
    );
    const ratio = kpis.find(k => k.id === 'pipeline-ratio');
    expect(ratio?.confidenceMetricId).toBe('pipeline_velocity');
  });
});

describe('openReqAge — the unfilled half of time to fill', () => {
  const { openReqAge, openReqAgeSubtitle } = jest.requireActual('../commandCenterHelpers');
  const today = new Date('2026-09-13T12:00:00Z');
  const req = (id: string, openedDaysAgo: number | null) => ({
    req_id: id,
    opened_at: openedDaysAgo === null ? null : new Date(today.getTime() - openedDaysAgo * 86400000),
  });

  it('takes the median of days since opening over reqs with an opening date', () => {
    const age = openReqAge([req('a', 10), req('b', 40), req('c', 90), req('d', null)], today);
    // The reqs behind each count come with it, so the tile opens exactly them.
    expect(age).toEqual({ medianDays: 40, measured: 3, noOpenDate: 1, measuredReqIds: ['a', 'b', 'c'], noOpenDateReqIds: ['d'] });
    expect(openReqAgeSubtitle(age)).toBe('3 open reqs still unfilled · 1 with no open date');
  });

  it('never guesses an opening date', () => {
    const age = openReqAge([req('a', null), req('b', null)], today);
    expect(age.medianDays).toBeNull();
    expect(openReqAgeSubtitle(age)).toBe('0 of 2 open reqs have an opening date');
  });

  it('adds a "Median days open" tile after time to fill, on the TTF bands', () => {
    const kpis = mapOverviewToKPIs(fakeOverview(), 3, [], 10, 0, { medianDays: 61, measured: 3, noOpenDate: 0, measuredReqIds: ['a', 'b', 'c'], noOpenDateReqIds: [] });
    expect(kpis[0].id).toBe('ttf');
    expect(kpis[1]).toMatchObject({ id: 'days-open', value: '61d', status: 'bad', subtitle: '3 open reqs still unfilled' });
  });

  it('adds no tile when the measurement is not supplied', () => {
    expect(mapOverviewToKPIs(fakeOverview(), 3, [], 10, 0).some(k => k.id === 'days-open')).toBe(false);
  });
});

describe('mapOverviewToKPIs — HM latency names what it measured', () => {
  const wait = { candidateId: 'c', interviewAt: new Date(), decisionAt: new Date(), hours: 48 };

  it('decisions path: median wait with the number of decisions behind it', () => {
    const three = mapOverviewToKPIs(fakeOverview({ hmDecisionWaits: [wait, wait, wait] }), 20, [], 50, 2);
    expect(three.find(k => k.id === 'hm-latency')?.subtitle).toBe('Median wait · 3 decisions');
    const one = mapOverviewToKPIs(fakeOverview({ hmDecisionWaits: [wait] }), 20, [], 50, 2);
    expect(one.find(k => k.id === 'hm-latency')?.subtitle).toBe('Median wait · 1 decision');
  });

  it('decisions path without the waits list keeps the plain subtitle', () => {
    const kpis = mapOverviewToKPIs(fakeOverview(), 20, [], 50, 2);
    expect(kpis.find(k => k.id === 'hm-latency')?.subtitle).toBe('Median wait for a decision');
  });

  it('fallback path: an average of HM medians, never called a median', () => {
    const friction = [
      { feedbackLatencyMedian: 24 },
      { feedbackLatencyMedian: 72 },
      { feedbackLatencyMedian: null },
    ] as unknown as HiringManagerFriction[];
    const kpis = mapOverviewToKPIs(
      fakeOverview({ medianHMDecisionLatency: null } as unknown as OverviewMetrics),
      20,
      friction,
      50,
      2
    );
    const hm = kpis.find(k => k.id === 'hm-latency');
    expect(hm?.value).toBe('2d');
    expect(hm?.subtitle).toBe('Average of HM medians · 2 HMs');
    expect(hm?.helpText).toBe("Average of each hiring manager's median feedback wait (days); no decision after a last interview was measured.");
  });
});

describe('mapOverviewToKPIs — TTF says why unmeasured hires are out', () => {
  it('names the reason when some hires are not measured', () => {
    const kpis = mapOverviewToKPIs(fakeOverview({ medianTTFSample: 8, medianTTFExcluded: 2 }), 20, [], 50, 2);
    expect(kpis.find(k => k.id === 'ttf')?.subtitle)
      .toBe('8 of 10 hires measured · target ≤45d');
  });

  it('adds no reason when every hire is measured', () => {
    const kpis = mapOverviewToKPIs(fakeOverview({ medianTTFSample: 10, medianTTFExcluded: 0 }), 20, [], 50, 2);
    expect(kpis.find(k => k.id === 'ttf')?.subtitle).toBe('10 hires · target ≤45d');
  });
});

describe('mapOverviewToKPIs — one verdict for time to fill, colour that means something', () => {
  const ttfStatus = (medianTTF: number, target?: number) =>
    mapOverviewToKPIs(fakeOverview({ medianTTF }), 20, [], 50, 2, undefined, target).find(k => k.id === 'ttf')?.status;

  it('grades the median against the configured target as Pipeline health does', () => {
    expect(ttfStatus(42)).toBe('good'); // under the 45-day target: ahead
    expect(ttfStatus(50)).toBe('neutral'); // on track: over target, inside the band
    expect(ttfStatus(60)).toBe('warn'); // behind
    expect(ttfStatus(70)).toBe('bad'); // critical, past 150% of target
    expect(ttfStatus(42, 40)).toBe('neutral');
  });

  it('names the configured target in the subtitle', () => {
    const kpis = mapOverviewToKPIs(fakeOverview({ medianTTFSample: 10, medianTTFExcluded: 0 }), 20, [], 50, 2, undefined, 60);
    expect(kpis.find(k => k.id === 'ttf')?.subtitle).toBe('10 hires · target ≤60d');
  });

  it('gives Offers made no verdict colour: no target backs it', () => {
    expect(mapOverviewToKPIs(fakeOverview(), 20, [], 50, 2).find(k => k.id === 'offers')?.status).toBe('neutral');
  });

  it('writes HM latency in whole days', () => {
    expect(mapOverviewToKPIs(fakeOverview({ medianHMDecisionLatency: 40 * 24 }), 20, [], 50, 2).find(k => k.id === 'hm-latency')?.value).toBe('40d');
  });
});
