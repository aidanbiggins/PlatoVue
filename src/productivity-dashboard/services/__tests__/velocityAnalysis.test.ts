/**
 * Velocity Analysis Tests
 *
 * Regression: cohort comparison showed "0 hires" when 69 candidates were hired,
 * because it counted hires via req.status === Closed instead of candidate disposition.
 */

import {
  Candidate,
  Requisition,
  Event,
  MetricFilters,
  CandidateDisposition,
  RequisitionStatus,
  EventType,
  CanonicalStage,
} from '../../types';
import { calculateVelocityMetrics } from '../velocityAnalysis';
import { DEFAULT_CONFIG } from '../../types/config';

// ===== FIXTURES =====

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: `req-${Math.random().toString(36).slice(2, 8)}`,
    title: 'Software Engineer',
    status: RequisitionStatus.Open,
    function: 'Engineering',
    job_family: null,
    level: null,
    location_region: 'US',
    location_country: 'US',
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date('2025-11-01'),
    closed_at: null,
    hiring_manager_id: 'hm-1',
    recruiter_id: 'rec-1',
    business_unit: null,
    headcount_type: 'NEW' as any,
    priority: null,
    target_start_date: null,
    ...overrides,
  };
}

function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: `cand-${Math.random().toString(36).slice(2, 8)}`,
    name: 'Test Candidate',
    email: null,
    source: 'Direct',
    req_id: 'req-1',
    current_stage: CanonicalStage.HIRED,
    disposition: CandidateDisposition.Hired,
    applied_at: new Date('2025-11-15'),
    hired_at: new Date('2026-01-15'),
    rejected_at: null,
    withdrawn_at: null,
    offer_extended_at: new Date('2026-01-10'),
    offer_accepted_at: new Date('2026-01-12'),
    offer_declined_at: null,
    current_stage_entered_at: new Date('2026-01-15'),
    ...overrides,
  };
}

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    event_id: `evt-${Math.random().toString(36).slice(2, 8)}`,
    candidate_id: 'cand-1',
    req_id: 'req-1',
    event_type: EventType.STAGE_CHANGE,
    event_at: new Date('2026-01-10'),
    from_stage: null,
    to_stage: null,
    notes: null,
    ...overrides,
  };
}

const defaultFilters: MetricFilters = {
  dateRange: {
    startDate: new Date('2025-11-01'),
    endDate: new Date('2026-02-20'),
  },
};

// ===== TESTS =====

describe('calculateVelocityMetrics', () => {
  describe('cohortComparison — hire identification', () => {
    it('should count hires from candidate disposition, not req status', () => {
      // BUG REPRO: 15 hired candidates across reqs that are still Open.
      // Old code looked at req.status === Closed → found 0 → returned null.
      // Command Center counted 15 hires via candidate.disposition === Hired.
      const reqs: Requisition[] = [];
      const candidates: Candidate[] = [];
      const events: Event[] = [];

      // Create 15 reqs that are still OPEN (not Closed) — e.g. multi-hire or not closed yet
      for (let i = 0; i < 15; i++) {
        const reqId = `req-${i}`;
        reqs.push(makeReq({
          req_id: reqId,
          status: RequisitionStatus.Open, // NOT Closed
          opened_at: new Date('2025-11-01'),
          closed_at: null,
        }));

        // Each req has a hired candidate with varying TTF
        const appliedAt = new Date('2025-11-15');
        const hiredAt = new Date(appliedAt.getTime() + (10 + i * 5) * 24 * 60 * 60 * 1000);
        candidates.push(makeCandidate({
          candidate_id: `cand-${i}`,
          req_id: reqId,
          disposition: CandidateDisposition.Hired,
          applied_at: appliedAt,
          hired_at: hiredAt,
          offer_extended_at: new Date(hiredAt.getTime() - 5 * 24 * 60 * 60 * 1000),
          offer_accepted_at: new Date(hiredAt.getTime() - 3 * 24 * 60 * 60 * 1000),
        }));
      }

      const result = calculateVelocityMetrics(candidates, reqs, events, [], defaultFilters, DEFAULT_CONFIG.stageMapping);

      // The cohort comparison should NOT be null — there are 15 hires
      expect(result.cohortComparison).not.toBeNull();
      if (result.cohortComparison) {
        expect(result.cohortComparison.fastHires.count).toBeGreaterThan(0);
        expect(result.cohortComparison.slowHires.count).toBeGreaterThan(0);
      }
    });

    it('should return null when fewer than 10 hires exist', () => {
      const reqs: Requisition[] = [];
      const candidates: Candidate[] = [];

      // Only 5 hires — below MIN_HIRES_FOR_FAST_VS_SLOW threshold
      for (let i = 0; i < 5; i++) {
        const reqId = `req-${i}`;
        reqs.push(makeReq({ req_id: reqId }));
        candidates.push(makeCandidate({
          candidate_id: `cand-${i}`,
          req_id: reqId,
          disposition: CandidateDisposition.Hired,
          hired_at: new Date('2026-01-15'),
        }));
      }

      const result = calculateVelocityMetrics(candidates, reqs, [], [], defaultFilters, DEFAULT_CONFIG.stageMapping);
      expect(result.cohortComparison).toBeNull();
      // The gate's own sample, so a "not enough data" line can quote it.
      expect(result.cohortSampleHires).toBe(5);
    });

    // The Limited data banner once passed fastHires.count (requisitions) to
    // the hires threshold: 12 hires on 3 reqs read "3 of 10 needed" beside a
    // cohort table that was already shown.
    it('reports the hires the gate counted, not the cohort requisitions', () => {
      const reqs = ['r1', 'r2', 'r3'].map(req_id => makeReq({ req_id }));
      const candidates = Array.from({ length: 12 }, (_, i) => makeCandidate({
        candidate_id: `h-${i}`,
        req_id: reqs[i % 3].req_id,
        hired_at: new Date(2026, 0, 5 + i),
      }));
      // A hire with no application date is not in the gate's sample.
      candidates.push(makeCandidate({ candidate_id: 'h-no-app', req_id: 'r1', applied_at: null }));

      const result = calculateVelocityMetrics(candidates, reqs, [], [], defaultFilters, DEFAULT_CONFIG.stageMapping);
      expect(result.cohortComparison).not.toBeNull();
      expect(result.cohortComparison!.fastHires.count).toBe(1);
      expect(result.cohortSampleHires).toBe(12);
    });
  });
});

