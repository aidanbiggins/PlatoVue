/**
 * diagnosticsService tests
 *
 * Tests the pure generateDiagnostics function which produces
 * diagnostic findings from dashboard data. Each test covers one
 * diagnostic branch (zombie reqs, stalled reqs, HM latency, etc.)
 * using minimal fixture data cast via `as any`.
 */

import { detectDateSequenceIssues, generateDiagnostics, DiagnosticItem } from '../diagnosticsService';
import { ReqHealthStatus } from '../../types/dataHygieneTypes';
import type { ReqHealthAssessment, DataHygieneSummary } from '../../types/dataHygieneTypes';
import type { HiringManagerFriction } from '../../types/metrics';

// ── Fixture helpers ──────────────────────────────────────────────

function makeOverview(overrides: Record<string, any> = {}) {
  return {
    totalHires: 5,
    totalWeightedHires: 5,
    totalOffers: 6,
    totalOfferAcceptanceRate: 0.82,
    medianTTF: 40,
    stalledReqCount: 0,
    recruiterSummaries: [],
    recruiterPriorPeriods: {},
    ...overrides,
  } as any;
}

function makeHygiene(overrides: Partial<DataHygieneSummary> = {}): DataHygieneSummary {
  return {
    activeReqCount: 45,
    stalledReqCount: 0,
    zombieReqCount: 0,
    atRiskReqCount: 0,
    stagnantCandidateCount: 0,
    abandonedCandidateCount: 0,
    rawMedianTTF: 40,
    trueMedianTTF: 38,
    ttfDifferencePercent: 5,
    hygieneScore: 78,
    ...overrides,
  };
}

function makeReqAssessment(overrides: Partial<ReqHealthAssessment> = {}): ReqHealthAssessment {
  return {
    reqId: 'REQ-001',
    status: ReqHealthStatus.ACTIVE,
    daysSinceLastActivity: 5,
    daysOpen: 30,
    activeCandidateCount: 10,
    lastActivityDate: new Date().toISOString(),
    reasons: [],
    excludedFromMetrics: false,
    ...overrides,
  } as ReqHealthAssessment;
}

function makeHmFriction(overrides: Partial<HiringManagerFriction> = {}): HiringManagerFriction {
  return {
    hmId: 'HM-001',
    hmName: 'Test Manager',
    reqsInRange: 5,
    feedbackLatencyMedian: 48,
    decisionLatencyMedian: 72,
    offerAcceptanceRate: 0.75,
    hmWeight: 0.8,
    loopCount: 12,
    composition: {} as any,
    ...overrides,
  } as HiringManagerFriction;
}

function makeReq(id: string, title: string) {
  return { req_id: id, req_title: title } as any;
}

function makeCandidates(count: number, source: string = 'Inbound') {
  return Array.from({ length: count }, (_, i) => ({
    candidate_id: `CAN-${i}`,
    source,
  })) as any[];
}

function findById(items: DiagnosticItem[], id: string) {
  return items.find(d => d.id === id);
}

// ── Tests ────────────────────────────────────────────────────────

