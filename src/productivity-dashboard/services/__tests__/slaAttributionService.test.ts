// Unit tests for SLA Attribution Service

import {
  buildStageDwellPeriods,
  handleRegression,
  computeDwellHours,
  checkSlaBreach,
  attributeDelay,
  checkCoverageSufficiency,
  computeStageDwellMetrics,
  computeStageDwellMetricsFromEvents,
  computeStageBottlenecks,
  checkEventCoverageSufficiency,
  summarizeDwellMetrics,
  reqOpenDuringWindow,
  isStageRegression,
} from '../slaAttributionService';
import {
  DEFAULT_SLA_POLICIES,
  SLA_THRESHOLDS,
} from '../../types/slaTypes';
import {
  Candidate,
  CandidateDisposition,
  CandidateSource,
  Event,
  EventType,
} from '../../types/entities';
import { StageMappingConfig } from '../../types/config';
import {
  mockEvents,
  mockRequisitions,
  mockRequisitionsNoOwner,
  mockUsers,
  createRequisitionMap,
  createUserMap,
  day,
  mockSnapshot,
  mockEvent,
} from '../__fixtures__/slaFixtures';
import { measureBottleneckDwell } from '../bottleneckDwell';

// Dwell is elapsed time, held against SLA targets set in hours: a stay across
// the night the clocks go back lasts an hour longer than its calendar days
// times 24. Stays whose dwell is asserted in hours are therefore built in
// elapsed time back from AS_OF, so elapsedDays(-10) is 240 hours before it on
// any date in any time zone. day() stays for calendar dates (snapshot dates).
const HOUR_MS = 60 * 60 * 1000;
const AS_OF = day(0);
const elapsedDays = (offset: number) => new Date(AS_OF.getTime() + offset * 24 * HOUR_MS);