// ===== DATE RANGE =====

describe('calculateVelocityMetrics — date range', () => {
  function buildHires(count: number, hiredAt: Date, openedAt: Date) {
    const reqs: Requisition[] = [];
    const candidates: Candidate[] = [];
    for (let i = 0; i < count; i++) {
      const reqId = `req-${i}`;
      reqs.push(makeReq({ req_id: reqId, opened_at: openedAt, closed_at: null }));
      candidates.push(makeCandidate({
        candidate_id: `cand-${i}`,
        req_id: reqId,
        disposition: CandidateDisposition.Hired,
        applied_at: openedAt,
        hired_at: new Date(hiredAt.getTime() + i * 24 * 60 * 60 * 1000),
        offer_extended_at: new Date(hiredAt.getTime() - 5 * 24 * 60 * 60 * 1000),
        offer_accepted_at: new Date(hiredAt.getTime() - 3 * 24 * 60 * 60 * 1000),
      }));
    }
    return { reqs, candidates };
  }

  it('excludes reqs that closed before the window starts', () => {
    // Req opened and closed entirely before the selected window.
    const reqs = [makeReq({
      req_id: 'old-req',
      status: RequisitionStatus.Closed,
      opened_at: new Date('2025-01-01'),
      closed_at: new Date('2025-03-01'),
    })];
    const candidates = [makeCandidate({
      candidate_id: 'old-cand',
      req_id: 'old-req',
      disposition: CandidateDisposition.Hired,
      applied_at: new Date('2025-01-10'),
      hired_at: new Date('2025-02-20'),
      offer_extended_at: new Date('2025-02-10'),
      offer_accepted_at: new Date('2025-02-15'),
    })];

    const result = calculateVelocityMetrics(candidates, reqs, [], [], defaultFilters, DEFAULT_CONFIG.stageMapping);

    expect(result.reqDecay.totalReqs).toBe(0);
    expect(result.reqDecay.medianDaysToFill).toBeNull();
    expect(result.candidateDecay.totalOffers).toBe(0);
  });

  it('counts hires by hire date inside the window, and only those', () => {
    const openedAt = new Date('2025-11-01');
    const inWindow = buildHires(3, new Date('2026-01-10'), openedAt);
    const outOfWindow = buildHires(3, new Date('2026-06-01'), openedAt);
    // Re-key the out-of-window fixtures so ids stay unique
    outOfWindow.reqs.forEach((r, i) => { r.req_id = `late-req-${i}`; });
    outOfWindow.candidates.forEach((c, i) => {
      c.candidate_id = `late-cand-${i}`;
      c.req_id = `late-req-${i}`;
    });

    const reqs = [...inWindow.reqs, ...outOfWindow.reqs];
    const candidates = [...inWindow.candidates, ...outOfWindow.candidates];

    const windowed = calculateVelocityMetrics(candidates, reqs, [], [], defaultFilters, DEFAULT_CONFIG.stageMapping);
    const wideOpen = calculateVelocityMetrics(candidates, reqs, [], [], {
      ...defaultFilters,
      dateRange: { startDate: new Date('2025-01-01'), endDate: new Date('2026-12-31') },
    }, DEFAULT_CONFIG.stageMapping);

    // 3 hires land in the default window (Nov 2025 – Feb 2026), 6 in the wide one.
    expect(windowed.reqDecay.medianDaysToFill).not.toBeNull();
    expect(windowed.candidateDecay.totalOffers).toBe(3);
    expect(wideOpen.candidateDecay.totalOffers).toBe(6);
  });

  it('keeps a null median when no hire lands in the window', () => {
    // Hires exist, but all of them are after the window ends → null, never 0.
    const { reqs, candidates } = buildHires(4, new Date('2026-06-01'), new Date('2025-11-01'));

    const result = calculateVelocityMetrics(candidates, reqs, [], [], defaultFilters, DEFAULT_CONFIG.stageMapping);

    expect(result.reqDecay.medianDaysToFill).toBeNull();
    expect(result.candidateDecay.medianDaysToDecision).toBeNull();
  });

  it('omits decay buckets that have no data instead of plotting them as 0%', () => {
    // Every offer lands in the 0-14 day bucket, so only that bucket exists.
    const reqs: Requisition[] = [];
    const candidates: Candidate[] = [];
    for (let i = 0; i < 4; i++) {
      reqs.push(makeReq({ req_id: `req-${i}`, opened_at: new Date('2025-11-01') }));
      candidates.push(makeCandidate({
        candidate_id: `cand-${i}`,
        req_id: `req-${i}`,
        applied_at: new Date('2026-01-01'),
        offer_extended_at: new Date('2026-01-08'),
        offer_accepted_at: new Date('2026-01-09'),
        hired_at: new Date('2026-01-10'),
      }));
    }

    const result = calculateVelocityMetrics(candidates, reqs, [], [], defaultFilters, DEFAULT_CONFIG.stageMapping);

    expect(result.candidateDecay.dataPoints.length).toBe(1);
    expect(result.candidateDecay.dataPoints[0].bucket).toBe('0-14 days');
    expect(result.candidateDecay.dataPoints.every(dp => dp.count > 0)).toBe(true);
  });
});

