// The prior-period comparison: its window, and who its Productivity index
// averages.

import { buildPriorPeriods, earliestRecordMs, priorPeriodWindow } from '../priorPeriod';
import { UNATTRIBUTED_RECRUITER_ID } from '../metricsEngine';
import type { MetricFilters, RecruiterSummary, Requisition, User } from '../../types';
import { RequisitionStatus } from '../../types';

const DAY = 24 * 60 * 60 * 1000;

describe('priorPeriodWindow', () => {
  // The 90-day preset: now minus 90 days (keeping the time of day) to the end
  // of today.
  const current = {
    startDate: new Date('2026-07-02T08:41:00Z'),
    endDate: new Date('2026-09-30T23:59:59.999Z'),
  };

  it('ends the millisecond before the current window starts, with no day left in neither', () => {
    const prior = priorPeriodWindow(current, null)!;
    expect(prior.range.endDate.getTime()).toBe(current.startDate.getTime() - 1);
    // A hire 12 hours before the current window used to fall in the gap.
    const gapHire = current.startDate.getTime() - 12 * 60 * 60 * 1000;
    expect(gapHire).toBeGreaterThanOrEqual(prior.range.startDate.getTime());
    expect(gapHire).toBeLessThanOrEqual(prior.range.endDate.getTime());
  });

  it('is exactly as long as the current window', () => {
    const prior = priorPeriodWindow(current, null)!;
    expect(prior.range.endDate.getTime() - prior.range.startDate.getTime())
      .toBe(current.endDate.getTime() - current.startDate.getTime());
  });

  it('keeps the preset labels', () => {
    expect(priorPeriodWindow(current, null)!.label).toBe('prior qtr');
    const month = { startDate: new Date(current.endDate.getTime() - 30 * DAY), endDate: current.endDate };
    expect(priorPeriodWindow(month, null)!.label).toBe('prior 31d');
  });

  it('has no prior for a window over a year, under a day, or reaching before the data window', () => {
    const long = { startDate: new Date(current.endDate.getTime() - 400 * DAY), endDate: current.endDate };
    expect(priorPeriodWindow(long, null)).toBeNull();
    const short = { startDate: new Date(current.endDate.getTime() - 3600 * 1000), endDate: current.endDate };
    expect(priorPeriodWindow(short, null)).toBeNull();
    const prior = priorPeriodWindow(current, null)!;
    expect(priorPeriodWindow(current, prior.range.startDate.getTime() + 1)).toBeNull();
    expect(priorPeriodWindow(current, prior.range.startDate.getTime())).not.toBeNull();
  });

  it('with no admin window, has no prior that starts before the data\'s first record', () => {
    const prior = priorPeriodWindow(current, null)!;
    const start = prior.range.startDate.getTime();
    // The first hire or offer falls inside the prior quarter: it would compare against days the data does not cover.
    expect(priorPeriodWindow(current, null, start + DAY)).toBeNull();
    expect(priorPeriodWindow(current, null, start)).not.toBeNull();
    // Unknown first record: no bound.
    expect(priorPeriodWindow(current, null, null)).not.toBeNull();
    // An admin window decides on its own.
    expect(priorPeriodWindow(current, start, start + DAY)).not.toBeNull();
  });
});

describe('earliestRecordMs', () => {
  it('is the earlier of the first hire and the first offer, and null with neither', () => {
    const hire = new Date('2026-03-01T00:00:00Z');
    const offer = new Date('2026-02-10T00:00:00Z');
    expect(earliestRecordMs({ earliestHire: hire, latestHire: hire, earliestOffer: offer, latestOffer: offer, allTimeHires: 1, allTimeOffers: 1 })).toBe(offer.getTime());
    expect(earliestRecordMs({ earliestHire: hire, latestHire: hire, earliestOffer: null, latestOffer: null, allTimeHires: 1, allTimeOffers: 0 })).toBe(hire.getTime());
    expect(earliestRecordMs({ earliestHire: null, latestHire: null, earliestOffer: null, latestOffer: null, allTimeHires: 0, allTimeOffers: 0 })).toBeNull();
    expect(earliestRecordMs(undefined)).toBeNull();
  });
});

