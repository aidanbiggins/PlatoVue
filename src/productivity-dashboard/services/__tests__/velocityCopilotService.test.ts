/**
 * Tests for Velocity Copilot Service
 *
 * Tests:
 * 1. VelocityFactPack builder returns required keys and redacts PII
 * 2. AI response parser rejects missing citations or citations not in the fact pack
 */

import {
  buildVelocityFactPack,
  validateCitations,
  generateDeterministicSummary
} from '../velocityCopilotService';
import { VelocityFactPack } from '../../types/velocityCopilotTypes';
import { getChartDataForInsight } from '../insightChartService';
import { assessAllReqHealth } from '../reqHealthService';
import { QUALITY_TARGETS } from '../../components/common/qualityHelpContent';
import { ReqHealthStatus, DEFAULT_HYGIENE_SETTINGS } from '../../types/dataHygieneTypes';
import {
  VelocityMetrics,
  Requisition,
  Candidate,
  Event,
  MetricFilters
} from '../../types';
import { RequisitionStatus, HeadcountType, LocationType, LocationRegion, CandidateDisposition, CandidateSource, EventType } from '../../types/entities';
import { DEFAULT_CONFIG } from '../../types/config';

// ===== TEST FIXTURES =====

const createMockRequisition = (overrides: Partial<Requisition> = {}): Requisition => ({
  req_id: 'REQ-001',
  req_title: 'Senior Software Engineer',
  function: 'Engineering',
  job_family: 'Engineering',
  level: 'L5',
  location_type: LocationType.Remote,
  location_region: LocationRegion.AMER,
  location_city: null,
  comp_band_min: 100000,
  comp_band_max: 150000,
  opened_at: new Date('2024-01-01'),
  closed_at: new Date('2024-02-15'),
  status: RequisitionStatus.Closed,
  hiring_manager_id: 'HM-001',
  recruiter_id: 'REC-001',
  business_unit: 'Platform',
  headcount_type: HeadcountType.New,
  priority: null,
  candidate_slate_required: false,
  search_firm_used: false,
  ...overrides
});

const createMockCandidate = (overrides: Partial<Candidate> = {}): Candidate => ({
  candidate_id: 'CAND-001',
  name: 'John Doe', // PII - should NOT appear in FactPack
  req_id: 'REQ-001',
  source: CandidateSource.Referral,
  applied_at: new Date('2024-01-05'),
  first_contacted_at: new Date('2024-01-10'),
  current_stage: 'Offer',
  current_stage_entered_at: new Date('2024-02-01'),
  disposition: CandidateDisposition.Hired,
  hired_at: new Date('2024-02-15'),
  offer_extended_at: new Date('2024-02-01'),
  offer_accepted_at: new Date('2024-02-10'),
  ...overrides
});

const createMockEvent = (overrides: Partial<Event> = {}): Event => ({
  event_id: 'EVT-001',
  candidate_id: 'CAND-001',
  req_id: 'REQ-001',
  event_type: EventType.STAGE_CHANGE,
  from_stage: 'Applied',
  to_stage: 'Screen',
  actor_user_id: 'USER-001',
  event_at: new Date('2024-01-15'),
  metadata_json: null,
  ...overrides
});

const createMockFilters = (): MetricFilters => ({
  dateRange: {
    startDate: new Date('2024-01-01'),
    endDate: new Date('2024-03-31')
  }
});