// ===== STAGE ENTRY =====

describe('calculateVelocityMetrics — HM stage entries', () => {
  function buildCohort() {
    const reqs: Requisition[] = [];
    const candidates: Candidate[] = [];
    const events: Event[] = [];

    for (let i = 0; i < 12; i++) {
      const reqId = `req-${i}`;
      const candId = `cand-${i}`;
      reqs.push(makeReq({ req_id: reqId, opened_at: new Date('2025-11-01') }));
      candidates.push(makeCandidate({
        candidate_id: candId,
        req_id: reqId,
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2025-11-15'),
        hired_at: new Date(new Date('2025-12-01').getTime() + i * 5 * 24 * 60 * 60 * 1000),
        offer_extended_at: new Date('2025-11-25'),
        offer_accepted_at: new Date('2025-11-28'),
      }));

      // HM screen recorded the way an ATS pull records it: no STAGE_CHANGE,
      // just the interview and the feedback, each carrying to_stage HM_SCREEN.
      events.push(makeEvent({
        event_id: `evt-sched-${i}`,
        candidate_id: candId,
        req_id: reqId,
        event_type: EventType.INTERVIEW_SCHEDULED,
        to_stage: CanonicalStage.HM_SCREEN,
        event_at: new Date('2025-11-20'),
      }));
      events.push(makeEvent({
        event_id: `evt-fb-${i}`,
        candidate_id: candId,
        req_id: reqId,
        event_type: EventType.FEEDBACK_SUBMITTED,
        to_stage: CanonicalStage.HM_SCREEN,
        event_at: new Date('2025-11-21'),
      }));
    }

    return { reqs, candidates, events };
  }

  it('counts HM screens from INTERVIEW_SCHEDULED / FEEDBACK_SUBMITTED events, not only STAGE_CHANGE', () => {
    const { reqs, candidates, events } = buildCohort();

    const result = calculateVelocityMetrics(candidates, reqs, events, [], defaultFilters, DEFAULT_CONFIG.stageMapping);

    expect(result.cohortComparison).not.toBeNull();
    // One submittal per hire — each hired candidate entered HM_SCREEN once,
    // counted once even though two events carry that stage.
    expect(result.cohortComparison!.allHires.avgSubmittalsPerHire).toBe(1);
  });

  it('counts interviews for the hired cohort only, not every interview on the req', () => {
    const { reqs, candidates, events } = buildCohort();

    // A rejected candidate on the same req with two completed interviews.
    // Interviews per hire must not absorb them — different cohort.
    candidates.push(makeCandidate({
      candidate_id: 'cand-rejected',
      req_id: 'req-0',
      disposition: CandidateDisposition.Rejected,
      applied_at: new Date('2025-11-15'),
      hired_at: null,
      offer_extended_at: null,
      offer_accepted_at: null,
    }));
    for (let i = 0; i < 2; i++) {
      events.push(makeEvent({
        event_id: `evt-rej-int-${i}`,
        candidate_id: 'cand-rejected',
        req_id: 'req-0',
        event_type: EventType.INTERVIEW_COMPLETED,
        to_stage: CanonicalStage.ONSITE,
        event_at: new Date('2025-11-22'),
      }));
    }
    // One completed interview for each hired candidate.
    candidates
      .filter(c => c.disposition === CandidateDisposition.Hired)
      .forEach((c, i) => {
        events.push(makeEvent({
          event_id: `evt-hire-int-${i}`,
          candidate_id: c.candidate_id,
          req_id: c.req_id,
          event_type: EventType.INTERVIEW_COMPLETED,
          to_stage: CanonicalStage.ONSITE,
          event_at: new Date('2025-11-23'),
        }));
      });

    const result = calculateVelocityMetrics(candidates, reqs, events, [], defaultFilters, DEFAULT_CONFIG.stageMapping);

    expect(result.cohortComparison).not.toBeNull();
    // Exactly one interview per hire; the rejected candidate's two do not inflate it.
    expect(result.cohortComparison!.allHires.avgInterviewsPerHire).toBe(1);
  });
});

// ===== COHORT PROCESS METRICS =====