describe('buildPriorPeriods', () => {
  const PRIOR: MetricFilters = {
    dateRange: { startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-03-31T23:59:59.999Z') },
    useWeighted: false,
    normalizeByLoad: false,
  };

  // Feedback waits of these hours on the row's reqs in the prior window.
  const waitsOf = (feedbackHours: number[]) => {
    const none = { candidateIds: [], endedAt: [], hours: [] };
    return {
      recruiterControlledTime: { leadToFirstAction: null, screenToSubmittal: null },
      hmControlledTime: { feedbackLatency: feedbackHours.length ? [...feedbackHours].sort((a, b) => a - b)[Math.floor(feedbackHours.length / 2)] : null, decisionLatency: null },
      opsControlledTime: { offerApprovalLatency: null, available: false },
      waits: {
        leadToFirstAction: none, screenToSubmittal: none, decisionLatency: none, offerToHire: none,
        feedbackLatency: { candidateIds: feedbackHours.map((_, i) => `C-${i}`), endedAt: feedbackHours.map(() => 0), hours: feedbackHours },
      },
    };
  };

  function row(id: string, fields: { hires?: number; offers?: number; load?: number; outreach?: number | null; index?: number; feedbackHours?: number[] }): RecruiterSummary {
    return {
      recruiterId: id,
      recruiterName: id,
      outcomes: { hires: fields.hires ?? 0, offersExtended: fields.offers ?? 0, offerAcceptanceRate: null, timeToFillMedian: null },
      executionVolume: { outreachSent: fields.outreach ?? null },
      weighted: { weightedHires: fields.hires ?? 0 },
      activeReqLoad: fields.load ?? 0,
      productivityIndex: fields.index ?? 0,
      timeAttribution: waitsOf(fields.feedbackHours ?? []),
    } as unknown as RecruiterSummary;
  }

  function ownedReq(id: string, owner: string, opened: string, closed: string | null): Requisition {
    return {
      req_id: id, recruiter_id: owner, status: closed ? RequisitionStatus.Closed : RequisitionStatus.Open,
      inferred_status: closed ? 'closed' : 'open',
      opened_at: new Date(opened), closed_at: closed ? new Date(closed) : null,
    } as unknown as Requisition;
  }

  const priorOverview = { totalHires: 3, totalWeightedHires: 3.5, totalOffers: 4, totalOfferAcceptanceRate: 0.75, medianTTF: 40 };

  // A: on both boards. Y: on the prior board only (not a current row).
  // Z: a prior row, but no outcome, load or outreach there (its only req
  // opened later). X: a current row with no prior row, whose req was active in
  // the prior window and has since closed.
  const priorSummaries = [
    row('rec-a', { hires: 2, offers: 2, load: 1, index: 1.3, feedbackHours: [10, 20, 30] }),
    row('rec-y', { hires: 1, offers: 1, load: 1, index: 0.65 }),
    row('rec-z', { load: 0, index: 0 }),
    row(UNATTRIBUTED_RECRUITER_ID, { hires: 1, index: 0 }),
  ];
  const reqsByRecruiter = new Map<string, Requisition[]>([
    ['rec-x', [ownedReq('REQ-X', 'rec-x', '2025-06-01', '2026-04-20')]],
    ['rec-q', [ownedReq('REQ-Q', 'rec-q', '2025-06-01', '2025-09-01')]],
  ]);

  const built = buildPriorPeriods({
    priorOverview,
    priorSummaries,
    boardIds: ['rec-a', 'rec-x', 'rec-z', 'rec-q', UNATTRIBUTED_RECRUITER_ID],
    reqsByRecruiter,
    users: [],
    priorFilters: PRIOR,
    label: 'prior qtr',
  });

  it('averages the prior window\'s own board, by the tile\'s rule', () => {
    // rec-a and rec-y; not rec-z (off the prior board), not the residual row,
    // and not rec-x (no prior row, the same rule the current board applies).
    expect(built.priorPeriod.avgProductivity).toBeCloseTo((1.3 + 0.65) / 2, 10);
  });

  it('carries the prior totals and no stalled count', () => {
    expect(built.priorPeriod).toEqual({
      hires: 3, weightedHires: 3.5, offers: 4, acceptRate: 0.75, medianTTF: 40,
      avgProductivity: expect.any(Number), label: 'prior qtr',
    });
    for (const p of Object.values(built.recruiterPriorPeriods)) {
      expect(p).not.toHaveProperty('stalledReqCount');
    }
  });

  it('gives a recruiter with prior load and no prior row a measured 0', () => {
    expect(built.recruiterPriorPeriods['rec-x'].avgProductivity).toBe(0);
    expect(built.recruiterPriorPeriods['rec-x'].hires).toBe(0);
  });

  it('leaves a recruiter with no prior load, no outcome and no row unknown', () => {
    expect(built.recruiterPriorPeriods['rec-q'].avgProductivity).toBeNull();
  });

  // OD-49: "vs 0 prior" for someone who was not there to measure is unknown.
  it('has no prior hires, weighted hires or offers for a recruiter who was not there', () => {
    for (const id of ['rec-q', 'rec-z']) {
      expect(built.recruiterPriorPeriods[id].hires).toBeNull();
      expect(built.recruiterPriorPeriods[id].weightedHires).toBeNull();
      expect(built.recruiterPriorPeriods[id].offers).toBeNull();
    }
    expect(built.recruiterPriorPeriods['rec-a'].hires).toBe(2);
  });

  it('carries each prior wait median and its count, never the waits themselves', () => {
    expect(built.recruiterPriorPeriods['rec-a'].waits?.feedbackLatency).toEqual({ median: 20, count: 3 });
    expect(built.recruiterPriorPeriods['rec-a'].waits?.decisionLatency).toEqual({ median: null, count: 0 });
  });

  it('has no prior waits for a recruiter who was not there, or with no prior row', () => {
    // rec-z's reqs today may have had waits there under someone else (no ownership history).
    expect(built.recruiterPriorPeriods['rec-z'].waits).toBeUndefined();
    expect(built.recruiterPriorPeriods['rec-x'].waits).toBeUndefined();
  });

  it('does not score a prior row that was off the prior board', () => {
    expect(built.recruiterPriorPeriods['rec-z'].avgProductivity).toBeNull();
  });

  it('keeps each measured recruiter\'s own index, and none for the residual row', () => {
    expect(built.recruiterPriorPeriods['rec-a'].avgProductivity).toBe(1.3);
    expect(built.recruiterPriorPeriods[UNATTRIBUTED_RECRUITER_ID].avgProductivity).toBeNull();
    expect(built.recruiterPriorPeriods[UNATTRIBUTED_RECRUITER_ID].hires).toBe(1);
  });

  it('is unknown, not 0, when nobody is on the prior board', () => {
    const empty = buildPriorPeriods({
      priorOverview, priorSummaries: [row('rec-z', { load: 0 })], boardIds: [], reqsByRecruiter, users: [], priorFilters: PRIOR, label: 'prior qtr',
    });
    expect(empty.priorPeriod.avgProductivity).toBeNull();
  });

  // Req load is read from today's owner. A recruiter the ATS did not have
  // until after the prior window ended took those reqs over later: a 0 from
  // that load scores them for a period in which the reqs were not theirs.
  describe('a recruiter who joined the ATS after the prior window', () => {
    const user = (id: string, joined: Date | string | null): User =>
      ({ user_id: id, name: id, role: 'recruiter', team: null, manager_user_id: null, email: null, ats_created_at: joined }) as unknown as User;
    const AFTER = new Date('2026-05-01T00:00:00Z');
    const DURING = new Date('2026-02-01T00:00:00Z');

    const build = (users: User[], summaries = priorSummaries) => buildPriorPeriods({
      priorOverview,
      priorSummaries: summaries,
      boardIds: ['rec-a', 'rec-x', 'rec-z'],
      reqsByRecruiter,
      users,
      priorFilters: PRIOR,
      label: 'prior qtr',
    });

    it('has no prior index from load alone when there is no prior row', () => {
      // rec-x's req was active in the prior window, but rec-x joined after it.
      expect(build([user('rec-x', AFTER)]).recruiterPriorPeriods['rec-x'].avgProductivity).toBeNull();
    });

    it('has no prior hires or offers either (OD-49)', () => {
      const x = build([user('rec-x', AFTER)]).recruiterPriorPeriods['rec-x'];
      expect(x.hires).toBeNull();
      expect(x.offers).toBeNull();
      expect(build([user('rec-x', DURING)]).recruiterPriorPeriods['rec-x'].hires).toBe(0);
    });

    it('keeps the measured 0 for one who was in the ATS during the window, or whose join date is unknown', () => {
      expect(build([user('rec-x', DURING)]).recruiterPriorPeriods['rec-x'].avgProductivity).toBe(0);
      expect(build([user('rec-x', null)]).recruiterPriorPeriods['rec-x'].avgProductivity).toBe(0);
      expect(build([]).recruiterPriorPeriods['rec-x'].avgProductivity).toBe(0);
    });

    it('has no prior index for a prior row on the board by load alone', () => {
      const loadOnly = [...priorSummaries, row('rec-l', { load: 2, index: 0 })];
      const built = buildPriorPeriods({
        priorOverview, priorSummaries: loadOnly, boardIds: ['rec-l'], reqsByRecruiter,
        users: [user('rec-l', AFTER)], priorFilters: PRIOR, label: 'prior qtr',
      });
      expect(built.recruiterPriorPeriods['rec-l'].avgProductivity).toBeNull();
    });

    it('keeps the index the ATS credits them with a hire or offer for', () => {
      expect(build([user('rec-a', AFTER)]).recruiterPriorPeriods['rec-a'].avgProductivity).toBe(1.3);
    });

    it('reads a join date the Worker received as text', () => {
      expect(build([user('rec-x', AFTER.toISOString())]).recruiterPriorPeriods['rec-x'].avgProductivity).toBeNull();
    });

    it('leaves the team prior, which averages the prior board by the tile\'s rule, as it was', () => {
      expect(build([user('rec-a', AFTER), user('rec-y', AFTER)]).priorPeriod.avgProductivity).toBeCloseTo((1.3 + 0.65) / 2, 10);
    });
  });
});