const createMockMetrics = (overrides: Partial<VelocityMetrics> = {}): VelocityMetrics => ({
  candidateDecay: {
    totalOffers: 15,
    totalAccepted: 12,
    totalDeclined: 3,
    totalPending: 0,
    totalClosed: 0,
    decaySampleSize: 15,
    overallAcceptanceRate: 0.80,
    dataPoints: [
      { bucket: '0-7', count: 5, rate: 0.95 },
      { bucket: '8-14', count: 5, rate: 0.85 },
      { bucket: '15+', count: 5, rate: 0.60 }
    ],
    decayRatePerDay: 0.02,
    decayStartDay: 10
  },
  reqDecay: {
    totalReqs: 20,
    totalFilled: 15,
    overallFillRate: 0.75,
    medianDaysToFill: 35,
    dataPoints: [
      { bucket: '0-30', count: 8, rate: 0.88 },
      { bucket: '31-60', count: 7, rate: 0.71 },
      { bucket: '61+', count: 5, rate: 0.40 }
    ],
    decayRatePerDay: 0.01
  },
  cohortComparison: {
    allHires: { count: 25, avgTimeToFill: 40, medianTimeToFill: 35 },
    fastHires: {
      count: 6,
      avgTimeToFill: 22,
      medianTimeToFill: 20,
      referralPercent: 0.50,
      avgPipelineDepth: 8,
      avgInterviewsPerHire: 3
    },
    slowHires: {
      count: 6,
      avgTimeToFill: 65,
      medianTimeToFill: 60,
      referralPercent: 0.17,
      avgPipelineDepth: 15,
      avgInterviewsPerHire: 5
    },
    factors: [
      {
        factor: 'Referral Rate',
        fastHiresValue: 0.50,
        slowHiresValue: 0.17,
        delta: 0.33,
        impactLevel: 'high'
      }
    ]
  },
  insights: [
    {
      title: 'Test Insight',
      type: 'info',
      description: 'Test description',
      sampleSize: 20,
      confidence: 'HIGH',
      soWhat: 'Test so what',
      nextStep: 'Test next step'
    }
  ],
  ...overrides
});

// ===== TESTS =====