describe('SLA Attribution Service', () => {
  describe('buildStageDwellPeriods', () => {
    it('builds dwell periods from consecutive stage changes', () => {
      const events = [
        mockEvent({
          id: 'e1',
          event_type: 'CANDIDATE_APPEARED',
          candidate_id: 'cand1',
          req_id: 'req1',
          to_canonical: 'APPLIED',
          event_at: day(0),
        }),
        mockEvent({
          id: 'e2',
          event_type: 'STAGE_CHANGE',
          candidate_id: 'cand1',
          req_id: 'req1',
          from_canonical: 'APPLIED',
          to_canonical: 'SCREEN',
          event_at: day(1),
        }),
        mockEvent({
          id: 'e3',
          event_type: 'STAGE_CHANGE',
          candidate_id: 'cand1',
          req_id: 'req1',
          from_canonical: 'SCREEN',
          to_canonical: 'HM_SCREEN',
          event_at: day(3),
        }),
      ];

      const periods = buildStageDwellPeriods(events, 'cand1', 'req1');

      expect(periods).toHaveLength(3);
      expect(periods[0].stage_key).toBe('APPLIED');
      expect(periods[1].stage_key).toBe('SCREEN');
      expect(periods[2].stage_key).toBe('HM_SCREEN');
    });

    it('handles ongoing dwell (no exit event)', () => {
      const events = [
        mockEvent({
          id: 'e1',
          event_type: 'STAGE_CHANGE',
          candidate_id: 'cand1',
          req_id: 'req1',
          to_canonical: 'HM_SCREEN',
          event_at: day(-2),
        }),
      ];

      const periods = buildStageDwellPeriods(events, 'cand1', 'req1');

      expect(periods).toHaveLength(1);
      expect(periods[0].exited_at).toBeNull();
    });

    it('filters out events for other candidates', () => {
      const events = [
        mockEvent({
          id: 'e1',
          event_type: 'CANDIDATE_APPEARED',
          candidate_id: 'cand1',
          req_id: 'req1',
          to_canonical: 'APPLIED',
          event_at: day(0),
        }),
        mockEvent({
          id: 'e2',
          event_type: 'CANDIDATE_APPEARED',
          candidate_id: 'cand2',
          req_id: 'req1',
          to_canonical: 'SCREEN',
          event_at: day(0),
        }),
      ];

      const periods = buildStageDwellPeriods(events, 'cand1', 'req1');

      expect(periods).toHaveLength(1);
      expect(periods[0].stage_key).toBe('APPLIED');
    });
  });

  describe('handleRegression', () => {
    it('detects backward stage movement', () => {
      const events = [
        mockEvent({
          id: 'e1',
          event_type: 'CANDIDATE_APPEARED',
          candidate_id: 'cand1',
          req_id: 'req1',
          to_canonical: 'SCREEN',
          event_at: day(0),
        }),
        mockEvent({
          id: 'e2',
          event_type: 'STAGE_CHANGE',
          candidate_id: 'cand1',
          req_id: 'req1',
          from_canonical: 'SCREEN',
          to_canonical: 'HM_SCREEN',
          event_at: day(1),
        }),
        mockEvent({
          id: 'e3',
          event_type: 'STAGE_REGRESSION',
          candidate_id: 'cand1',
          req_id: 'req1',
          from_canonical: 'HM_SCREEN',
          to_canonical: 'SCREEN',
          event_at: day(2),
        }),
        mockEvent({
          id: 'e4',
          event_type: 'STAGE_CHANGE',
          candidate_id: 'cand1',
          req_id: 'req1',
          from_canonical: 'SCREEN',
          to_canonical: 'HM_SCREEN',
          event_at: day(3),
        }),
      ];

      const periods = handleRegression(events, 'cand1', 'req1');

      // Should have: SCREEN (1st visit), HM_SCREEN (1st), SCREEN (2nd), HM_SCREEN (2nd)
      expect(periods.length).toBeGreaterThanOrEqual(3);

      // Find the re-entry to SCREEN
      const screenReentry = periods.find(
        (p) => p.stage_key === 'SCREEN' && p.is_reentry
      );
      expect(screenReentry).toBeDefined();
      expect(screenReentry?.visit_number).toBe(2);
    });

    it('does not count terminal stage as regression', () => {
      expect(isStageRegression('OFFER', 'REJECTED')).toBe(false);
      expect(isStageRegression('OFFER', 'WITHDRAWN')).toBe(false);
      expect(isStageRegression('OFFER', 'HIRED')).toBe(false);
    });

    it('correctly identifies forward progression', () => {
      expect(isStageRegression('APPLIED', 'SCREEN')).toBe(false);
      expect(isStageRegression('SCREEN', 'HM_SCREEN')).toBe(false);
      expect(isStageRegression('HM_SCREEN', 'ONSITE')).toBe(false);
    });

    it('correctly identifies backward regression', () => {
      expect(isStageRegression('HM_SCREEN', 'SCREEN')).toBe(true);
      expect(isStageRegression('ONSITE', 'HM_SCREEN')).toBe(true);
      expect(isStageRegression('OFFER', 'FINAL')).toBe(true);
    });
  });

  describe('computeDwellHours', () => {
    it('computes hours between enter and exit', () => {
      const period = {
        stage_key: 'SCREEN',
        entered_at: AS_OF,
        exited_at: elapsedDays(1),
        enter_event_id: 'e1',
        exit_event_id: 'e2',
      };

      const hours = computeDwellHours(period, AS_OF);

      expect(hours).toBeCloseTo(24, 0);
    });

    it('computes hours to asOfDate when no exit', () => {
      const period = {
        stage_key: 'SCREEN',
        entered_at: elapsedDays(-2),
        exited_at: null,
        enter_event_id: 'e1',
        exit_event_id: null,
      };

      const hours = computeDwellHours(period, AS_OF);

      expect(hours).toBeCloseTo(48, 0); // entered 48 hours before AS_OF
    });
  });

  describe('checkSlaBreach', () => {
    it('returns no breach when under SLA', () => {
      const result = checkSlaBreach(24, 'SCREEN', DEFAULT_SLA_POLICIES);

      expect(result.breached).toBe(false);
      expect(result.breachHours).toBe(0);
      expect(result.policy?.sla_hours).toBe(48);
    });

    it('returns breach when over SLA', () => {
      const result = checkSlaBreach(96, 'HM_SCREEN', DEFAULT_SLA_POLICIES);

      expect(result.breached).toBe(true);
      expect(result.breachHours).toBe(24); // 96 - 72 = 24
      expect(result.policy?.sla_hours).toBe(72);
    });

    it('returns no breach for stages without policy', () => {
      const result = checkSlaBreach(1000, 'UNKNOWN_STAGE', DEFAULT_SLA_POLICIES);

      expect(result.breached).toBe(false);
      expect(result.policy).toBeNull();
    });
  });

  describe('attributeDelay', () => {
    const reqMap = createRequisitionMap(mockRequisitions);
    const userMap = createUserMap(mockUsers);

    it('attributes HM_SCREEN to HM with high confidence when HM assigned', () => {
      const result = attributeDelay('HM_SCREEN', 'req1', reqMap, userMap);

      expect(result.owner_type).toBe('HM');
      expect(result.owner_id).toBe('hm1');
      expect(result.owner_name).toBe('John Smith');
      expect(result.confidence).toBe('high');
    });

    it('attributes SCREEN to RECRUITER with high confidence when recruiter assigned', () => {
      const result = attributeDelay('SCREEN', 'req1', reqMap, userMap);

      expect(result.owner_type).toBe('RECRUITER');
      expect(result.owner_id).toBe('rec1');
      expect(result.owner_name).toBe('Jane Doe');
      expect(result.confidence).toBe('high');
    });

    it('returns UNKNOWN with low confidence when no owner assigned', () => {
      const noOwnerMap = createRequisitionMap(mockRequisitionsNoOwner);
      const result = attributeDelay('HM_SCREEN', 'req_no_hm', noOwnerMap, userMap);

      expect(result.owner_type).toBe('UNKNOWN');
      expect(result.owner_id).toBeNull();
      expect(result.confidence).toBe('medium'); // Has policy but no owner
    });

    it('returns UNKNOWN for unknown req', () => {
      const result = attributeDelay('HM_SCREEN', 'unknown_req', reqMap, userMap);

      expect(result.owner_type).toBe('UNKNOWN');
      expect(result.owner_id).toBeNull();
    });
  });

  describe('checkCoverageSufficiency', () => {
    it('returns insufficient when no snapshots', () => {
      const coverage = checkCoverageSufficiency([], {
        start: day(-30),
        end: day(0),
      });

      expect(coverage.is_sufficient).toBe(false);
      expect(coverage.snapshot_count).toBe(0);
      expect(coverage.insufficiency_reasons).toContain('No snapshots found in date range');
    });

    it('returns insufficient when only 1 snapshot', () => {
      const coverage = checkCoverageSufficiency([mockSnapshot()], {
        start: day(-30),
        end: day(0),
      });

      expect(coverage.is_sufficient).toBe(false);
      expect(coverage.insufficiency_reasons.some(r => r.includes('at least 2 snapshots'))).toBe(true);
    });

    it('returns sufficient with adequate snapshots and day span', () => {
      // Snapshots 2-3 days apart over 8 calendar days (4 snapshots / 8 days = 50% coverage).
      // Counted as 9 days across the night the clocks went back, this fell to 44%.
      const snapshots = [
        mockSnapshot({ snapshot_date: day(-8), events_generated: 10 }),
        mockSnapshot({ snapshot_date: day(-6), events_generated: 15 }),
        mockSnapshot({ snapshot_date: day(-3), events_generated: 12 }),
        mockSnapshot({ snapshot_date: day(0), events_generated: 8 }),
      ];

      const coverage = checkCoverageSufficiency(snapshots, {
        start: day(-10),
        end: day(0),
      });

      expect(coverage.is_sufficient).toBe(true);
      expect(coverage.snapshot_count).toBe(4);
      expect(coverage.event_count).toBe(45);
      expect(coverage.insufficiency_reasons).toHaveLength(0);
    });

    it('calculates day span correctly', () => {
      // Oct 22 to Nov 1, 2026: ten calendar days, though 241 hours where the
      // clocks went back on Nov 1 (the demo data's local snapshot dates).
      const snapshots = [
        mockSnapshot({ snapshot_date: day(-10) }),
        mockSnapshot({ snapshot_date: day(-5) }),
        mockSnapshot({ snapshot_date: day(0) }),
      ];

      const coverage = checkCoverageSufficiency(snapshots, {
        start: day(-30),
        end: day(0),
      });

      expect(coverage.day_span).toBe(10);
      expect(coverage.avg_gap_days).toBe(5);
    });

    it('counts the span of snapshot dates read back from the database in calendar days', () => {
      // snapshotService reads the DATE column with new Date('YYYY-MM-DD'): UTC midnight.
      const snapshots = [
        mockSnapshot({ snapshot_date: new Date('2026-10-22') }),
        mockSnapshot({ snapshot_date: new Date('2026-11-01') }),
      ];

      const coverage = checkCoverageSufficiency(snapshots, {
        start: new Date('2026-10-01'),
        end: new Date('2026-11-01'),
      });

      expect(coverage.day_span).toBe(10);
    });
  });

  describe('computeStageDwellMetrics', () => {
    it('computes metrics for all candidates', () => {
      const reqMap = createRequisitionMap(mockRequisitions);
      const userMap = createUserMap(mockUsers);

      const metrics = computeStageDwellMetrics(
        mockEvents,
        reqMap,
        userMap,
        DEFAULT_SLA_POLICIES,
        AS_OF
      );

      // Should have metrics for multiple candidates
      expect(metrics.length).toBeGreaterThan(0);

      // Check that we have metrics for both cand1 and cand2
      const cand1Metrics = metrics.filter((m) => m.candidate_id === 'cand1');
      const cand2Metrics = metrics.filter((m) => m.candidate_id === 'cand2');

      expect(cand1Metrics.length).toBeGreaterThan(0);
      expect(cand2Metrics.length).toBeGreaterThan(0);
    });

    it('includes attribution data in metrics', () => {
      const reqMap = createRequisitionMap(mockRequisitions);
      const userMap = createUserMap(mockUsers);

      const metrics = computeStageDwellMetrics(
        mockEvents,
        reqMap,
        userMap,
        DEFAULT_SLA_POLICIES,
        AS_OF
      );

      const hmScreenMetric = metrics.find(
        (m) => m.stage_key === 'HM_SCREEN' && m.candidate_id === 'cand1'
      );

      expect(hmScreenMetric).toBeDefined();
      expect(hmScreenMetric?.attribution_owner_type).toBe('HM');
      expect(hmScreenMetric?.attribution_owner_name).toBe('John Smith');
    });
  });

  describe('computeStageBottlenecks', () => {
    it('returns empty array when no metrics meet threshold', () => {
      const bottlenecks = computeStageBottlenecks([]);

      expect(bottlenecks).toHaveLength(0);
    });

    it('ranks a stage only against its own target, never an assumed one', () => {
      const reqMap = createRequisitionMap(mockRequisitions);
      const userMap = createUserMap(mockUsers);
      const events = [];
      for (let i = 0; i < 10; i++) {
        events.push(
          mockEvent({ id: `t_appear_${i}`, event_type: 'CANDIDATE_APPEARED', candidate_id: `tc_${i}`, req_id: 'req1', to_canonical: 'SCREEN', event_at: day(-7) }),
          mockEvent({ id: `t_change_${i}`, event_type: 'STAGE_CHANGE', candidate_id: `tc_${i}`, req_id: 'req1', from_canonical: 'SCREEN', to_canonical: 'HM_SCREEN', event_at: day(-5) })
        );
      }
      const metrics = computeStageDwellMetrics(events, reqMap, userMap, DEFAULT_SLA_POLICIES, AS_OF);
      const withoutScreen = DEFAULT_SLA_POLICIES.filter((p) => p.stage_key !== 'SCREEN');
      expect(computeStageBottlenecks(metrics, withoutScreen).map((b) => b.stage_key)).not.toContain('SCREEN');
    });

    it('calculates bottleneck statistics correctly', () => {
      const reqMap = createRequisitionMap(mockRequisitions);
      const userMap = createUserMap(mockUsers);

      // Generate many metrics to meet the MIN_CANDIDATES_PER_STAGE threshold
      const events = [];
      for (let i = 0; i < 10; i++) {
        events.push(
          mockEvent({
            id: `e_appear_${i}`,
            event_type: 'CANDIDATE_APPEARED',
            candidate_id: `cand_${i}`,
            req_id: 'req1',
            to_canonical: 'SCREEN',
            event_at: day(-7),
          }),
          mockEvent({
            id: `e_change_${i}`,
            event_type: 'STAGE_CHANGE',
            candidate_id: `cand_${i}`,
            req_id: 'req1',
            from_canonical: 'SCREEN',
            to_canonical: 'HM_SCREEN',
            event_at: day(-5),
          })
        );
      }

      const metrics = computeStageDwellMetrics(events, reqMap, userMap, DEFAULT_SLA_POLICIES, AS_OF);
      const bottlenecks = computeStageBottlenecks(metrics);

      // Should have at least one stage with enough candidates
      if (bottlenecks.length > 0) {
        const screenBottleneck = bottlenecks.find((b) => b.stage_key === 'SCREEN');
        expect(screenBottleneck?.candidate_count).toBeGreaterThanOrEqual(
          SLA_THRESHOLDS.MIN_CANDIDATES_PER_STAGE
        );
      }
    });

    it('sorts bottlenecks by score descending', () => {
      const reqMap = createRequisitionMap(mockRequisitions);
      const userMap = createUserMap(mockUsers);

      // Create events with different dwell times per stage
      const events = [];
      for (let i = 0; i < 10; i++) {
        // Short dwell in SCREEN (good)
        events.push(
          mockEvent({
            id: `e_appear_s_${i}`,
            event_type: 'CANDIDATE_APPEARED',
            candidate_id: `cand_screen_${i}`,
            req_id: 'req1',
            to_canonical: 'SCREEN',
            event_at: day(-3),
          }),
          mockEvent({
            id: `e_change_s_${i}`,
            event_type: 'STAGE_CHANGE',
            candidate_id: `cand_screen_${i}`,
            req_id: 'req1',
            from_canonical: 'SCREEN',
            to_canonical: 'HM_SCREEN',
            event_at: day(-2),
          })
        );

        // Long dwell in HM_SCREEN (bad - should have higher score)
        events.push(
          mockEvent({
            id: `e_appear_h_${i}`,
            event_type: 'CANDIDATE_APPEARED',
            candidate_id: `cand_hm_${i}`,
            req_id: 'req1',
            to_canonical: 'HM_SCREEN',
            event_at: day(-7),
          }),
          mockEvent({
            id: `e_change_h_${i}`,
            event_type: 'STAGE_CHANGE',
            candidate_id: `cand_hm_${i}`,
            req_id: 'req1',
            from_canonical: 'HM_SCREEN',
            to_canonical: 'ONSITE',
            event_at: day(-2),
          })
        );
      }

      const metrics = computeStageDwellMetrics(events, reqMap, userMap, DEFAULT_SLA_POLICIES, AS_OF);
      const bottlenecks = computeStageBottlenecks(metrics);

      // Verify sorted by score descending
      for (let i = 1; i < bottlenecks.length; i++) {
        expect(bottlenecks[i - 1].bottleneck_score).toBeGreaterThanOrEqual(
          bottlenecks[i].bottleneck_score
        );
      }
    });
  });
});