describe('calculateVelocityMetrics — cohort process metrics', () => {
  /**
   * 12 hires inside the default window, whose whole process (HM screen,
   * interviews) happened BEFORE the window starts — the normal case for a
   * 90-day window over a hire that took months.
   */
  function buildCohortWithEarlyProcess(opts: { withFeedback: boolean }) {
    const reqs: Requisition[] = [];
    const candidates: Candidate[] = [];
    const events: Event[] = [];

    for (let i = 0; i < 12; i++) {
      const reqId = `req-${i}`;
      const candId = `cand-${i}`;
      reqs.push(makeReq({ req_id: reqId, opened_at: new Date('2025-09-01') }));
      candidates.push(makeCandidate({
        candidate_id: candId,
        req_id: reqId,
        disposition: CandidateDisposition.Hired,
        applied_at: new Date('2025-09-05'),
        hired_at: new Date(new Date('2025-12-01').getTime() + i * 5 * 24 * 60 * 60 * 1000),
        offer_extended_at: new Date('2025-11-25'),
        offer_accepted_at: new Date('2025-11-28'),
      }));

      // Pre-window HM screen + interview for every hire
      events.push(makeEvent({
        event_id: `evt-hm-${i}`,
        candidate_id: candId,
        req_id: reqId,
        event_type: EventType.INTERVIEW_SCHEDULED,
        to_stage: CanonicalStage.HM_SCREEN,
        event_at: new Date('2025-09-20'),
      }));
      events.push(makeEvent({
        event_id: `evt-int-${i}`,
        candidate_id: candId,
        req_id: reqId,
        event_type: EventType.INTERVIEW_COMPLETED,
        to_stage: CanonicalStage.ONSITE,
        event_at: new Date('2025-09-21'),
      }));
      if (opts.withFeedback) {
        events.push(makeEvent({
          event_id: `evt-fb-${i}`,
          candidate_id: candId,
          req_id: reqId,
          event_type: EventType.FEEDBACK_SUBMITTED,
          to_stage: CanonicalStage.ONSITE,
          event_at: new Date('2025-09-22'),
        }));
      }
    }

    return { reqs, candidates, events };
  }

  it('keeps HM feedback latency null when no interview→feedback pair was observed', () => {
    const { reqs, candidates, events } = buildCohortWithEarlyProcess({ withFeedback: false });

    const result = calculateVelocityMetrics(candidates, reqs, events, [], defaultFilters, DEFAULT_CONFIG.stageMapping);

    expect(result.cohortComparison).not.toBeNull();
    // Never 0 hrs — 0 would read as "HMs answer instantly".
    expect(result.cohortComparison!.fastHires.avgHMLatency).toBeNull();
    expect(result.cohortComparison!.slowHires.avgHMLatency).toBeNull();
    expect(result.cohortComparison!.allHires.avgHMLatency).toBeNull();
    // With no comparison to draw, the factor row is suppressed entirely.
    expect(result.cohortComparison!.factors.some(f => f.factor === 'HM Feedback Latency')).toBe(false);
  });

  it('reports HM feedback latency when pairs exist inside the window', () => {
    const { reqs, candidates, events } = buildCohortWithEarlyProcess({ withFeedback: true });
    // Move the whole process inside the window so the pairs are observable.
    events.forEach(e => {
      if (e.event_type === EventType.INTERVIEW_COMPLETED) e.event_at = new Date('2025-12-10');
      if (e.event_type === EventType.FEEDBACK_SUBMITTED) e.event_at = new Date('2025-12-11');
    });

    const result = calculateVelocityMetrics(candidates, reqs, events, [], defaultFilters, DEFAULT_CONFIG.stageMapping);

    expect(result.cohortComparison!.allHires.avgHMLatency).toBe(24);
    expect(result.cohortComparison!.factors.some(f => f.factor === 'HM Feedback Latency')).toBe(true);
  });

  describe('steps that are not interviews (Ignore, or hosted "No scorecard")', () => {
    const decided = '2026-11-14T00:00:00.000Z';
    const lunchMeta = JSON.stringify({ interview_name: 'Candidate Lunch' });
    /** The pairs inside the window (24h), plus a later lunch sitting with its own card two days on. */
    function cohortWithLunch() {
      const built = buildCohortWithEarlyProcess({ withFeedback: true });
      built.events.forEach(e => {
        if (e.event_type === EventType.INTERVIEW_COMPLETED) e.event_at = new Date('2025-12-10');
        if (e.event_type === EventType.FEEDBACK_SUBMITTED) e.event_at = new Date('2025-12-11');
      });
      built.candidates.forEach(c => {
        built.events.push(makeEvent({ event_id: `evt-lunch-${c.candidate_id}`, candidate_id: c.candidate_id, req_id: c.req_id, event_type: EventType.INTERVIEW_COMPLETED, event_at: new Date('2025-12-12'), metadata_json: lunchMeta } as Partial<Event>));
        built.events.push(makeEvent({ event_id: `evt-lunch-fb-${c.candidate_id}`, candidate_id: c.candidate_id, req_id: c.req_id, event_type: EventType.FEEDBACK_SUBMITTED, event_at: new Date('2025-12-14'), metadata_json: lunchMeta } as Partial<Event>));
      });
      return built;
    }

    it('without a mapping, the lunch reads as an interview exactly as before', () => {
      const { reqs, candidates, events } = cohortWithLunch();
      const result = calculateVelocityMetrics(candidates, reqs, events, [], defaultFilters, DEFAULT_CONFIG.stageMapping, {});
      expect(result.cohortComparison!.allHires.avgHMLatency).toBe(48);
    });

    it.each([
      ['hosted', { 'candidate lunch': { milestone: 'ONSITE' as const, scorecard: false as const, decidedAt: decided } }],
      ['ignored', { 'candidate lunch': { milestone: 'ignore' as const, decidedAt: decided } }],
    ])('a %s step never enters the HM feedback latency', (_label, interviewSteps) => {
      const { reqs, candidates, events } = cohortWithLunch();
      const result = calculateVelocityMetrics(candidates, reqs, events, [], defaultFilters, DEFAULT_CONFIG.stageMapping, { interviewSteps });
      expect(result.cohortComparison!.allHires.avgHMLatency).toBe(24);
    });

    it('a mapping with no ignored or hosted step changes nothing', () => {
      const { reqs, candidates, events } = cohortWithLunch();
      const interviewSteps = { 'candidate lunch': { milestone: 'ONSITE' as const, decidedAt: decided } };
      const result = calculateVelocityMetrics(candidates, reqs, events, [], defaultFilters, DEFAULT_CONFIG.stageMapping, { interviewSteps });
      expect(result.cohortComparison!.allHires.avgHMLatency).toBe(48);
    });
  });

  it('suppresses the latency factor when only one cohort has pairs in the window', () => {
    // REGRESSION: the fast quartile's interviews happened before the window, the
    // slow quartile's inside it. The old code averaged the fast side to 0 and
    // rendered "fast 0 hrs vs slow 24 hrs — high impact", i.e. an unmeasured
    // cohort presented as the fastest possible HMs.
    const { reqs, candidates, events } = buildCohortWithEarlyProcess({ withFeedback: true });
    // TTF rises with the index, so 0-2 are the fast quartile and 9-11 the slow one.
    events.forEach(e => {
      const idx = Number(e.candidate_id.replace('cand-', ''));
      if (idx < 9) return; // fast/middle keep their pre-window timestamps
      if (e.event_type === EventType.INTERVIEW_COMPLETED) e.event_at = new Date('2025-12-10');
      if (e.event_type === EventType.FEEDBACK_SUBMITTED) e.event_at = new Date('2025-12-11');
    });

    const result = calculateVelocityMetrics(candidates, reqs, events, [], defaultFilters, DEFAULT_CONFIG.stageMapping);

    expect(result.cohortComparison!.fastHires.avgHMLatency).toBeNull();
    expect(result.cohortComparison!.slowHires.avgHMLatency).toBe(24);
    expect(result.cohortComparison!.factors.some(f => f.factor === 'HM Feedback Latency')).toBe(false);
  });

  it('per-hire ratios follow the cohort process, not the width of the date window', () => {
    const { reqs, candidates, events } = buildCohortWithEarlyProcess({ withFeedback: false });

    const narrow = calculateVelocityMetrics(candidates, reqs, events, [], defaultFilters, DEFAULT_CONFIG.stageMapping);
    const wide = calculateVelocityMetrics(candidates, reqs, events, [], {
      ...defaultFilters,
      dateRange: { startDate: new Date('2025-01-01'), endDate: new Date('2026-12-31') },
    }, DEFAULT_CONFIG.stageMapping);

    // The whole process happened before the narrow window opened; both ratios
    // must still count it, and must be identical under both windows.
    expect(narrow.cohortComparison!.allHires.avgInterviewsPerHire).toBe(1);
    expect(narrow.cohortComparison!.allHires.avgSubmittalsPerHire).toBe(1);
    expect(wide.cohortComparison!.allHires.avgInterviewsPerHire)
      .toBe(narrow.cohortComparison!.allHires.avgInterviewsPerHire);
    expect(wide.cohortComparison!.allHires.avgSubmittalsPerHire)
      .toBe(narrow.cohortComparison!.allHires.avgSubmittalsPerHire);
  });
});