describe('VelocityCopilotService', () => {
  describe('buildVelocityFactPack', () => {
    it('returns all required top-level keys', () => {
      const metrics = createMockMetrics();
      const requisitions = [createMockRequisition()];
      const candidates = [createMockCandidate()];
      const events = [createMockEvent()];
      const filters = createMockFilters();

      const factPack = buildVelocityFactPack(metrics, requisitions, candidates, events, filters);

      // Check all required top-level keys exist
      expect(factPack).toHaveProperty('metadata');
      expect(factPack).toHaveProperty('sample_sizes');
      expect(factPack).toHaveProperty('kpis');
      expect(factPack).toHaveProperty('stage_timing');
      expect(factPack).toHaveProperty('candidate_decay');
      expect(factPack).toHaveProperty('req_decay');
      expect(factPack).toHaveProperty('cohort_comparison');
      expect(factPack).toHaveProperty('bottleneck_stages');
      expect(factPack).toHaveProperty('contributing_reqs');
      expect(factPack).toHaveProperty('definitions');
      expect(factPack).toHaveProperty('deterministic_insights');
    });

    it('returns required metadata fields', () => {
      const metrics = createMockMetrics();
      const requisitions = [createMockRequisition()];
      const candidates = [createMockCandidate()];
      const events = [createMockEvent()];
      const filters = createMockFilters();

      const factPack = buildVelocityFactPack(metrics, requisitions, candidates, events, filters);

      expect(factPack.metadata).toHaveProperty('generated_at');
      expect(factPack.metadata).toHaveProperty('date_range');
      expect(factPack.metadata).toHaveProperty('data_quality');
      expect(factPack.metadata.date_range).toHaveProperty('start');
      expect(factPack.metadata.date_range).toHaveProperty('end');
    });

    it('returns required sample_sizes fields', () => {
      const metrics = createMockMetrics();
      const requisitions = [createMockRequisition()];
      const candidates = [createMockCandidate()];
      const events = [createMockEvent()];
      const filters = createMockFilters();

      const factPack = buildVelocityFactPack(metrics, requisitions, candidates, events, filters);

      expect(factPack.sample_sizes).toHaveProperty('total_offers');
      expect(factPack.sample_sizes).toHaveProperty('total_accepted');
      expect(factPack.sample_sizes).toHaveProperty('total_reqs');
      expect(factPack.sample_sizes).toHaveProperty('total_filled');
      expect(factPack.sample_sizes).toHaveProperty('total_hires');
      expect(factPack.sample_sizes).toHaveProperty('fast_hires_cohort');
      expect(factPack.sample_sizes).toHaveProperty('slow_hires_cohort');
    });

    it('returns required KPI fields', () => {
      const metrics = createMockMetrics();
      const requisitions = [createMockRequisition()];
      const candidates = [createMockCandidate()];
      const events = [createMockEvent()];
      const filters = createMockFilters();

      const factPack = buildVelocityFactPack(metrics, requisitions, candidates, events, filters);

      expect(factPack.kpis).toHaveProperty('median_ttf_days');
      expect(factPack.kpis).toHaveProperty('offer_accept_rate');
      expect(factPack.kpis).toHaveProperty('overall_fill_rate');
      expect(factPack.kpis).toHaveProperty('decay_rate_per_day');
      expect(factPack.kpis).toHaveProperty('req_decay_rate_per_day');
      expect(factPack.kpis).toHaveProperty('decay_start_day');
    });

    it('NEVER includes PII in the fact pack', () => {
      const metrics = createMockMetrics();
      const requisitions = [
        createMockRequisition({ req_title: 'Senior Engineer for John Smith Team' })
      ];
      const candidates = [
        createMockCandidate({ name: 'Jane Doe', candidate_id: 'CAND-002' }),
        createMockCandidate({ name: 'Bob Wilson', candidate_id: 'CAND-003' })
      ];
      const events = [createMockEvent()];
      const filters = createMockFilters();

      const factPack = buildVelocityFactPack(metrics, requisitions, candidates, events, filters);

      // Convert to JSON and search for PII
      const factPackJson = JSON.stringify(factPack);

      // Candidate names should NOT appear
      expect(factPackJson).not.toContain('Jane Doe');
      expect(factPackJson).not.toContain('Bob Wilson');
      expect(factPackJson).not.toContain('John Doe');

      // Req titles (which may contain names) should NOT appear
      expect(factPackJson).not.toContain('John Smith');
      expect(factPackJson).not.toContain('Senior Engineer for');

      // Email patterns should NOT appear
      expect(factPackJson).not.toMatch(/@\w+\.\w+/);

      // Phone patterns should NOT appear
      expect(factPackJson).not.toMatch(/\d{3}-\d{3}-\d{4}/);
      expect(factPackJson).not.toMatch(/\(\d{3}\)\s?\d{3}-\d{4}/);
    });

    it('only includes req_ids in contributing_reqs, not titles', () => {
      const metrics = createMockMetrics();
      const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);
      // Create requisitions with PII-containing titles
      const requisitions = [
        createMockRequisition({
          req_id: 'REQ-001',
          req_title: 'Engineer for Sarah Johnson',
          status: RequisitionStatus.Open,
          closed_at: null,
          opened_at: daysAgo(60)
        })
      ];
      // Its last activity: a candidate's stage entry 35 days ago = zombie.
      const candidates: Candidate[] = [createMockCandidate({
        req_id: 'REQ-001',
        disposition: CandidateDisposition.Active,
        current_stage_entered_at: daysAgo(35),
        hired_at: null,
        offer_extended_at: null,
        offer_accepted_at: null,
      })];
      const events: Event[] = [];
      const filters = createMockFilters();

      const factPack = buildVelocityFactPack(metrics, requisitions, candidates, events, filters);

      // Check that zombie_req_ids contains only IDs
      expect(factPack.contributing_reqs.zombie_req_ids).toContain('REQ-001');

      // Verify no titles in contributing_reqs
      const contributingReqsJson = JSON.stringify(factPack.contributing_reqs);
      expect(contributingReqsJson).not.toContain('Sarah Johnson');
      expect(contributingReqsJson).not.toContain('Engineer for');
    });

    it('correctly populates data quality based on sample sizes', () => {
      // Test HIGH quality - all thresholds met
      const highQualityMetrics = createMockMetrics();
      const factPackHigh = buildVelocityFactPack(
        highQualityMetrics,
        [createMockRequisition()],
        [createMockCandidate()],
        [createMockEvent()],
        createMockFilters()
      );
      expect(factPackHigh.metadata.data_quality).toBe('HIGH');

      // Test INSUFFICIENT quality - no data
      const lowMetrics = createMockMetrics({
        candidateDecay: {
          ...createMockMetrics().candidateDecay,
          totalOffers: 0,
          totalAccepted: 0,
          totalDeclined: 0,
          decaySampleSize: 0
        },
        reqDecay: {
          ...createMockMetrics().reqDecay,
          totalReqs: 0,
          totalFilled: 0
        },
        cohortComparison: null
      });
      const factPackLow = buildVelocityFactPack(
        lowMetrics,
        [],
        [],
        [],
        createMockFilters()
      );
      expect(factPackLow.metadata.data_quality).toBe('INSUFFICIENT');
    });

    it('includes definitions for all key metrics', () => {
      const metrics = createMockMetrics();
      const factPack = buildVelocityFactPack(
        metrics,
        [createMockRequisition()],
        [createMockCandidate()],
        [createMockEvent()],
        createMockFilters()
      );

      expect(factPack.definitions.median_ttf).toBeTruthy();
      expect(factPack.definitions.offer_accept_rate).toBeTruthy();
      expect(factPack.definitions.decay_rate).toBeTruthy();
      expect(factPack.definitions.fast_hires).toBeTruthy();
      expect(factPack.definitions.slow_hires).toBeTruthy();
    });
  });

  // Stalled and zombie are reqHealthService's verdicts over the open reqs the
  // master filters keep. They were once a reimplementation over the last
  // event only, dated a req with no events by its open date, capped both lists
  // at 10 and ignored the filters.
  describe('contributing_reqs: stalled and zombie', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
    function openReqs() {
      const requisitions: Requisition[] = [];
      const candidates: Candidate[] = [];
      const events: Event[] = [];
      const add = (id: string, recruiter: string, idleDays: number, via: 'event' | 'candidate') => {
        requisitions.push(createMockRequisition({ req_id: id, recruiter_id: recruiter, status: RequisitionStatus.Open, opened_at: daysAgo(90), closed_at: null }));
        const candidateId = `${id}-c`;
        // An old event, then the latest activity: a later event, or only the candidate's stage entry.
        candidates.push(createMockCandidate({ candidate_id: candidateId, req_id: id, disposition: CandidateDisposition.Active, hired_at: null, offer_extended_at: null, offer_accepted_at: null, current_stage_entered_at: via === 'candidate' ? daysAgo(idleDays) : daysAgo(80) }));
        events.push(createMockEvent({ event_id: `${id}-e0`, candidate_id: candidateId, req_id: id, event_at: daysAgo(80) }));
        if (via === 'event') events.push(createMockEvent({ event_id: `${id}-e1`, candidate_id: candidateId, req_id: id, event_at: daysAgo(idleDays) }));
      };
      for (let i = 0; i < 12; i++) add(`Z-${i}`, i < 3 ? 'REC-A' : 'REC-B', 40 + i, i % 2 ? 'event' : 'candidate');
      for (let i = 0; i < 11; i++) add(`S-${i}`, i < 2 ? 'REC-A' : 'REC-B', 15 + i, i % 2 ? 'event' : 'candidate');
      // Last event 80 days ago, but a candidate moved 3 days ago: active.
      for (let i = 0; i < 2; i++) add(`A-${i}`, 'REC-A', 3, 'candidate');
      // A closed req is never assessed.
      requisitions.push(createMockRequisition({ req_id: 'CLOSED-1', status: RequisitionStatus.Closed }));
      return { requisitions, candidates, events };
    }

    it('counts every stalled and zombie req the way reqHealthService does, uncapped', () => {
      const { requisitions, candidates, events } = openReqs();
      const pack = buildVelocityFactPack(createMockMetrics(), requisitions, candidates, events, createMockFilters());
      const assessed = assessAllReqHealth(requisitions.filter(r => r.status === RequisitionStatus.Open), candidates, events, DEFAULT_HYGIENE_SETTINGS);
      const idsOf = (status: ReqHealthStatus) => assessed.filter(a => a.status === status).map(a => a.reqId).sort();

      expect([...pack.contributing_reqs.zombie_req_ids].sort()).toEqual(idsOf(ReqHealthStatus.ZOMBIE));
      expect([...pack.contributing_reqs.stalled_req_ids].sort()).toEqual(idsOf(ReqHealthStatus.STALLED));
      expect(pack.contributing_reqs.zombie_req_ids).toHaveLength(12);
      expect(pack.contributing_reqs.stalled_req_ids).toHaveLength(11);
      expect(pack.contributing_reqs.open_req_count).toBe(25);
      expect(pack.contributing_reqs.zombie_req_count).toBe(12);

      // The claim quotes the whole count; the chart's whole is the open reqs assessed.
      const insight = generateDeterministicSummary(pack).insights.find(i => i.title === 'Zombie requisitions')!;
      expect(insight.claim).toBe('12 open reqs have had no candidate activity for 30+ days (of 25 open).');
      const chart = getChartDataForInsight(insight, pack);
      expect(chart).toEqual({ type: 'req_health_bars', zombie: 12, stalled: 11, atRisk: 0, total: 25 });
    });

    it('is P1 (slows execution), never P0 (blocking), for one zombie req or many', () => {
      const { requisitions, candidates, events } = openReqs();
      const severityFor = (reqs: Requisition[]) => {
        const pack = buildVelocityFactPack(createMockMetrics(), reqs, candidates, events, createMockFilters());
        return generateDeterministicSummary(pack).insights.find(i => i.title === 'Zombie requisitions')?.severity;
      };
      const one = requisitions.filter(r => r.req_id === 'Z-0');
      expect(severityFor(one)).toBe('P1');
      expect(severityFor(requisitions)).toBe('P1');
    });

    it('follows the master filters', () => {
      const { requisitions, candidates, events } = openReqs();
      const pack = buildVelocityFactPack(createMockMetrics(), requisitions, candidates, events, { ...createMockFilters(), recruiterIds: ['REC-A'] });
      expect([...pack.contributing_reqs.zombie_req_ids].sort()).toEqual(['Z-0', 'Z-1', 'Z-2']);
      expect([...pack.contributing_reqs.stalled_req_ids].sort()).toEqual(['S-0', 'S-1']);
      expect(pack.contributing_reqs.open_req_count).toBe(7);
    });

    it('never dates a req with no activity at all by its open date', () => {
      const requisitions = [createMockRequisition({ req_id: 'QUIET', status: RequisitionStatus.Open, opened_at: daysAgo(35), closed_at: null })];
      const pack = buildVelocityFactPack(createMockMetrics(), requisitions, [], [], createMockFilters());
      expect(pack.contributing_reqs.zombie_req_ids).toEqual([]);
      expect(pack.contributing_reqs.stalled_req_ids).toEqual([]);
      expect(pack.contributing_reqs.open_req_count).toBe(1);
    });
  });

  // The offer insight reads the Offers page's rate (accepted over decided) and
  // judges it against the Quality targets. It once rated 99 accepted of 179
  // offers, 80 of them undecided, as a P1 "declining offers" problem against
  // an 85% line no other page uses.
  describe('offer acceptance insight', () => {
    const offerMetrics = (accepted: number, declined: number, pending: number, closed: number) => createMockMetrics({
      candidateDecay: {
        ...createMockMetrics().candidateDecay,
        totalOffers: accepted + declined + pending + closed,
        totalAccepted: accepted,
        totalDeclined: declined,
        totalPending: pending,
        totalClosed: closed,
        decaySampleSize: accepted + declined,
        overallAcceptanceRate: accepted + declined > 0 ? accepted / (accepted + declined) : null,
      } as VelocityMetrics['candidateDecay'],
    });
    const offerInsight = (metrics: VelocityMetrics) => {
      const pack = buildVelocityFactPack(metrics, [createMockRequisition()], [createMockCandidate()], [createMockEvent()], createMockFilters());
      return { pack, insight: generateDeterministicSummary(pack).insights.find(i => i.title === 'Offers accepted')! };
    };

    it('is not a P1 when every decided offer was accepted, however many are still pending', () => {
      const { pack, insight } = offerInsight(offerMetrics(99, 0, 59, 21));
      expect(pack.kpis.offer_accept_rate).toBe(1);
      expect(insight.severity).toBe('P2');
      expect(insight.claim).toBe('100% of decided offers extended in range were accepted (99 of 99), against the 80% target; 59 still pending and 21 closed without a decision are not in the rate.');
      expect(insight.why_now).not.toMatch(/declin/i);
      expect(insight.recommended_actions.join(' ')).not.toMatch(/declin/i);
    });

    it('is a P1 under the healthy line, naming the declines behind it', () => {
      const { insight } = offerInsight(offerMetrics(6, 4, 3, 0));
      expect(insight.severity).toBe('P1');
      expect(insight.why_now).toBe('4 of 10 decided offers were declined: recruiting effort lost at the last step.');
    });

    it('draws its gauge against the Quality targets', () => {
      const { pack, insight } = offerInsight(offerMetrics(6, 4, 3, 0));
      expect(getChartDataForInsight(insight, pack)).toEqual({
        type: 'rate_gauge',
        value: 60,
        label: 'Accept',
        thresholds: { bad: Math.round(QUALITY_TARGETS.acceptCritical * 100), warn: Math.round(QUALITY_TARGETS.acceptHealthy * 100) },
      });
    });

    // 199 of 250 is 79.6%: under the 80% line, as Quality grades it. Rounding
    // first made it a P2 "80% ... At or above the 80% target" with a gauge on
    // the line.
    it('grades the raw rate against the target and never prints it on a line it sits under', () => {
      const { pack, insight } = offerInsight(offerMetrics(199, 51, 0, 0));
      expect(pack.kpis.offer_accept_rate).toBeCloseTo(0.796);
      expect(insight.severity).toBe('P1');
      expect(insight.claim).toBe('79% of decided offers extended in range were accepted (199 of 250), against the 80% target.');
      expect(insight.why_now).toBe('51 of 250 decided offers were declined: recruiting effort lost at the last step.');
      const gauge = getChartDataForInsight(insight, pack);
      expect(gauge).toMatchObject({ type: 'rate_gauge', value: 79 });
    });

    it('rounds as usual away from the lines', () => {
      const { insight } = offerInsight(offerMetrics(6, 1, 0, 0));
      expect(insight.severity).toBe('P2');
      expect(insight.claim).toMatch(/^86% of decided offers/);
    });

    it('says nothing about acceptance while nothing is decided', () => {
      const { pack, insight } = offerInsight(offerMetrics(0, 0, 12, 3));
      expect(pack.kpis.offer_accept_rate).toBeNull();
      expect(insight).toBeUndefined();
    });
  });

  describe('validateCitations', () => {
    // Create a minimal valid fact pack for testing
    const createMinimalFactPack = (): VelocityFactPack => ({
      metadata: {
        generated_at: new Date().toISOString(),
        date_range: { start: '2024-01-01', end: '2024-03-31' },
        data_quality: 'HIGH'
      },
      sample_sizes: {
        total_offers: 15,
        total_accepted: 12,
        total_reqs: 20,
        total_filled: 15,
        total_hires: 25,
        fast_hires_cohort: 6,
        slow_hires_cohort: 6
      },
      kpis: {
        median_ttf_days: 35,
        offer_accept_rate: 0.80,
        overall_fill_rate: 0.75,
        decay_rate_per_day: 0.02,
        req_decay_rate_per_day: 0.01,
        decay_start_day: 10
      },
      stage_timing: {
        capability: 'SNAPSHOT_DIFF',
        can_show_duration: true,
        reason: 'Stage change events available'
      },
      candidate_decay: {
        available: true,
        buckets: []
      },
      req_decay: {
        available: true,
        buckets: []
      },
      cohort_comparison: {
        available: true
      },
      bottleneck_stages: [],
      contributing_reqs: {
        stalled_req_ids: [],
        zombie_req_ids: ['REQ-001'],
        slow_fill_req_ids: [],
        fast_fill_req_ids: []
      },
      definitions: {
        median_ttf: 'Median time-to-fill',
        offer_accept_rate: 'Offer acceptance rate',
        decay_rate: 'Decay rate per day',
        fast_hires: 'Bottom 25% TTF',
        slow_hires: 'Top 25% TTF'
      },
      deterministic_insights: []
    });

    it('validates citations that exist in fact pack', () => {
      const factPack = createMinimalFactPack();
      const validCitations = ['kpis.median_ttf_days', 'sample_sizes.total_offers'];

      const result = validateCitations(validCitations, factPack);

      expect(result.valid).toBe(true);
      expect(result.invalid_citations).toHaveLength(0);
      expect(result.missing_citations).toBe(false);
    });

    it('rejects citations that do not exist in fact pack', () => {
      const factPack = createMinimalFactPack();
      const invalidCitations = ['kpis.fake_metric', 'nonexistent.path'];

      const result = validateCitations(invalidCitations, factPack);

      expect(result.valid).toBe(false);
      expect(result.invalid_citations).toContain('kpis.fake_metric');
      expect(result.invalid_citations).toContain('nonexistent.path');
    });

    it('reports missing citations when array is empty', () => {
      const factPack = createMinimalFactPack();
      const emptyCitations: string[] = [];

      const result = validateCitations(emptyCitations, factPack);

      expect(result.missing_citations).toBe(true);
    });

    it('validates nested citation paths', () => {
      const factPack = createMinimalFactPack();
      const nestedCitations = [
        'metadata.date_range.start',
        'metadata.data_quality'
      ];

      const result = validateCitations(nestedCitations, factPack);

      expect(result.valid).toBe(true);
      expect(result.invalid_citations).toHaveLength(0);
    });

    it('rejects partially valid paths', () => {
      const factPack = createMinimalFactPack();
      // metadata.date_range.fake doesn't exist
      const partiallyInvalidCitations = ['metadata.date_range.fake'];

      const result = validateCitations(partiallyInvalidCitations, factPack);

      expect(result.valid).toBe(false);
      expect(result.invalid_citations).toContain('metadata.date_range.fake');
    });

    it('handles mixed valid and invalid citations', () => {
      const factPack = createMinimalFactPack();
      const mixedCitations = [
        'kpis.median_ttf_days',     // valid
        'kpis.fake_metric',         // invalid
        'sample_sizes.total_reqs'   // valid
      ];

      const result = validateCitations(mixedCitations, factPack);

      expect(result.valid).toBe(false);
      expect(result.invalid_citations).toHaveLength(1);
      expect(result.invalid_citations).toContain('kpis.fake_metric');
    });

    it('validates all VALID_FACT_PATHS against a complete fact pack', () => {
      const metrics = createMockMetrics();
      const factPack = buildVelocityFactPack(
        metrics,
        [createMockRequisition()],
        [createMockCandidate()],
        [createMockEvent()],
        createMockFilters()
      );

      // All defined valid paths should resolve to a value
      const pathsToTest = [
        'metadata.generated_at',
        'metadata.data_quality',
        'sample_sizes.total_offers',
        'kpis.median_ttf_days',
        'stage_timing.capability'
      ];

      const result = validateCitations(pathsToTest, factPack);
      expect(result.valid).toBe(true);
    });
  });

  describe('generateDeterministicSummary', () => {
    it('generates insights without AI', () => {
      const factPack = buildVelocityFactPack(
        createMockMetrics(),
        [createMockRequisition()],
        [createMockCandidate()],
        [createMockEvent()],
        createMockFilters()
      );

      const summary = generateDeterministicSummary(factPack);

      expect(summary.insights).toBeDefined();
      expect(Array.isArray(summary.insights)).toBe(true);
      expect(summary.generated_at).toBeDefined();
    });

    it('each insight has required fields', () => {
      const factPack = buildVelocityFactPack(
        createMockMetrics(),
        [createMockRequisition()],
        [createMockCandidate()],
        [createMockEvent()],
        createMockFilters()
      );

      const summary = generateDeterministicSummary(factPack);

      for (const insight of summary.insights) {
        expect(insight.id).toBeDefined();
        expect(insight.title).toBeDefined();
        expect(insight.severity).toMatch(/^P[012]$/);
        expect(insight.claim).toBeDefined();
        expect(insight.why_now).toBeDefined();
        expect(Array.isArray(insight.recommended_actions)).toBe(true);
        expect(Array.isArray(insight.citations)).toBe(true);
        expect(insight.citations.length).toBeGreaterThan(0);
      }
    });

    it('all deterministic insight citations are valid', () => {
      const factPack = buildVelocityFactPack(
        createMockMetrics(),
        [createMockRequisition()],
        [createMockCandidate()],
        [createMockEvent()],
        createMockFilters()
      );

      const summary = generateDeterministicSummary(factPack);

      for (const insight of summary.insights) {
        const result = validateCitations(insight.citations, factPack);
        expect(result.valid).toBe(true);
        if (!result.valid) {
          console.error(`Invalid citations in insight "${insight.title}":`, result.invalid_citations);
        }
      }
    });

    it('limits to 7 insights maximum', () => {
      // Create a fact pack that would generate many insights
      const metricsWithZombies = createMockMetrics();
      const zombieReqs = Array.from({ length: 10 }, (_, i) =>
        createMockRequisition({
          req_id: `ZOMBIE-${i}`,
          status: RequisitionStatus.Open,
          opened_at: new Date(Date.now() - 35 * 24 * 60 * 60 * 1000)
        })
      );

      const factPack = buildVelocityFactPack(
        metricsWithZombies,
        zombieReqs,
        [],
        [],
        createMockFilters()
      );

      const summary = generateDeterministicSummary(factPack);

      expect(summary.insights.length).toBeLessThanOrEqual(7);
    });
  });
});