// ============================================
// Event-derived dwell (ATS tenants: no snapshots)
// ============================================

// Every dwell here is asserted in hours, so stays and windows are built in
// elapsed days from AS_OF (see elapsedDays above): 10 days is 240 hours.
describe('SLA from the event stream (no snapshots)', () => {
  const stageMapping: StageMappingConfig = {
    mappings: [],
    unmappedStages: [],
    isComplete: false,
  };

  const reqMap = createRequisitionMap(mockRequisitions);
  const userMap = createUserMap(mockUsers);

  function candidate(id: string, overrides: Partial<Candidate> = {}): Candidate {
    return {
      candidate_id: id,
      name: `Candidate ${id}`,
      req_id: 'req1',
      source: CandidateSource.Inbound,
      applied_at: elapsedDays(-20),
      first_contacted_at: null,
      current_stage: 'HM_SCREEN',
      current_stage_entered_at: elapsedDays(-10),
      disposition: CandidateDisposition.Active,
      hired_at: null,
      offer_extended_at: null,
      offer_accepted_at: null,
      ...overrides,
    };
  }

  function event(
    id: string,
    candidateId: string,
    toStage: string,
    at: Date,
    type: EventType = EventType.STAGE_CHANGE,
    reqId = 'req1'
  ): Event {
    return {
      event_id: id,
      candidate_id: candidateId,
      req_id: reqId,
      event_type: type,
      from_stage: null,
      to_stage: toStage,
      actor_user_id: 'rec1',
      event_at: at,
      metadata_json: null,
    };
  }

  // Six active candidates who applied 20 days ago and moved into HM screen
  // 10 days ago. The HM_SCREEN entry arrives as INTERVIEW_SCHEDULED, the way
  // an ATS pull records it — a STAGE_CHANGE-only reader would miss it.
  const candidates: Candidate[] = [];
  const events: Event[] = [];
  for (let i = 1; i <= 6; i++) {
    const id = `cand${i}`;
    candidates.push(candidate(id));
    events.push(event(`e${i}a`, id, 'APPLIED', elapsedDays(-20)));
    events.push(event(`e${i}b`, id, 'HM_SCREEN', elapsedDays(-10), EventType.INTERVIEW_SCHEDULED));
  }

  it('one rule for the page, Ask and Explain: with no snapshots the event stream is timed', () => {
    const measured = measureBottleneckDwell({
      snapshots: [], snapshotEvents: [], events, candidates, reqIds: new Set(['req1']), stageMapping,
      requisitionMap: reqMap, userMap, slaPolicies: DEFAULT_SLA_POLICIES, asOfDate: elapsedDays(0), dateRange: { start: elapsedDays(-30), end: elapsedDays(0) },
    });
    expect(measured.source).toBe('events');
    expect(measured.coverage.is_sufficient).toBe(true);
    expect(measured.dwell).toHaveLength(12);
    expect(measured.summary?.top_stages.length).toBeGreaterThan(0);
  });

  it('says why when the event stream cannot time the stays either', () => {
    const stranded = candidates.map((c) => ({ ...c, current_stage: 'ONSITE' }));
    const measured = measureBottleneckDwell({
      snapshots: [], snapshotEvents: [], events, candidates: stranded, reqIds: new Set(['req1']), stageMapping,
      requisitionMap: reqMap, userMap, slaPolicies: DEFAULT_SLA_POLICIES, asOfDate: elapsedDays(0), dateRange: { start: elapsedDays(-30), end: elapsedDays(0) },
    });
    expect(measured.coverage.is_sufficient).toBe(false);
    expect(measured.summary).toBeNull();
    expect(measured.dwell).toEqual([]);
  });

  it('produces no breach rows on the snapshot path (the bug)', () => {
    // Snapshots and snapshot events are empty for every ATS-integrated org.
    const coverage = checkCoverageSufficiency([], { start: elapsedDays(-30), end: elapsedDays(0) });
    expect(coverage.is_sufficient).toBe(false);
    expect(computeStageDwellMetrics([], reqMap, userMap)).toHaveLength(0);
  });

  it('gates on event coverage instead of snapshot cadence', () => {
    const coverage = checkEventCoverageSufficiency(candidates, events, stageMapping);
    expect(coverage.source).toBe('events');
    expect(coverage.active_candidates).toBe(6);
    expect(coverage.candidates_with_stage_entry).toBe(6);
    expect(coverage.coverage_percent).toBe(100);
    expect(coverage.is_sufficient).toBe(true);
    expect(coverage.event_count).toBe(12);
  });

  it('reports insufficient coverage when the current stage has no entry event', () => {
    const stranded = candidates.map((c) => ({ ...c, current_stage: 'ONSITE' }));
    const coverage = checkEventCoverageSufficiency(stranded, events, stageMapping);
    expect(coverage.coverage_percent).toBe(0);
    expect(coverage.is_sufficient).toBe(false);
    expect(coverage.insufficiency_reasons[0]).toContain('current stage');
  });

  it('produces breach rows from events alone', () => {
    const metrics = computeStageDwellMetricsFromEvents(
      events,
      candidates,
      stageMapping,
      reqMap,
      userMap,
      DEFAULT_SLA_POLICIES,
      elapsedDays(0)
    );

    // Two stays per candidate: APPLIED (closed, 10 days) and HM_SCREEN (open, 10 days).
    expect(metrics).toHaveLength(12);
    const applied = metrics.filter((m) => m.stage_key === 'APPLIED');
    expect(applied).toHaveLength(6);
    expect(applied[0].dwell_hours).toBeCloseTo(240, 5);
    expect(applied[0].exited_at).not.toBeNull();
    expect(applied[0].breached).toBe(true);

    const hmScreen = metrics.filter((m) => m.stage_key === 'HM_SCREEN');
    expect(hmScreen).toHaveLength(6);
    expect(hmScreen[0].exited_at).toBeNull();
    expect(hmScreen[0].dwell_hours).toBeCloseTo(240, 5);
    expect(hmScreen[0].attribution_owner_type).toBe('HM');

    expect(metrics.filter((m) => m.breached)).toHaveLength(12);
  });

  it('summarizes event-derived metrics into stages, owners and reqs', () => {
    const metrics = computeStageDwellMetricsFromEvents(
      events,
      candidates,
      stageMapping,
      reqMap,
      userMap,
      DEFAULT_SLA_POLICIES,
      elapsedDays(0)
    );
    const coverage = checkEventCoverageSufficiency(candidates, events, stageMapping);
    const summary = summarizeDwellMetrics(
      metrics,
      reqMap,
      userMap,
      { start: elapsedDays(-30), end: elapsedDays(0) },
      coverage,
      DEFAULT_SLA_POLICIES,
      elapsedDays(0)
    );

    expect(summary.top_reqs).toHaveLength(1);
    expect(summary.top_reqs[0].req_id).toBe('req1');
    expect(summary.top_reqs[0].breach_count).toBe(12);
    expect(summary.top_reqs[0].candidate_count).toBe(6);
    expect(summary.top_stages.map((s) => s.stage_key).sort()).toEqual(['APPLIED', 'HM_SCREEN']);
    expect(summary.breach_by_owner_type.HM).toBe(6);
    expect(summary.breach_by_owner_type.RECRUITER).toBe(6);
    expect(summary.total_candidates_analyzed).toBe(6);
  });

  it('carries the dwell records behind every count in the summary', () => {
    const metrics = computeStageDwellMetricsFromEvents(
      events,
      candidates,
      stageMapping,
      reqMap,
      userMap,
      DEFAULT_SLA_POLICIES,
      elapsedDays(0)
    );
    const coverage = checkEventCoverageSufficiency(candidates, events, stageMapping);
    expect(coverage.active_candidate_ids).toHaveLength(coverage.active_candidates);
    expect(coverage.candidate_ids_with_stage_entry).toEqual(coverage.active_candidate_ids);

    const summary = summarizeDwellMetrics(
      metrics,
      reqMap,
      userMap,
      { start: elapsedDays(-30), end: elapsedDays(0) },
      coverage,
      DEFAULT_SLA_POLICIES,
      elapsedDays(0)
    );

    for (const stage of summary.top_stages) {
      expect(stage.records).toHaveLength(stage.candidate_count);
      expect(stage.records.filter((r) => r.breached)).toHaveLength(stage.breach_count);
      expect(stage.records.every((r) => r.stage_key === stage.stage_key)).toBe(true);
      expect(stage.records[0].entered_at).toBeInstanceOf(Date);
    }
    for (const owner of summary.top_owners) {
      expect(owner.records).toHaveLength(owner.breach_count);
      expect(owner.records.every((r) => r.breached)).toBe(true);
    }
    const req = summary.top_reqs[0];
    expect(req.breach_records).toHaveLength(req.breach_count);
    expect(req.breach_records.every((r) => r.req_id === 'req1' && r.breached)).toBe(true);
    expect([...req.candidate_ids].sort()).toEqual(candidates.map((c) => c.candidate_id).sort());
    expect(summary.breach_records_by_owner_type.HM).toHaveLength(summary.breach_by_owner_type.HM);
    expect(summary.breach_records_by_owner_type.RECRUITER).toHaveLength(summary.breach_by_owner_type.RECRUITER);
    expect(summary.breach_records_by_owner_type.HM.every((r) => r.stage_key === 'HM_SCREEN')).toBe(true);
  });

  it('does not run the clock on a candidate who left the pipeline', () => {
    const rejected = [
      candidate('gone', { disposition: CandidateDisposition.Rejected, rejected_at: elapsedDays(-5) }),
    ];
    const rejectedEvents = [
      event('g1', 'gone', 'APPLIED', elapsedDays(-20)),
      event('g2', 'gone', 'HM_SCREEN', elapsedDays(-10)),
    ];

    const metrics = computeStageDwellMetricsFromEvents(
      rejectedEvents,
      rejected,
      stageMapping,
      reqMap,
      userMap,
      DEFAULT_SLA_POLICIES,
      elapsedDays(0)
    );

    // The closed APPLIED stay is measurable; the last stay has no known exit
    // and is left out rather than measured to now.
    expect(metrics).toHaveLength(1);
    expect(metrics[0].stage_key).toBe('APPLIED');
    expect(metrics[0].exited_at).toEqual(elapsedDays(-10));
  });

  it('keeps stays on different reqs separate', () => {
    const shared = [
      candidate('multi', { req_id: 'req1' }),
      candidate('multi2', { req_id: 'req2', current_stage: 'SCREEN' }),
    ];
    const twoReqEvents = [
      event('m1', 'multi', 'APPLIED', elapsedDays(-20), EventType.STAGE_CHANGE, 'req1'),
      event('m2', 'multi', 'HM_SCREEN', elapsedDays(-10), EventType.STAGE_CHANGE, 'req1'),
      event('m3', 'multi', 'SCREEN', elapsedDays(-6), EventType.STAGE_CHANGE, 'req2'),
    ];
    const metrics = computeStageDwellMetricsFromEvents(
      twoReqEvents,
      shared,
      stageMapping,
      reqMap,
      userMap,
      DEFAULT_SLA_POLICIES,
      elapsedDays(0)
    );

    const req2Metrics = metrics.filter((m) => m.req_id === 'req2');
    expect(req2Metrics).toHaveLength(1);
    expect(req2Metrics[0].stage_key).toBe('SCREEN');
    // Measured from the req2 entry, not from the req1 stay.
    expect(req2Metrics[0].dwell_hours).toBeCloseTo(144, 5);
  });

  it('keeps stays that were running inside the window and drops the rest', () => {
    const older = [candidate('old', { current_stage: 'SCREEN' })];
    const olderEvents = [
      // Closed stay that ended long before the window.
      event('o1', 'old', 'APPLIED', elapsedDays(-200)),
      event('o2', 'old', 'SCREEN', elapsedDays(-150)),
    ];

    const metrics = computeStageDwellMetricsFromEvents(
      olderEvents,
      older,
      stageMapping,
      reqMap,
      userMap,
      DEFAULT_SLA_POLICIES,
      elapsedDays(0),
      { start: elapsedDays(-30), end: elapsedDays(0) }
    );

    // The APPLIED stay closed 150 days ago and is out; the SCREEN stay is
    // still running today, so it counts even though it started before the
    // window.
    expect(metrics.map((m) => m.stage_key)).toEqual(['SCREEN']);
    expect(metrics[0].exited_at).toBeNull();
  });

  it('clips dwell to the overlap with the window, not the whole stay', () => {
    const older = [candidate('old', { current_stage: 'SCREEN' })];
    const olderEvents = [
      event('o1', 'old', 'APPLIED', elapsedDays(-200)),
      event('o2', 'old', 'SCREEN', elapsedDays(-150)),
    ];

    const metrics = computeStageDwellMetricsFromEvents(
      olderEvents,
      older,
      stageMapping,
      reqMap,
      userMap,
      DEFAULT_SLA_POLICIES,
      elapsedDays(0),
      { start: elapsedDays(-30), end: elapsedDays(0) }
    );

    // The stay opened 150 days ago and is still running, but only 30 of those
    // days fall inside the window. Unclipped it reported 3,600 hours.
    expect(metrics).toHaveLength(1);
    expect(metrics[0].dwell_hours).toBeCloseTo(30 * 24, 5);
    // The observed timestamps stay honest even though the dwell is clipped.
    expect(metrics[0].entered_at).toEqual(elapsedDays(-150));
  });

  it('clips a still-open stay at the end of a past window', () => {
    const older = [candidate('old', { current_stage: 'SCREEN' })];
    const olderEvents = [
      event('o1', 'old', 'APPLIED', elapsedDays(-200)),
      event('o2', 'old', 'SCREEN', elapsedDays(-150)),
    ];

    const metrics = computeStageDwellMetricsFromEvents(
      olderEvents,
      older,
      stageMapping,
      reqMap,
      userMap,
      DEFAULT_SLA_POLICIES,
      elapsedDays(0),
      { start: elapsedDays(-90), end: elapsedDays(-60) }
    );

    // Same run, an earlier 30-day window: the overlap is 30 days again, so the
    // run is no longer counted at full length in every window it touches.
    expect(metrics).toHaveLength(1);
    expect(metrics[0].stage_key).toBe('SCREEN');
    expect(metrics[0].dwell_hours).toBeCloseTo(30 * 24, 5);
  });

  it('contributes nothing for a run that finished before the window', () => {
    // Rejected, so no stay is still running: both stays are closed and both
    // ended well before the window opens.
    const gone = [
      candidate('gone', {
        current_stage: 'SCREEN',
        disposition: CandidateDisposition.Rejected,
        rejected_at: elapsedDays(-100),
      }),
    ];
    const goneEvents = [
      event('g1', 'gone', 'APPLIED', elapsedDays(-200)),
      event('g2', 'gone', 'SCREEN', elapsedDays(-150)),
    ];

    const metrics = computeStageDwellMetricsFromEvents(
      goneEvents,
      gone,
      stageMapping,
      reqMap,
      userMap,
      DEFAULT_SLA_POLICIES,
      elapsedDays(0),
      { start: elapsedDays(-30), end: elapsedDays(0) }
    );

    expect(metrics).toHaveLength(0);
  });

  it('ignores events for reqs outside the visible set', () => {
    const otherReqEvents = events.map((e) => ({ ...e, req_id: 'req_not_visible' }));
    const metrics = computeStageDwellMetricsFromEvents(
      otherReqEvents,
      candidates,
      stageMapping,
      reqMap,
      userMap
    );
    expect(metrics).toHaveLength(0);
  });
});

describe('reqOpenDuringWindow', () => {
  const window = { start: day(-30), end: day(0) };

  it('includes a req opened before the window that is still open', () => {
    expect(reqOpenDuringWindow({ opened_at: day(-240), closed_at: null }, window)).toBe(true);
  });

  it('includes a req opened before the window that closed inside it', () => {
    expect(reqOpenDuringWindow({ opened_at: day(-240), closed_at: day(-5) }, window)).toBe(true);
  });

  it('excludes a req that closed before the window started', () => {
    expect(reqOpenDuringWindow({ opened_at: day(-240), closed_at: day(-60) }, window)).toBe(false);
  });

  it('excludes a req opened after the window ended', () => {
    expect(reqOpenDuringWindow({ opened_at: day(5), closed_at: null }, window)).toBe(false);
  });

  it('keeps a req with no opened date (unknown is not out of window)', () => {
    expect(reqOpenDuringWindow({ opened_at: null, closed_at: null }, window)).toBe(true);
  });
});