// ===== EVIDENCE IDS =====

describe('calculateVelocityMetrics — evidence ids', () => {
  function buildHires(count: number, hiredAt: Date, openedAt: Date) {
    const reqs: Requisition[] = [];
    const candidates: Candidate[] = [];
    for (let i = 0; i < count; i++) {
      const reqId = `req-${i}`;
      reqs.push(makeReq({ req_id: reqId, opened_at: openedAt, closed_at: null }));
      candidates.push(makeCandidate({
        candidate_id: `cand-${i}`,
        req_id: reqId,
        disposition: CandidateDisposition.Hired,
        applied_at: openedAt,
        hired_at: new Date(hiredAt.getTime() + i * 24 * 60 * 60 * 1000),
        offer_extended_at: new Date(hiredAt.getTime() - 5 * 24 * 60 * 60 * 1000),
        // Every other hire has no acceptance date. A hire is still a decided,
        // accepted offer (offerOutcomeOf, the rule every surface reads).
        offer_accepted_at: i % 2 === 0 ? new Date(hiredAt.getTime() - 3 * 24 * 60 * 60 * 1000) : null,
      }));
    }
    return { reqs, candidates };
  }

  it('carries the offers, hires and requisitions behind every count', () => {
    const { reqs, candidates } = buildHires(4, new Date('2026-01-10'), new Date('2025-11-01'));
    const result = calculateVelocityMetrics(candidates, reqs, [], [], defaultFilters, DEFAULT_CONFIG.stageMapping);
    const ids = candidates.map(c => c.candidate_id).sort();

    expect([...result.candidateDecay.offerCandidateIds].sort()).toEqual(ids);
    // Hires with no acceptance date were once read as "not accepted".
    expect([...result.candidateDecay.acceptedCandidateIds].sort()).toEqual(ids);
    expect(result.candidateDecay.acceptedCandidateIds).toHaveLength(result.candidateDecay.totalAccepted);
    for (const dp of result.candidateDecay.dataPoints) {
      expect(dp.candidateIds).toHaveLength(dp.count);
      expect(dp.acceptedCandidateIds).toHaveLength(Math.round(dp.rate * dp.count));
    }

    expect([...result.reqDecay.ttfCandidateIds].sort()).toEqual(ids);
    expect(result.reqDecay.reqIds).toHaveLength(result.reqDecay.totalReqs);
    expect(result.reqDecay.filledReqIds).toHaveLength(result.reqDecay.totalFilled);
    for (const dp of result.reqDecay.dataPoints) {
      expect(dp.reqIds).toHaveLength(dp.count);
      expect(dp.filledReqIds).toHaveLength(Math.round(dp.rate * dp.count));
    }
  });

  it('leaves a hire with no requisition open date out of the time-to-fill rows', () => {
    const { reqs, candidates } = buildHires(2, new Date('2026-01-10'), new Date('2025-11-01'));
    reqs[1].opened_at = null;
    const result = calculateVelocityMetrics(candidates, reqs, [], [], defaultFilters, DEFAULT_CONFIG.stageMapping);
    expect(result.reqDecay.ttfCandidateIds).toEqual(['cand-0']);
    // The tile says "1 of 2 hires measured": the unmeasured hire is still counted.
    expect(result.reqDecay.ttfHiresInRange).toBe(2);
  });

  it('carries each cohort\'s requisitions and the hires on them', () => {
    const { reqs, candidates } = buildHires(12, new Date('2026-01-10'), new Date('2025-11-01'));
    const result = calculateVelocityMetrics(candidates, reqs, [], [], defaultFilters, DEFAULT_CONFIG.stageMapping);
    const cohort = result.cohortComparison;
    expect(cohort).not.toBeNull();
    if (!cohort) return;
    for (const stats of [cohort.fastHires, cohort.slowHires, cohort.allHires]) {
      expect(stats.reqIds).toHaveLength(stats.count);
      const reqSet = new Set(stats.reqIds);
      expect(stats.hiredCandidateIds.length).toBeGreaterThan(0);
      for (const id of stats.hiredCandidateIds) {
        expect(reqSet.has(candidates.find(c => c.candidate_id === id)!.req_id)).toBe(true);
      }
    }
    // The fastest quartile is the earliest-hired reqs in this fixture.
    expect(cohort.fastHires.reqIds).toEqual(['req-0', 'req-1', 'req-2']);
  });
});