// ===== BOTTLENECK STAGES: only candidates actually waiting =====

describe('bottleneck_stages', () => {
  // The service reads the clock itself; at local noon whole 24-hour offsets are whole calendar days.
  beforeEach(() => { jest.useFakeTimers('modern'); jest.setSystemTime(new Date(2026, 5, 15, 12)); });
  afterEach(() => { jest.useRealTimers(); });
  const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);
  const build = (candidates: Candidate[], mapping?: typeof DEFAULT_CONFIG.stageMapping) =>
    buildVelocityFactPack(createMockMetrics(), [createMockRequisition()], candidates, [createMockEvent()], createMockFilters(), mapping).bottleneck_stages;

  it('clocks only active candidates; rejected, withdrawn and hired ones are not waiting anywhere', () => {
    const active = (id: string, days: number) => createMockCandidate({
      candidate_id: id, current_stage: 'FINAL', current_stage_entered_at: daysAgo(days),
      disposition: CandidateDisposition.Active, hired_at: null,
    });
    const candidates = [
      active('A1', 4), active('A2', 6), active('A3', 8),
      createMockCandidate({ candidate_id: 'R1', current_stage: 'FINAL', current_stage_entered_at: daysAgo(1400), disposition: CandidateDisposition.Rejected, hired_at: null }),
      createMockCandidate({ candidate_id: 'W1', current_stage: 'FINAL', current_stage_entered_at: daysAgo(1200), disposition: CandidateDisposition.Withdrawn, hired_at: null }),
      createMockCandidate({ candidate_id: 'H1', current_stage: 'FINAL', current_stage_entered_at: daysAgo(900), disposition: CandidateDisposition.Hired }),
    ];
    const stages = build(candidates);
    expect(stages).toEqual([{ stage: 'FINAL', avg_days: 6, count: 3 }]);
  });

  it('names stages canonically when a mapping is supplied, and keeps the ATS label when it is not', () => {
    const candidates = ['a', 'b', 'c'].map(id => createMockCandidate({
      candidate_id: id, current_stage: 'SCREEN', current_stage_entered_at: daysAgo(3),
      disposition: CandidateDisposition.Active, hired_at: null,
    }));
    expect(build(candidates, DEFAULT_CONFIG.stageMapping)[0].stage).toBe('SCREEN');
    const unmapped = candidates.map(c => ({ ...c, current_stage: 'Team Screen' }));
    expect(build(unmapped, DEFAULT_CONFIG.stageMapping)[0].stage).toBe('Team Screen');
    expect(build(unmapped)[0].stage).toBe('Team Screen');
  });

  it('needs three waiting candidates before a stage is reported', () => {
    const candidates = ['a', 'b'].map(id => createMockCandidate({
      candidate_id: id, current_stage: 'OFFER', current_stage_entered_at: daysAgo(2),
      disposition: CandidateDisposition.Active, hired_at: null,
    }));
    expect(build(candidates)).toEqual([]);
  });
});