describe('generateDiagnostics', () => {
  describe('empty / null inputs', () => {
    it('returns empty array when all inputs are null/empty', () => {
      const result = generateDiagnostics(null, [], [], [], null, []);
      expect(result).toEqual([]);
    });

    it('returns empty array when overview is null and no hygiene', () => {
      const result = generateDiagnostics(null, [], [], [], null, []);
      expect(result).toHaveLength(0);
    });
  });

  describe('zombie requisitions', () => {
    it('emits critical diagnostic when zombieReqCount > 0', () => {
      const reqs = [makeReq('REQ-001', 'Senior Engineer')];
      const hygiene = makeHygiene({ zombieReqCount: 1 });
      const assessments = [makeReqAssessment({ reqId: 'REQ-001', status: ReqHealthStatus.ZOMBIE })];

      const result = generateDiagnostics(null, reqs, [], [], hygiene, assessments);

      const zombie = findById(result, 'zombie-reqs');
      expect(zombie).toBeDefined();
      expect(zombie!.category).toBe('critical');
      expect(zombie!.value).toBe(1);
      expect(zombie!.affectedItems).toContain('Senior Engineer');
    });

    it('caps affectedItems to 3 entries', () => {
      const reqs = Array.from({ length: 5 }, (_, i) => makeReq(`R-${i}`, `Req ${i}`));
      const assessments = reqs.map(r => makeReqAssessment({ reqId: r.req_id, status: ReqHealthStatus.ZOMBIE }));
      const hygiene = makeHygiene({ zombieReqCount: 5 });

      const result = generateDiagnostics(null, reqs, [], [], hygiene, assessments);

      const zombie = findById(result, 'zombie-reqs');
      expect(zombie!.affectedItems).toHaveLength(3);
    });

    it('falls back to reqId when req_title not found', () => {
      const hygiene = makeHygiene({ zombieReqCount: 1 });
      const assessments = [makeReqAssessment({ reqId: 'ORPHAN-1', status: ReqHealthStatus.ZOMBIE })];

      const result = generateDiagnostics(null, [], [], [], hygiene, assessments);

      const zombie = findById(result, 'zombie-reqs');
      expect(zombie!.affectedItems).toContain('ORPHAN-1');
    });

    it('does NOT emit when zombieReqCount is 0', () => {
      const hygiene = makeHygiene({ zombieReqCount: 0 });
      const result = generateDiagnostics(null, [], [], [], hygiene, []);
      expect(findById(result, 'zombie-reqs')).toBeUndefined();
    });
  });

  describe('stalled requisitions', () => {
    it('emits warning diagnostic when stalledReqCount > 0', () => {
      const reqs = [makeReq('REQ-002', 'Product Manager')];
      const hygiene = makeHygiene({ stalledReqCount: 1 });
      const assessments = [makeReqAssessment({ reqId: 'REQ-002', status: ReqHealthStatus.STALLED })];

      const result = generateDiagnostics(null, reqs, [], [], hygiene, assessments);

      const stalled = findById(result, 'stalled-reqs');
      expect(stalled).toBeDefined();
      expect(stalled!.category).toBe('warning');
      expect(stalled!.value).toBe(1);
      expect(stalled!.linkTo).toBe('bottlenecks');
    });

    it('does NOT emit when stalledReqCount is 0', () => {
      const hygiene = makeHygiene({ stalledReqCount: 0 });
      const result = generateDiagnostics(null, [], [], [], hygiene, []);
      expect(findById(result, 'stalled-reqs')).toBeUndefined();
    });
  });

  describe('HM friction diagnostics', () => {
    it('emits critical hm-overdue when feedbackLatencyMedian > 120 hours', () => {
      const hmFriction = [makeHmFriction({ hmName: 'Slow Hirer', feedbackLatencyMedian: 144 })];

      const result = generateDiagnostics(null, [], [], hmFriction, null, []);

      const overdue = findById(result, 'hm-overdue');
      expect(overdue).toBeDefined();
      expect(overdue!.category).toBe('critical');
      expect(overdue!.value).toBe(1);
      expect(overdue!.affectedItems[0]).toContain('Slow Hirer');
      expect(overdue!.affectedItems[0]).toContain('6.0d');
    });

    it('emits warning hm-slow when feedbackLatencyMedian 72-120 hours', () => {
      const hmFriction = [makeHmFriction({ hmName: 'Medium Hirer', feedbackLatencyMedian: 96 })];

      const result = generateDiagnostics(null, [], [], hmFriction, null, []);

      expect(findById(result, 'hm-overdue')).toBeUndefined();
      const slow = findById(result, 'hm-slow');
      expect(slow).toBeDefined();
      expect(slow!.category).toBe('warning');
      expect(slow!.affectedItems[0]).toContain('Medium Hirer');
    });

    it('does NOT emit hm-slow or hm-overdue when latency <= 72 hours', () => {
      const hmFriction = [makeHmFriction({ feedbackLatencyMedian: 48 })];

      const result = generateDiagnostics(null, [], [], hmFriction, null, []);

      expect(findById(result, 'hm-overdue')).toBeUndefined();
      expect(findById(result, 'hm-slow')).toBeUndefined();
    });

    it('emits hm-latency warning when avg latency > 3 days (72 hours)', () => {
      const hmFriction = [
        makeHmFriction({ feedbackLatencyMedian: 96 }),
        makeHmFriction({ feedbackLatencyMedian: 80 }),
      ];

      const result = generateDiagnostics(null, [], [], hmFriction, null, []);

      const latency = findById(result, 'hm-latency');
      expect(latency).toBeDefined();
      expect(latency!.category).toBe('warning');
      expect(latency!.value).toContain('days');
    });

    it('does NOT emit hm-latency when avg latency <= 3 days', () => {
      const hmFriction = [
        makeHmFriction({ feedbackLatencyMedian: 48 }),
        makeHmFriction({ feedbackLatencyMedian: 24 }),
      ];

      const result = generateDiagnostics(null, [], [], hmFriction, null, []);
      expect(findById(result, 'hm-latency')).toBeUndefined();
    });

    it('ignores HMs with null feedbackLatencyMedian in avg calculation', () => {
      const hmFriction = [
        makeHmFriction({ feedbackLatencyMedian: null }),
        makeHmFriction({ feedbackLatencyMedian: 48 }),
      ];

      const result = generateDiagnostics(null, [], [], hmFriction, null, []);
      // Avg is 48/1 = 48 hours = 2 days < 3 days → no hm-latency
      expect(findById(result, 'hm-latency')).toBeUndefined();
    });

    it('does NOT emit HM diagnostics for empty array', () => {
      const result = generateDiagnostics(null, [], [], [], null, []);
      expect(findById(result, 'hm-overdue')).toBeUndefined();
      expect(findById(result, 'hm-slow')).toBeUndefined();
      expect(findById(result, 'hm-latency')).toBeUndefined();
    });
  });

  describe('recruiter capacity', () => {
    it('emits critical recruiter-overload when activeReqLoad > 15', () => {
      const overview = makeOverview({
        recruiterSummaries: [
          { recruiterName: 'Alice', activeReqLoad: 18 },
          { recruiterName: 'Bob', activeReqLoad: 12 },
        ],
      });

      const result = generateDiagnostics(overview, [], [], [], null, []);

      const overload = findById(result, 'recruiter-overload');
      expect(overload).toBeDefined();
      expect(overload!.category).toBe('critical');
      expect(overload!.value).toBe(1);
      expect(overload!.affectedItems[0]).toContain('Alice');
      expect(overload!.affectedItems[0]).toContain('18 reqs');
    });

    it('does NOT emit when all recruiters are under 15 reqs', () => {
      const overview = makeOverview({
        recruiterSummaries: [{ recruiterName: 'Alice', activeReqLoad: 10 }],
      });

      const result = generateDiagnostics(overview, [], [], [], null, []);
      expect(findById(result, 'recruiter-overload')).toBeUndefined();
    });

    it('does NOT emit when overview is null', () => {
      const result = generateDiagnostics(null, [], [], [], null, []);
      expect(findById(result, 'recruiter-overload')).toBeUndefined();
    });
  });

  describe('offer acceptance rate', () => {
    it('emits critical accept-rate when rate < 60%', () => {
      const overview = makeOverview({ totalOfferAcceptanceRate: 0.5 });

      const result = generateDiagnostics(overview, [], [], [], null, []);

      const ar = findById(result, 'accept-rate');
      expect(ar).toBeDefined();
      expect(ar!.category).toBe('critical');
      expect(ar!.value).toBe('50%');
    });

    it('emits warning accept-rate when rate 60-80%', () => {
      const overview = makeOverview({ totalOfferAcceptanceRate: 0.7 });

      const result = generateDiagnostics(overview, [], [], [], null, []);

      const ar = findById(result, 'accept-rate');
      expect(ar!.category).toBe('warning');
      expect(ar!.value).toBe('70%');
    });

    it('emits success accept-rate-good when rate >= 85%', () => {
      const overview = makeOverview({ totalOfferAcceptanceRate: 0.9 });

      const result = generateDiagnostics(overview, [], [], [], null, []);

      expect(findById(result, 'accept-rate')).toBeUndefined();
      const good = findById(result, 'accept-rate-good');
      expect(good).toBeDefined();
      expect(good!.category).toBe('success');
      expect(good!.value).toBe('90%');
    });

    it('emits nothing when rate is 80-84% (neutral zone)', () => {
      const overview = makeOverview({ totalOfferAcceptanceRate: 0.82 });

      const result = generateDiagnostics(overview, [], [], [], null, []);

      expect(findById(result, 'accept-rate')).toBeUndefined();
      expect(findById(result, 'accept-rate-good')).toBeUndefined();
    });

    it('emits nothing when rate is null', () => {
      const overview = makeOverview({ totalOfferAcceptanceRate: null });

      const result = generateDiagnostics(overview, [], [], [], null, []);

      expect(findById(result, 'accept-rate')).toBeUndefined();
      expect(findById(result, 'accept-rate-good')).toBeUndefined();
    });
  });

  describe('time-to-fill', () => {
    it('emits critical ttf-slow when medianTTF > 60', () => {
      const overview = makeOverview({ medianTTF: 65 });

      const result = generateDiagnostics(overview, [], [], [], null, []);

      const ttf = findById(result, 'ttf-slow');
      expect(ttf).toBeDefined();
      expect(ttf!.category).toBe('critical');
      expect(ttf!.value).toBe('65 days');
    });

    it('emits warning ttf-slow when medianTTF 46-60', () => {
      const overview = makeOverview({ medianTTF: 50 });

      const result = generateDiagnostics(overview, [], [], [], null, []);

      const ttf = findById(result, 'ttf-slow');
      expect(ttf!.category).toBe('warning');
    });

    it('emits success ttf-good when medianTTF <= 35', () => {
      const overview = makeOverview({ medianTTF: 30 });

      const result = generateDiagnostics(overview, [], [], [], null, []);

      expect(findById(result, 'ttf-slow')).toBeUndefined();
      const good = findById(result, 'ttf-good');
      expect(good).toBeDefined();
      expect(good!.category).toBe('success');
      expect(good!.value).toBe('30 days');
    });

    it('emits nothing when medianTTF is in neutral zone (36-45)', () => {
      const overview = makeOverview({ medianTTF: 40 });

      const result = generateDiagnostics(overview, [], [], [], null, []);

      expect(findById(result, 'ttf-slow')).toBeUndefined();
      expect(findById(result, 'ttf-good')).toBeUndefined();
    });

    it('emits nothing when medianTTF is null', () => {
      const overview = makeOverview({ medianTTF: null });

      const result = generateDiagnostics(overview, [], [], [], null, []);

      expect(findById(result, 'ttf-slow')).toBeUndefined();
      expect(findById(result, 'ttf-good')).toBeUndefined();
    });
  });

  describe('source mix / referrals', () => {
    it('emits success referrals-strong when referral % > 25%', () => {
      const candidates = [
        ...makeCandidates(30, 'Referral'),
        ...makeCandidates(70, 'Inbound'),
      ];

      const result = generateDiagnostics(null, [], candidates, [], null, []);

      const strong = findById(result, 'referrals-strong');
      expect(strong).toBeDefined();
      expect(strong!.category).toBe('success');
      expect(strong!.value).toBe('30%');
    });

    it('emits info referrals-low when referral % < 10% and > 50 candidates', () => {
      const candidates = [
        ...makeCandidates(5, 'Referral'),
        ...makeCandidates(96, 'Inbound'),
      ];

      const result = generateDiagnostics(null, [], candidates, [], null, []);

      const low = findById(result, 'referrals-low');
      expect(low).toBeDefined();
      expect(low!.category).toBe('info');
      expect(low!.value).toBe('5%');
    });

    it('also matches "Employee Referral" source for referral count', () => {
      const candidates = [
        ...makeCandidates(30, 'Employee Referral'),
        ...makeCandidates(70, 'Inbound'),
      ];

      const result = generateDiagnostics(null, [], candidates, [], null, []);

      expect(findById(result, 'referrals-strong')).toBeDefined();
    });

    it('does NOT emit referrals-low when < 50 candidates', () => {
      const candidates = [
        ...makeCandidates(2, 'Referral'),
        ...makeCandidates(30, 'Inbound'),
      ];

      const result = generateDiagnostics(null, [], candidates, [], null, []);

      expect(findById(result, 'referrals-low')).toBeUndefined();
    });

    it('does NOT emit when candidates array is empty', () => {
      const result = generateDiagnostics(null, [], [], [], null, []);
      expect(findById(result, 'referrals-strong')).toBeUndefined();
      expect(findById(result, 'referrals-low')).toBeUndefined();
    });

    it('emits nothing when referral % is in neutral zone (10-25%)', () => {
      const candidates = [
        ...makeCandidates(15, 'Referral'),
        ...makeCandidates(85, 'Inbound'),
      ];

      const result = generateDiagnostics(null, [], candidates, [], null, []);

      expect(findById(result, 'referrals-strong')).toBeUndefined();
      expect(findById(result, 'referrals-low')).toBeUndefined();
    });
  });

  describe('linkTo navigation targets', () => {
    it('zombie-reqs links to overview', () => {
      const hygiene = makeHygiene({ zombieReqCount: 1 });
      const assessments = [makeReqAssessment({ status: ReqHealthStatus.ZOMBIE })];

      const result = generateDiagnostics(null, [], [], [], hygiene, assessments);
      expect(findById(result, 'zombie-reqs')!.linkTo).toBe('overview');
    });

    it('stalled-reqs links to bottlenecks', () => {
      const hygiene = makeHygiene({ stalledReqCount: 1 });
      const assessments = [makeReqAssessment({ status: ReqHealthStatus.STALLED })];

      const result = generateDiagnostics(null, [], [], [], hygiene, assessments);
      expect(findById(result, 'stalled-reqs')!.linkTo).toBe('bottlenecks');
    });

    it('HM friction links to hm-friction', () => {
      const hmFriction = [makeHmFriction({ feedbackLatencyMedian: 144 })];
      const result = generateDiagnostics(null, [], [], hmFriction, null, []);
      expect(findById(result, 'hm-overdue')!.linkTo).toBe('hm-friction');
    });

    it('accept-rate links to quality', () => {
      const overview = makeOverview({ totalOfferAcceptanceRate: 0.5 });
      const result = generateDiagnostics(overview, [], [], [], null, []);
      expect(findById(result, 'accept-rate')!.linkTo).toBe('quality');
    });

    it('ttf-slow links to velocity', () => {
      const overview = makeOverview({ medianTTF: 65 });
      const result = generateDiagnostics(overview, [], [], [], null, []);
      expect(findById(result, 'ttf-slow')!.linkTo).toBe('velocity');
    });

    it('referrals-strong links to source-mix', () => {
      const candidates = [...makeCandidates(30, 'Referral'), ...makeCandidates(70, 'Inbound')];
      const result = generateDiagnostics(null, [], candidates, [], null, []);
      expect(findById(result, 'referrals-strong')!.linkTo).toBe('source-mix');
    });
  });

  describe('combined scenarios', () => {
    it('emits multiple diagnostics when multiple issues exist', () => {
      const overview = makeOverview({
        totalOfferAcceptanceRate: 0.5,
        medianTTF: 65,
        recruiterSummaries: [{ recruiterName: 'Alice', activeReqLoad: 20 }],
      });
      const hygiene = makeHygiene({ zombieReqCount: 2, stalledReqCount: 3 });
      const assessments = [
        makeReqAssessment({ reqId: 'R1', status: ReqHealthStatus.ZOMBIE }),
        makeReqAssessment({ reqId: 'R2', status: ReqHealthStatus.ZOMBIE }),
        makeReqAssessment({ reqId: 'R3', status: ReqHealthStatus.STALLED }),
      ];
      const hmFriction = [makeHmFriction({ feedbackLatencyMedian: 144 })];

      const result = generateDiagnostics(overview, [], [], hmFriction, hygiene, assessments);

      expect(findById(result, 'zombie-reqs')).toBeDefined();
      expect(findById(result, 'stalled-reqs')).toBeDefined();
      expect(findById(result, 'hm-overdue')).toBeDefined();
      expect(findById(result, 'recruiter-overload')).toBeDefined();
      expect(findById(result, 'accept-rate')).toBeDefined();
      expect(findById(result, 'ttf-slow')).toBeDefined();
      expect(result.length).toBeGreaterThanOrEqual(6);
    });

    it('emits all success diagnostics when everything is healthy', () => {
      const overview = makeOverview({
        totalOfferAcceptanceRate: 0.92,
        medianTTF: 28,
        recruiterSummaries: [{ recruiterName: 'Alice', activeReqLoad: 8 }],
      });
      const candidates = [...makeCandidates(30, 'Referral'), ...makeCandidates(70, 'Inbound')];

      const result = generateDiagnostics(overview, [], candidates, [], null, []);

      const categories = result.map(d => d.category);
      expect(categories).not.toContain('critical');
      expect(categories).not.toContain('warning');
      expect(findById(result, 'accept-rate-good')).toBeDefined();
      expect(findById(result, 'ttf-good')).toBeDefined();
      expect(findById(result, 'referrals-strong')).toBeDefined();
    });
  });
});