// ===== OFFER POPULATION AND OUTCOMES =====

describe('calculateVelocityMetrics — offers', () => {
  const d = (iso: string) => new Date(iso);
  const offer = (id: string, extra: Partial<Candidate> = {}) => makeCandidate({
    candidate_id: id,
    req_id: 'req-open',
    disposition: CandidateDisposition.Active,
    current_stage: CanonicalStage.OFFER,
    applied_at: d('2025-11-15'),
    hired_at: null,
    offer_extended_at: d('2026-01-10'),
    offer_accepted_at: null,
    ...extra,
  });

  it('counts every offer extended in the window, splits it by offerOutcomeOf, and rates accepted over decided', () => {
    const reqs = [
      makeReq({ req_id: 'req-open' }),
      // Closed before the window opened: its offers in the window still count,
      // as they do on the Offers page and the Overview.
      makeReq({ req_id: 'req-closed-early', status: RequisitionStatus.Closed, opened_at: d('2025-06-01'), closed_at: d('2025-10-01') }),
    ];
    const candidates = [
      offer('accepted', { offer_accepted_at: d('2026-01-12') }),
      offer('hire-no-accept-date', { disposition: CandidateDisposition.Hired, hired_at: d('2026-01-20') }),
      offer('on-closed-req', { req_id: 'req-closed-early', offer_accepted_at: d('2026-01-12') }),
      offer('no-applied-date', { applied_at: null, offer_accepted_at: d('2026-01-12') }),
      offer('declined', { offer_declined_at: d('2026-01-14') }),
      offer('withdrew-after-offer', { disposition: CandidateDisposition.Withdrawn, withdrawn_at: d('2026-01-15') }),
      offer('pending'),
      offer('rejected-with-offer-out', { disposition: CandidateDisposition.Rejected }),
      offer('outside-window', { offer_extended_at: d('2025-06-01'), offer_accepted_at: d('2025-06-03') }),
    ];

    const { candidateDecay: cd } = calculateVelocityMetrics(candidates, reqs, [], [], defaultFilters, DEFAULT_CONFIG.stageMapping);

    expect(cd.totalOffers).toBe(8);
    expect([...cd.acceptedCandidateIds].sort()).toEqual(['accepted', 'hire-no-accept-date', 'no-applied-date', 'on-closed-req']);
    expect([...cd.declinedCandidateIds].sort()).toEqual(['declined', 'withdrew-after-offer']);
    expect(cd.pendingCandidateIds).toEqual(['pending']);
    expect(cd.closedCandidateIds).toEqual(['rejected-with-offer-out']);
    expect(cd.totalAccepted + cd.totalDeclined + cd.totalPending + cd.totalClosed).toBe(cd.totalOffers);
    // Pending and closed offers are in neither half of the rate.
    expect(cd.overallAcceptanceRate).toBeCloseTo(4 / 6);
    // The decay buckets hold decided offers with a measurable time in process.
    expect(cd.decaySampleSize).toBe(5);
    expect(cd.dataPoints.reduce((n, dp) => n + dp.count, 0)).toBe(cd.decaySampleSize);
  });

  it('has no accept rate while nothing is decided', () => {
    const { candidateDecay: cd } = calculateVelocityMetrics(
      [offer('pending'), offer('closed', { disposition: CandidateDisposition.Rejected })],
      [makeReq({ req_id: 'req-open' })], [], [], defaultFilters, DEFAULT_CONFIG.stageMapping);
    expect(cd.totalOffers).toBe(2);
    expect(cd.overallAcceptanceRate).toBeNull();
  });

  it('reads the recruiter filter as the recruiter the offer is credited to, not the req owner', () => {
    const reqs = [makeReq({ req_id: 'req-open', recruiter_id: 'rec-1' })];
    const candidates = [offer('credited-to-rec-2', { credited_to_id: 'rec-2', offer_accepted_at: d('2026-01-12') } as Partial<Candidate>)];
    const forRec2 = calculateVelocityMetrics(candidates, reqs, [], [], { ...defaultFilters, recruiterIds: ['rec-2'] }, DEFAULT_CONFIG.stageMapping);
    const forRec1 = calculateVelocityMetrics(candidates, reqs, [], [], { ...defaultFilters, recruiterIds: ['rec-1'] }, DEFAULT_CONFIG.stageMapping);
    expect(forRec2.candidateDecay.totalOffers).toBe(1);
    expect(forRec1.candidateDecay.totalOffers).toBe(0);
  });
});

// ===== FAST VS SLOW: TIME TO HIRE AND INTERVIEWS PER HIRE =====

describe('calculateVelocityMetrics — fast vs slow cohorts', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const applied = new Date('2025-11-15');
  /** One hire per req, the time to hire rising with the index. */
  function hires(count: number) {
    const reqs: Requisition[] = [];
    const candidates: Candidate[] = [];
    for (let i = 0; i < count; i++) {
      reqs.push(makeReq({ req_id: `req-${i}` }));
      candidates.push(makeCandidate({
        candidate_id: `cand-${i}`,
        req_id: `req-${i}`,
        applied_at: applied,
        hired_at: new Date(applied.getTime() + (20 + i * 5) * DAY),
      }));
    }
    return { reqs, candidates };
  }
  const interview = (candidateId: string, reqId: string, type: EventType, toStage: string | null, at: Date, meta?: Record<string, unknown>) => makeEvent({
    event_id: `${candidateId}-${type}-${at.getTime()}-${toStage}`,
    candidate_id: candidateId,
    req_id: reqId,
    event_type: type,
    to_stage: toStage,
    event_at: at,
    metadata_json: meta ? JSON.stringify(meta) : null,
  } as Partial<Event>);

  it('ranks requisitions by time to hire and names the factor so; a cohort counts reqs, and carries its hires', () => {
    const { reqs, candidates } = hires(12);
    // A second, slower hire on the fastest req: the req is still ranked by its fastest hire.
    candidates.push(makeCandidate({ candidate_id: 'cand-0b', req_id: 'req-0', applied_at: applied, hired_at: new Date(applied.getTime() + 60 * DAY) }));
    const cohort = calculateVelocityMetrics(candidates, reqs, [], [], defaultFilters, DEFAULT_CONFIG.stageMapping).cohortComparison!;

    expect(cohort.factors.map(f => f.factor)).toContain('Avg Time to Hire');
    expect(cohort.factors.map(f => f.factor)).not.toContain('Avg Time to Fill');
    expect(cohort.fastHires.count).toBe(3);
    expect(cohort.fastHires.reqIds).toEqual(['req-0', 'req-1', 'req-2']);
    expect([...cohort.fastHires.hiredCandidateIds].sort()).toEqual(['cand-0', 'cand-0b', 'cand-1', 'cand-2']);
    // Days from application to hire, fastest hire per req: 20, 25, 30.
    expect(cohort.fastHires.avgTimeToFill).toBe(25);
  });

  it('leaves out a hire whose dates run backwards instead of reading it as the fastest', () => {
    const { reqs, candidates } = hires(12);
    // Hired inside the window, applied 10 days later.
    candidates[0].hired_at = new Date('2025-11-20');
    candidates[0].applied_at = new Date('2025-11-30');
    const cohort = calculateVelocityMetrics(candidates, reqs, [], [], defaultFilters, DEFAULT_CONFIG.stageMapping).cohortComparison!;

    expect(cohort.fastHires.reqIds).not.toContain('req-0');
    for (const stats of [cohort.fastHires, cohort.slowHires, cohort.allHires]) {
      expect(stats.avgTimeToFill).toBeGreaterThanOrEqual(0);
    }
  });

  it('counts held interviews by the calendar rule, over the hires that have interview records', () => {
    const { reqs, candidates } = hires(10);
    const events: Event[] = [];
    const slot = new Date('2025-12-01T15:00:00Z');
    // cand-0 (the fastest req): a completed screen, a completed onsite, and a
    // booked HM screen that is held because a scorecard was filed against it.
    events.push(interview('cand-0', 'req-0', EventType.SCREEN_COMPLETED, null, new Date('2025-11-20')));
    events.push(interview('cand-0', 'req-0', EventType.INTERVIEW_COMPLETED, CanonicalStage.ONSITE, new Date('2025-11-28')));
    events.push(interview('cand-0', 'req-0', EventType.INTERVIEW_SCHEDULED, CanonicalStage.HM_SCREEN, slot, { interviewer_ids: ['int-1'] }));
    events.push(interview('cand-0', 'req-0', EventType.FEEDBACK_SUBMITTED, CanonicalStage.HM_SCREEN, new Date(slot.getTime() + 2 * 60 * 60 * 1000), { interviewer_id: 'int-1' }));
    // cand-1 (also fast): a booked slot nobody filed a scorecard for: a record, not held.
    events.push(interview('cand-1', 'req-1', EventType.INTERVIEW_SCHEDULED, CanonicalStage.ONSITE, new Date('2025-11-25'), { interviewer_ids: ['int-2'] }));
    // Every other hire has no interview record at all.

    const cohort = calculateVelocityMetrics(candidates, reqs, events, [], defaultFilters, DEFAULT_CONFIG.stageMapping).cohortComparison!;

    // 3 held interviews over the 2 hires with records; the 8 hires with none are unknown, not 0.
    expect(cohort.allHires.hiresWithInterviewRecords).toBe(2);
    expect(cohort.allHires.avgInterviewsPerHire).toBe(1.5);
    expect(cohort.fastHires.avgInterviewsPerHire).toBe(1.5);
    // The slow cohort has no interview record: no average, never 0.
    expect(cohort.slowHires.hiresWithInterviewRecords).toBe(0);
    expect(cohort.slowHires.avgInterviewsPerHire).toBeNull();
    // With one side unmeasured there is nothing to compare: the row is suppressed.
    expect(cohort.factors.some(f => f.factor === 'Interviews per Hire')).toBe(false);
  });

  it('counts an interview recorded by scorecard alone while the organization counts them, and not when it turns them off', () => {
    const { reqs, candidates } = hires(10);
    const events: Event[] = [];
    // cand-0: one completed screen, and a scorecard for an onsite nobody booked, dated by the day the card names.
    events.push(interview('cand-0', 'req-0', EventType.SCREEN_COMPLETED, null, new Date('2025-11-20')));
    events.push(interview('cand-0', 'req-0', EventType.FEEDBACK_SUBMITTED, CanonicalStage.ONSITE, new Date('2025-11-28T22:00:00Z'), { interviewer_id: 'int-1', gh_interview_id: 55, interviewed_at: '2025-11-28T19:00:00Z' }));

    const on = calculateVelocityMetrics(candidates, reqs, events, [], defaultFilters, DEFAULT_CONFIG.stageMapping).cohortComparison!;
    expect(on.allHires.hiresWithInterviewRecords).toBe(1);
    expect(on.allHires.avgInterviewsPerHire).toBe(2);
    const explicit = calculateVelocityMetrics(candidates, reqs, events, [], defaultFilters, DEFAULT_CONFIG.stageMapping, { countScorecardOnly: true }).cohortComparison!;
    expect(explicit.allHires.avgInterviewsPerHire).toBe(2);
    const off = calculateVelocityMetrics(candidates, reqs, events, [], defaultFilters, DEFAULT_CONFIG.stageMapping, { countScorecardOnly: false }).cohortComparison!;
    expect(off.allHires.hiresWithInterviewRecords).toBe(1);
    expect(off.allHires.avgInterviewsPerHire).toBe(1);
  });

  it('shows how much of each cohort the interview average covers, and never prints a small average as 0.0', () => {
    const { reqs, candidates } = hires(12);
    // 21 more hires on the fastest req (it keeps its fastest hire), so the fast
    // cohort holds 24 hires; every one has a booked slot nobody held, and one
    // also has a completed interview: 1 held interview over 24 hires.
    for (let i = 0; i < 21; i++) {
      candidates.push(makeCandidate({ candidate_id: `extra-${i}`, req_id: 'req-0', applied_at: applied, hired_at: new Date(applied.getTime() + 70 * DAY) }));
    }
    const events: Event[] = [];
    for (const c of candidates.filter(x => ['req-0', 'req-1', 'req-2'].includes(x.req_id))) {
      events.push(interview(c.candidate_id, c.req_id, EventType.INTERVIEW_SCHEDULED, CanonicalStage.ONSITE, new Date('2025-11-25'), { interviewer_ids: ['int-9'] }));
    }
    events.push(interview('cand-0', 'req-0', EventType.INTERVIEW_COMPLETED, CanonicalStage.ONSITE, new Date('2025-11-26')));
    // The slow cohort (req-9..11), and one hire outside it with no record.
    for (const i of [9, 10, 11]) {
      events.push(interview(`cand-${i}`, `req-${i}`, EventType.INTERVIEW_COMPLETED, CanonicalStage.ONSITE, new Date('2025-11-26')));
      events.push(interview(`cand-${i}`, `req-${i}`, EventType.INTERVIEW_COMPLETED, CanonicalStage.FINAL, new Date('2025-11-27')));
    }
    candidates.push(makeCandidate({ candidate_id: 'cand-11b', req_id: 'req-11', applied_at: applied, hired_at: new Date(applied.getTime() + 90 * DAY) }));

    const cohort = calculateVelocityMetrics(candidates, reqs, events, [], defaultFilters, DEFAULT_CONFIG.stageMapping).cohortComparison!;
    const row = cohort.factors.find(f => f.factor === 'Interviews per Hire')!;

    expect(cohort.fastHires.hiredCandidateIds).toHaveLength(24);
    expect(cohort.fastHires.avgInterviewsPerHire).toBeCloseTo(1 / 24);
    expect(row.fastHiresValue).toBe('0.04');
    expect(row.slowHiresValue).toBe('2.0');
    expect(row.fastCoverage).toBe('24 of 24 hires with interview records');
    expect(row.slowCoverage).toBe('3 of 4 hires with interview records');
  });
});

describe('requisition fill rate', () => {
  it('counts a hired open req as filled and a req closed without a hire as not filled', () => {
    const closed = new Date('2026-01-20');
    const reqs = [
      makeReq({ req_id: 'hired-open', status: RequisitionStatus.Open }),
      makeReq({ req_id: 'closed-no-hire', status: RequisitionStatus.Closed, closed_at: closed }),
      makeReq({ req_id: 'closed-unfilled', status: RequisitionStatus.Closed, closed_at: closed, inferred_status: 'closed_unfilled' }),
      makeReq({ req_id: 'closed-filled', status: RequisitionStatus.Closed, closed_at: closed, inferred_status: 'closed_filled' }),
    ];
    const candidates = [makeCandidate({ candidate_id: 'h1', req_id: 'hired-open' })];
    const { reqDecay } = calculateVelocityMetrics(candidates, reqs, [], [], defaultFilters, DEFAULT_CONFIG.stageMapping);
    expect([...(reqDecay.filledReqIds ?? [])].sort()).toEqual(['closed-filled', 'hired-open']);
    expect(reqDecay.totalReqs).toBe(4);
  });
});