// ── detectDateSequenceIssues ─────────────────────────────────────

describe('detectDateSequenceIssues', () => {
  const APPLIED = new Date('2026-03-01T00:00:00.000Z');
  const BEFORE_APPLIED = new Date('2026-02-01T00:00:00.000Z');
  const AFTER_APPLIED = new Date('2026-04-01T00:00:00.000Z');
  const REQ_OPENED = new Date('2026-02-15T00:00:00.000Z');
  const EARLY = new Date('2026-01-01T00:00:00.000Z');

  function seqReq(overrides: Record<string, any> = {}) {
    return {
      req_id: 'REQ-1',
      req_number: 'JR100',
      req_title: 'Process Engineer',
      opened_at: REQ_OPENED,
      closed_at: null,
      ...overrides,
    } as any;
  }

  function seqCandidate(overrides: Record<string, any> = {}) {
    return {
      candidate_id: 'CAN-clean',
      req_id: 'REQ-1',
      name: 'Should Never Appear',
      applied_at: APPLIED,
      hired_at: null,
      offer_extended_at: null,
      offer_accepted_at: null,
      rejected_at: null,
      withdrawn_at: null,
      ...overrides,
    } as any;
  }

  function issueFor(issues: ReturnType<typeof detectDateSequenceIssues>, ruleId: string) {
    const found = issues.find(i => i.ruleId === ruleId);
    if (!found) throw new Error(`no rule ${ruleId}`);
    return found;
  }

  it('counts one violation per rule and names the offending record', () => {
    // Every candidate breaks exactly one rule; the last req closes before it opened.
    const requisitions = [
      seqReq(),
      seqReq({ req_id: 'REQ-2', req_number: 'JR200', closed_at: BEFORE_APPLIED, opened_at: APPLIED }),
    ];
    const candidates = [
      seqCandidate({ candidate_id: 'CAN-offer', offer_extended_at: BEFORE_APPLIED }),
      // hired after the req opened but before this candidate applied
      seqCandidate({ candidate_id: 'CAN-hire-apply', hired_at: APPLIED, applied_at: AFTER_APPLIED }),
      // applied first, hired before the req itself opened
      seqCandidate({ candidate_id: 'CAN-hire-req', hired_at: BEFORE_APPLIED, applied_at: EARLY }),
      seqCandidate({ candidate_id: 'CAN-reject', rejected_at: BEFORE_APPLIED }),
      seqCandidate({ candidate_id: 'CAN-withdraw', withdrawn_at: BEFORE_APPLIED }),
      seqCandidate({
        candidate_id: 'CAN-accept',
        offer_extended_at: AFTER_APPLIED,
        offer_accepted_at: APPLIED,
      }),
    ];

    const issues = detectDateSequenceIssues(requisitions, candidates);

    expect(issueFor(issues, 'OFFER_BEFORE_APPLIED').count).toBe(1);
    expect(issueFor(issues, 'HIRE_BEFORE_APPLIED').count).toBe(1);
    expect(issueFor(issues, 'HIRE_BEFORE_REQ_OPENED').count).toBe(1);
    expect(issueFor(issues, 'EXIT_BEFORE_APPLIED').count).toBe(2); // rejection + withdrawal
    expect(issueFor(issues, 'OFFER_ACCEPTED_BEFORE_EXTENDED').count).toBe(1);
    expect(issueFor(issues, 'REQ_CLOSED_BEFORE_OPENED').count).toBe(1);

    expect(issueFor(issues, 'OFFER_BEFORE_APPLIED').samples).toEqual([
      { reqLabel: 'JR100', candidateId: 'CAN-offer' },
    ]);
    expect(issueFor(issues, 'HIRE_BEFORE_REQ_OPENED').samples).toEqual([
      { reqLabel: 'JR100', candidateId: 'CAN-hire-req' },
    ]);
    expect(issueFor(issues, 'REQ_CLOSED_BEFORE_OPENED').samples).toEqual([
      { reqLabel: 'JR200', candidateId: null },
    ]);
  });

  it('never puts a candidate name in a sample', () => {
    const issues = detectDateSequenceIssues(
      [seqReq()],
      [seqCandidate({ candidate_id: 'CAN-offer', offer_extended_at: BEFORE_APPLIED })]
    );
    const serialized = JSON.stringify(issues);
    expect(serialized).not.toContain('Should Never Appear');
  });

  it('reports zero, not null, for a clean fixture where the rule could be checked', () => {
    const candidates = [
      seqCandidate({
        candidate_id: 'CAN-good',
        offer_extended_at: AFTER_APPLIED,
        offer_accepted_at: AFTER_APPLIED,
        hired_at: AFTER_APPLIED,
        rejected_at: AFTER_APPLIED,
        withdrawn_at: AFTER_APPLIED,
      }),
    ];
    const issues = detectDateSequenceIssues([seqReq({ closed_at: AFTER_APPLIED })], candidates);

    issues.forEach(issue => {
      expect(issue.count).toBe(0);
      expect(issue.samples).toEqual([]);
    });
  });

  it('reports null when a rule has nothing to evaluate', () => {
    // No offers, no hires, no terminal dates, no close date anywhere.
    const issues = detectDateSequenceIssues([seqReq()], [seqCandidate()]);

    expect(issueFor(issues, 'OFFER_BEFORE_APPLIED').count).toBeNull();
    expect(issueFor(issues, 'OFFER_BEFORE_APPLIED').evaluated).toBe(0);
    expect(issueFor(issues, 'HIRE_BEFORE_APPLIED').count).toBeNull();
    expect(issueFor(issues, 'HIRE_BEFORE_REQ_OPENED').count).toBeNull();
    expect(issueFor(issues, 'EXIT_BEFORE_APPLIED').count).toBeNull();
    expect(issueFor(issues, 'OFFER_ACCEPTED_BEFORE_EXTENDED').count).toBeNull();
    expect(issueFor(issues, 'REQ_CLOSED_BEFORE_OPENED').count).toBeNull();
  });

  it('falls back to the internal req id when the ATS supplied no req number', () => {
    const issues = detectDateSequenceIssues(
      [seqReq({ req_number: null })],
      [seqCandidate({ candidate_id: 'CAN-offer', offer_extended_at: BEFORE_APPLIED })]
    );
    expect(issueFor(issues, 'OFFER_BEFORE_APPLIED').samples[0].reqLabel).toBe('REQ-1');
  });

  it('caps the sample list at 25 while still counting every violation', () => {
    const candidates = Array.from({ length: 40 }, (_, i) =>
      seqCandidate({ candidate_id: `CAN-${i}`, offer_extended_at: BEFORE_APPLIED })
    );
    const issue = issueFor(detectDateSequenceIssues([seqReq()], candidates), 'OFFER_BEFORE_APPLIED');

    expect(issue.count).toBe(40);
    expect(issue.evaluated).toBe(40);
    expect(issue.samples).toHaveLength(25);
  });
});
