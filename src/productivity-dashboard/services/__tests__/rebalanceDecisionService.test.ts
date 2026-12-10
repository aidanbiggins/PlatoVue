/**
 * Tests for rebalanceDecisionService
 *
 * Covers: week key generation, decision ID determinism, CRUD round-trip,
 * computeDecisionMetrics scenarios, CSV/clipboard formatting.
 */

import {
  getCurrentWeekKey,
  generateDecisionId,
  loadDecisionStore,
  saveDecision,
  loadWeekDecisions,
  loadAllDecisions,
  snapshotRealizedUtilizations,
  getRealizedUtilizations,
  clearDecisionStore,
  computeDecisionMetrics,
  formatDecisionsForCSV,
  formatDecisionsForClipboard,
  formatMeetingPack,
  createPendingDecision,
  applyDecision,
  snapshotRecommendation,
  updateFollowThrough,
  computeFollowThroughSummary,
  snapshotCapacityWeek,
  getCapacitySnapshot,
  getPreviousWeekKey,
  computeUtilizationSpread,
  computeProjectedSpread,
} from '../rebalanceDecisionService';
import { RebalanceDecision } from '../../types/rebalanceDecisionTypes';
import { RebalanceRecommendation } from '../../types/capacityTypes';

// ===== HELPERS =====

const DATASET_ID = 'test_dataset_1';

function makeRec(overrides: Partial<RebalanceRecommendation> = {}): RebalanceRecommendation {
  return {
    reqId: 'REQ-100',
    reqTitle: 'Senior Backend Engineer',
    fromRecruiterId: 'rec-alice',
    fromRecruiterName: 'Alice Chen',
    fromUtilization: 1.28,
    toRecruiterId: 'rec-bob',
    toRecruiterName: 'Bob Kim',
    toUtilization: 0.72,
    rationale: 'Alice is overloaded; Bob has capacity',
    fitScoreImprovement: 0.15,
    demandImpact: 14.2,
    rank: 1,
    ...overrides,
  };
}

function makeDecision(overrides: Partial<RebalanceDecision> = {}): RebalanceDecision {
  return {
    decision_id: 'dec_abc123',
    week_key: '2026-W08',
    recommendation: snapshotRecommendation(makeRec()),
    status: 'PENDING',
    reason: null,
    shown_at: '2026-02-16T10:00:00.000Z',
    decided_at: null,
    projected_utilizations: {
      from_recruiter_util_after: 0.92,
      to_recruiter_util_after: 1.08,
    },
    owner: null,
    due_date: null,
    follow_through_status: null,
    follow_through_note: null,
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
});

// ===== WEEK KEY =====

describe('getCurrentWeekKey', () => {
  it('returns correct ISO week for a known Monday', () => {
    // 2026-02-16 is a Monday in week 8
    const result = getCurrentWeekKey(new Date(2026, 1, 16));
    expect(result).toBe('2026-W08');
  });

  it('returns correct ISO week for a known Sunday', () => {
    // 2026-02-22 is a Sunday, still week 8
    const result = getCurrentWeekKey(new Date(2026, 1, 22));
    expect(result).toBe('2026-W08');
  });

  it('handles year boundary (Dec 31 in ISO week 1 of next year)', () => {
    // 2025-12-29 (Monday) is ISO week 1 of 2026
    const result = getCurrentWeekKey(new Date(2025, 11, 29));
    expect(result).toBe('2026-W01');
  });

  it('handles Jan 1 in previous year ISO week', () => {
    // 2026-01-01 (Thursday) is ISO week 1 of 2026
    const result = getCurrentWeekKey(new Date(2026, 0, 1));
    expect(result).toBe('2026-W01');
  });

  it('handles mid-year date', () => {
    // 2026-07-15 (Wednesday) should be week 29
    const result = getCurrentWeekKey(new Date(2026, 6, 15));
    expect(result).toBe('2026-W29');
  });

  it('pads single-digit week numbers', () => {
    // 2026-01-05 (Monday) is week 2
    const result = getCurrentWeekKey(new Date(2026, 0, 5));
    expect(result).toBe('2026-W02');
  });
});

// ===== DECISION ID =====

describe('generateDecisionId', () => {
  it('produces deterministic output for same inputs', () => {
    const id1 = generateDecisionId('REQ-1', '2026-W08', 'rec-a', 'rec-b');
    const id2 = generateDecisionId('REQ-1', '2026-W08', 'rec-a', 'rec-b');
    expect(id1).toBe(id2);
  });

  it('produces different IDs for different inputs', () => {
    const id1 = generateDecisionId('REQ-1', '2026-W08', 'rec-a', 'rec-b');
    const id2 = generateDecisionId('REQ-2', '2026-W08', 'rec-a', 'rec-b');
    expect(id1).not.toBe(id2);
  });

  it('produces different IDs for different weeks', () => {
    const id1 = generateDecisionId('REQ-1', '2026-W08', 'rec-a', 'rec-b');
    const id2 = generateDecisionId('REQ-1', '2026-W09', 'rec-a', 'rec-b');
    expect(id1).not.toBe(id2);
  });

  it('starts with dec_ prefix', () => {
    const id = generateDecisionId('REQ-1', '2026-W08', 'rec-a', 'rec-b');
    expect(id).toMatch(/^dec_/);
  });
});

// ===== SNAPSHOT =====

describe('snapshotRecommendation', () => {
  it('copies all fields from recommendation', () => {
    const rec = makeRec();
    const snapshot = snapshotRecommendation(rec);
    expect(snapshot.reqId).toBe(rec.reqId);
    expect(snapshot.reqTitle).toBe(rec.reqTitle);
    expect(snapshot.fromRecruiterId).toBe(rec.fromRecruiterId);
    expect(snapshot.toRecruiterId).toBe(rec.toRecruiterId);
    expect(snapshot.demandImpact).toBe(rec.demandImpact);
    expect(snapshot.rank).toBe(rec.rank);
  });

  it('omits fitScoreImprovement (not part of snapshot)', () => {
    const rec = makeRec();
    const snapshot = snapshotRecommendation(rec);
    expect(snapshot).not.toHaveProperty('fitScoreImprovement');
  });
});

// ===== CRUD =====

describe('persistence round-trip', () => {
  it('loadDecisionStore returns null when empty', () => {
    expect(loadDecisionStore(DATASET_ID)).toBeNull();
  });

  it('saveDecision + loadDecisionStore round-trips', () => {
    const decision = makeDecision();
    saveDecision(DATASET_ID, decision);

    const store = loadDecisionStore(DATASET_ID);
    expect(store).not.toBeNull();
    expect(store!.weeks['2026-W08']).toBeDefined();
    expect(store!.weeks['2026-W08'].decisions['dec_abc123']).toEqual(decision);
  });

  it('saveDecision upserts existing decision', () => {
    const decision = makeDecision();
    saveDecision(DATASET_ID, decision);

    const updated = { ...decision, status: 'ACCEPTED' as const, decided_at: '2026-02-17T15:00:00.000Z' };
    saveDecision(DATASET_ID, updated);

    const store = loadDecisionStore(DATASET_ID);
    expect(store!.weeks['2026-W08'].decisions['dec_abc123'].status).toBe('ACCEPTED');
  });

  it('saves decisions across multiple weeks', () => {
    const d1 = makeDecision({ week_key: '2026-W07', decision_id: 'dec_w7' });
    const d2 = makeDecision({ week_key: '2026-W08', decision_id: 'dec_w8' });
    saveDecision(DATASET_ID, d1);
    saveDecision(DATASET_ID, d2);

    const store = loadDecisionStore(DATASET_ID);
    expect(Object.keys(store!.weeks)).toHaveLength(2);
  });

  it('loadWeekDecisions returns only decisions for that week', () => {
    const d1 = makeDecision({ week_key: '2026-W07', decision_id: 'dec_w7' });
    const d2 = makeDecision({ week_key: '2026-W08', decision_id: 'dec_w8' });
    saveDecision(DATASET_ID, d1);
    saveDecision(DATASET_ID, d2);

    const w7 = loadWeekDecisions(DATASET_ID, '2026-W07');
    expect(w7).toHaveLength(1);
    expect(w7[0].decision_id).toBe('dec_w7');
  });

  it('loadWeekDecisions returns empty array for missing week', () => {
    expect(loadWeekDecisions(DATASET_ID, '2099-W01')).toEqual([]);
  });

  it('loadAllDecisions returns decisions across all weeks', () => {
    const d1 = makeDecision({ week_key: '2026-W07', decision_id: 'dec_w7' });
    const d2 = makeDecision({ week_key: '2026-W08', decision_id: 'dec_w8' });
    saveDecision(DATASET_ID, d1);
    saveDecision(DATASET_ID, d2);

    const all = loadAllDecisions(DATASET_ID);
    expect(all).toHaveLength(2);
  });

  it('clearDecisionStore removes all data', () => {
    saveDecision(DATASET_ID, makeDecision());
    clearDecisionStore(DATASET_ID);
    expect(loadDecisionStore(DATASET_ID)).toBeNull();
  });
});

// ===== REALIZED UTILIZATIONS =====

describe('realized utilizations', () => {
  it('snapshots and retrieves utilizations for a week', () => {
    saveDecision(DATASET_ID, makeDecision());

    const utils = { 'rec-alice': 0.95, 'rec-bob': 1.05 };
    snapshotRealizedUtilizations(DATASET_ID, '2026-W08', utils);

    const result = getRealizedUtilizations(DATASET_ID, '2026-W08');
    expect(result).toEqual(utils);
  });

  it('returns null for missing week', () => {
    expect(getRealizedUtilizations(DATASET_ID, '2099-W01')).toBeNull();
  });

  it('does not overwrite decisions when snapshotting', () => {
    const decision = makeDecision();
    saveDecision(DATASET_ID, decision);
    snapshotRealizedUtilizations(DATASET_ID, '2026-W08', { 'rec-alice': 0.95 });

    const weekDecisions = loadWeekDecisions(DATASET_ID, '2026-W08');
    expect(weekDecisions).toHaveLength(1);
    expect(weekDecisions[0].decision_id).toBe(decision.decision_id);
  });
});

// ===== CREATE & APPLY DECISIONS =====

describe('createPendingDecision', () => {
  it('creates a PENDING decision with projected utilizations', () => {
    const rec = makeRec({ demandImpact: 10 });
    const decision = createPendingDecision(rec, '2026-W08', 40, 40);

    expect(decision.status).toBe('PENDING');
    expect(decision.reason).toBeNull();
    expect(decision.decided_at).toBeNull();
    expect(decision.week_key).toBe('2026-W08');
    expect(decision.recommendation.reqId).toBe('REQ-100');
    // from: 1.28 - 10/40 = 1.03, to: 0.72 + 10/40 = 0.97
    expect(decision.projected_utilizations.from_recruiter_util_after).toBeCloseTo(1.03, 1);
    expect(decision.projected_utilizations.to_recruiter_util_after).toBeCloseTo(0.97, 1);
  });

  it('initializes follow-through fields as null', () => {
    const rec = makeRec();
    const decision = createPendingDecision(rec, '2026-W08', 40, 40);
    expect(decision.owner).toBeNull();
    expect(decision.due_date).toBeNull();
    expect(decision.follow_through_status).toBeNull();
    expect(decision.follow_through_note).toBeNull();
  });

  it('floors from_recruiter_util_after at 0', () => {
    const rec = makeRec({ demandImpact: 100, fromUtilization: 0.5 });
    const decision = createPendingDecision(rec, '2026-W08', 40, 40);
    expect(decision.projected_utilizations.from_recruiter_util_after).toBe(0);
  });

  it('handles zero capacity hours gracefully', () => {
    const rec = makeRec();
    const decision = createPendingDecision(rec, '2026-W08', 0, 0);
    expect(decision.projected_utilizations.from_recruiter_util_after).toBe(rec.fromUtilization);
    expect(decision.projected_utilizations.to_recruiter_util_after).toBe(rec.toUtilization);
  });
});

describe('applyDecision', () => {
  it('sets status and decided_at for ACCEPTED', () => {
    const pending = makeDecision();
    const accepted = applyDecision(pending, 'ACCEPTED', null);
    expect(accepted.status).toBe('ACCEPTED');
    expect(accepted.decided_at).not.toBeNull();
    expect(accepted.reason).toBeNull();
  });

  it('sets status, reason, and decided_at for REJECTED', () => {
    const pending = makeDecision();
    const rejected = applyDecision(pending, 'REJECTED', 'Not a good fit');
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.reason).toBe('Not a good fit');
    expect(rejected.decided_at).not.toBeNull();
  });

  it('preserves other fields', () => {
    const pending = makeDecision();
    const accepted = applyDecision(pending, 'ACCEPTED', null);
    expect(accepted.decision_id).toBe(pending.decision_id);
    expect(accepted.week_key).toBe(pending.week_key);
    expect(accepted.shown_at).toBe(pending.shown_at);
    expect(accepted.recommendation).toEqual(pending.recommendation);
  });
});

// ===== METRICS =====

describe('computeDecisionMetrics', () => {
  it('returns nulls for empty input', () => {
    const metrics = computeDecisionMetrics([]);
    expect(metrics.percent_decided).toBeNull();
    expect(metrics.percent_accepted).toBeNull();
    expect(metrics.median_time_to_decision_hours).toBeNull();
    expect(metrics.median_predicted_vs_realized_delta).toBeNull();
    expect(metrics.sample_sizes.total_shown).toBe(0);
  });

  it('computes % decided (accepted + rejected out of total shown)', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z' }),
      makeDecision({ decision_id: 'd2', status: 'REJECTED', decided_at: '2026-02-17T16:00:00.000Z' }),
      makeDecision({ decision_id: 'd3', status: 'DEFERRED', decided_at: '2026-02-17T17:00:00.000Z' }),
      makeDecision({ decision_id: 'd4', status: 'PENDING' }),
    ];
    const metrics = computeDecisionMetrics(decisions);
    expect(metrics.percent_decided).toBe(50); // 2 decided out of 4
  });

  it('computes % accepted (of decided)', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z' }),
      makeDecision({ decision_id: 'd2', status: 'REJECTED', decided_at: '2026-02-17T16:00:00.000Z' }),
      makeDecision({ decision_id: 'd3', status: 'REJECTED', decided_at: '2026-02-17T17:00:00.000Z' }),
    ];
    const metrics = computeDecisionMetrics(decisions);
    expect(metrics.percent_accepted).toBe(33); // 1 accepted of 3 decided
  });

  it('all accepted returns 100% for both metrics', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z' }),
      makeDecision({ decision_id: 'd2', status: 'ACCEPTED', decided_at: '2026-02-17T16:00:00.000Z' }),
    ];
    const metrics = computeDecisionMetrics(decisions);
    expect(metrics.percent_decided).toBe(100);
    expect(metrics.percent_accepted).toBe(100);
  });

  it('all rejected returns 0% accepted', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'REJECTED', decided_at: '2026-02-17T15:00:00.000Z' }),
    ];
    const metrics = computeDecisionMetrics(decisions);
    expect(metrics.percent_decided).toBe(100);
    expect(metrics.percent_accepted).toBe(0);
  });

  it('computes median time to decision', () => {
    const decisions = [
      makeDecision({
        decision_id: 'd1',
        status: 'ACCEPTED',
        shown_at: '2026-02-16T10:00:00.000Z',
        decided_at: '2026-02-16T12:00:00.000Z', // 2 hours
      }),
      makeDecision({
        decision_id: 'd2',
        status: 'REJECTED',
        shown_at: '2026-02-16T10:00:00.000Z',
        decided_at: '2026-02-16T14:00:00.000Z', // 4 hours
      }),
      makeDecision({
        decision_id: 'd3',
        status: 'ACCEPTED',
        shown_at: '2026-02-16T10:00:00.000Z',
        decided_at: '2026-02-16T16:00:00.000Z', // 6 hours
      }),
    ];
    const metrics = computeDecisionMetrics(decisions);
    expect(metrics.median_time_to_decision_hours).toBe(4); // median of [2, 4, 6]
  });

  it('computes predicted vs realized delta', () => {
    const decisions = [
      makeDecision({
        decision_id: 'd1',
        status: 'ACCEPTED',
        decided_at: '2026-02-17T15:00:00.000Z',
        projected_utilizations: {
          from_recruiter_util_after: 0.90,
          to_recruiter_util_after: 1.05,
        },
      }),
    ];
    const realized = {
      '2026-W08': {
        'rec-alice': 0.95, // delta = |0.90 - 0.95| = 0.05
        'rec-bob': 1.02,   // delta = |1.05 - 1.02| = 0.03
      },
    };
    const metrics = computeDecisionMetrics(decisions, realized);
    // median of [0.05, 0.03] = 0.04
    expect(metrics.median_predicted_vs_realized_delta).toBe(0.04);
    expect(metrics.sample_sizes.realized_pairs).toBe(2);
  });

  it('returns null for metric #4 when no realized data', () => {
    const decisions = [
      makeDecision({
        decision_id: 'd1',
        status: 'ACCEPTED',
        decided_at: '2026-02-17T15:00:00.000Z',
      }),
    ];
    const metrics = computeDecisionMetrics(decisions);
    expect(metrics.median_predicted_vs_realized_delta).toBeNull();
    expect(metrics.sample_sizes.realized_pairs).toBe(0);
  });

  it('filters by weekFilter when provided', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', week_key: '2026-W07', status: 'ACCEPTED', decided_at: '2026-02-10T15:00:00.000Z' }),
      makeDecision({ decision_id: 'd2', week_key: '2026-W08', status: 'PENDING' }),
    ];
    const metrics = computeDecisionMetrics(decisions, undefined, '2026-W07');
    expect(metrics.sample_sizes.total_shown).toBe(1);
    expect(metrics.percent_decided).toBe(100);
  });
});

// ===== CSV FORMAT =====

describe('formatDecisionsForCSV', () => {
  it('returns correct headers', () => {
    const { headers } = formatDecisionsForCSV([]);
    expect(headers).toContain('Week');
    expect(headers).toContain('Req ID');
    expect(headers).toContain('Decision');
    expect(headers).toContain('Reason');
    expect(headers).toHaveLength(17);
  });

  it('formats decision rows correctly', () => {
    const decision = makeDecision({
      status: 'REJECTED',
      reason: 'Not a good fit',
      decided_at: '2026-02-17T15:00:00.000Z',
    });
    const { rows } = formatDecisionsForCSV([decision]);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row[0]).toBe('2026-W08'); // Week
    expect(row[1]).toBe(1); // Rank
    expect(row[2]).toBe('REQ-100'); // Req ID
    expect(row[8]).toBe('REJECTED'); // Decision
    expect(row[9]).toBe('Not a good fit'); // Reason
  });

  it('formats utilization as percentage integer', () => {
    const decision = makeDecision();
    const { rows } = formatDecisionsForCSV([decision]);
    expect(rows[0][5]).toBe(128); // 1.28 * 100
    expect(rows[0][7]).toBe(72);  // 0.72 * 100
  });
});

// ===== CLIPBOARD FORMAT =====

describe('formatDecisionsForClipboard', () => {
  it('includes week header', () => {
    const text = formatDecisionsForClipboard([], '2026-W08');
    expect(text).toContain('2026-W08');
  });

  it('groups decisions by status', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z' }),
      makeDecision({
        decision_id: 'd2',
        status: 'REJECTED',
        decided_at: '2026-02-17T16:00:00.000Z',
        reason: 'No capacity',
        recommendation: snapshotRecommendation(makeRec({ reqId: 'REQ-200', reqTitle: 'PM', rank: 2 })),
      }),
    ];
    const text = formatDecisionsForClipboard(decisions, '2026-W08');

    expect(text).toContain('ACCEPTED (1):');
    expect(text).toContain('REJECTED (1):');
    expect(text).toContain('DEFERRED (0):');
    expect(text).toContain('PENDING (0):');
  });

  it('shows impact for accepted decisions', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z' }),
    ];
    const text = formatDecisionsForClipboard(decisions, '2026-W08');
    expect(text).toContain('Impact: 14.2 hrs/week relief');
  });

  it('shows reason for rejected decisions', () => {
    const decisions = [
      makeDecision({
        decision_id: 'd1',
        status: 'REJECTED',
        reason: 'Bad timing',
        decided_at: '2026-02-17T16:00:00.000Z',
      }),
    ];
    const text = formatDecisionsForClipboard(decisions, '2026-W08');
    expect(text).toContain('Reason: Bad timing');
  });

  it('includes summary line', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z' }),
      makeDecision({ decision_id: 'd2', status: 'PENDING' }),
    ];
    const text = formatDecisionsForClipboard(decisions, '2026-W08');
    expect(text).toContain('Decided: 1/2 (50%)');
    expect(text).toContain('Accepted: 1/1 (100%)');
  });

  it('only includes decisions for the specified week', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', week_key: '2026-W07', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z' }),
      makeDecision({ decision_id: 'd2', week_key: '2026-W08', status: 'PENDING' }),
    ];
    const text = formatDecisionsForClipboard(decisions, '2026-W08');
    expect(text).toContain('ACCEPTED (0):');
    expect(text).toContain('PENDING (1):');
  });

  it('includes follow-through details for accepted decisions', () => {
    const decisions = [
      makeDecision({
        decision_id: 'd1',
        status: 'ACCEPTED',
        decided_at: '2026-02-17T15:00:00.000Z',
        owner: 'Jane Doe',
        due_date: '2026-02-21',
        follow_through_status: 'in_progress',
        follow_through_note: 'Reassigned in ATS',
      }),
    ];
    const text = formatDecisionsForClipboard(decisions, '2026-W08');
    expect(text).toContain('Owner: Jane Doe');
    expect(text).toContain('Due: 2026-02-21');
    expect(text).toContain('Follow-through: in_progress');
    expect(text).toContain('Note: Reassigned in ATS');
  });
});

// ===== FOLLOW-THROUGH =====

describe('updateFollowThrough', () => {
  it('updates owner on a saved decision', () => {
    const decision = makeDecision();
    saveDecision(DATASET_ID, decision);

    updateFollowThrough(DATASET_ID, 'dec_abc123', '2026-W08', { owner: 'Jane' });

    const loaded = loadWeekDecisions(DATASET_ID, '2026-W08');
    expect(loaded[0].owner).toBe('Jane');
  });

  it('updates due_date', () => {
    const decision = makeDecision();
    saveDecision(DATASET_ID, decision);

    updateFollowThrough(DATASET_ID, 'dec_abc123', '2026-W08', { due_date: '2026-02-21' });

    const loaded = loadWeekDecisions(DATASET_ID, '2026-W08');
    expect(loaded[0].due_date).toBe('2026-02-21');
  });

  it('updates follow_through_status', () => {
    const decision = makeDecision();
    saveDecision(DATASET_ID, decision);

    updateFollowThrough(DATASET_ID, 'dec_abc123', '2026-W08', { follow_through_status: 'in_progress' });

    const loaded = loadWeekDecisions(DATASET_ID, '2026-W08');
    expect(loaded[0].follow_through_status).toBe('in_progress');
  });

  it('updates follow_through_note', () => {
    const decision = makeDecision();
    saveDecision(DATASET_ID, decision);

    updateFollowThrough(DATASET_ID, 'dec_abc123', '2026-W08', { follow_through_note: 'Done in ATS' });

    const loaded = loadWeekDecisions(DATASET_ID, '2026-W08');
    expect(loaded[0].follow_through_note).toBe('Done in ATS');
  });

  it('handles partial updates without clobbering other fields', () => {
    const decision = makeDecision({ owner: 'Alice', follow_through_note: 'Started' });
    saveDecision(DATASET_ID, decision);

    updateFollowThrough(DATASET_ID, 'dec_abc123', '2026-W08', { follow_through_status: 'done' });

    const loaded = loadWeekDecisions(DATASET_ID, '2026-W08');
    expect(loaded[0].owner).toBe('Alice');
    expect(loaded[0].follow_through_note).toBe('Started');
    expect(loaded[0].follow_through_status).toBe('done');
  });

  it('clears a field by setting it to null', () => {
    const decision = makeDecision({ owner: 'Alice' });
    saveDecision(DATASET_ID, decision);

    updateFollowThrough(DATASET_ID, 'dec_abc123', '2026-W08', { owner: null });

    const loaded = loadWeekDecisions(DATASET_ID, '2026-W08');
    expect(loaded[0].owner).toBeNull();
  });

  it('no-ops for missing decision', () => {
    saveDecision(DATASET_ID, makeDecision());
    // Should not throw
    updateFollowThrough(DATASET_ID, 'nonexistent', '2026-W08', { owner: 'Jane' });

    const loaded = loadWeekDecisions(DATASET_ID, '2026-W08');
    expect(loaded[0].owner).toBeNull(); // unchanged
  });
});

// ===== FOLLOW-THROUGH SUMMARY =====

describe('computeFollowThroughSummary', () => {
  it('returns all zeros for empty input', () => {
    const summary = computeFollowThroughSummary([]);
    expect(summary).toEqual({ open: 0, in_progress: 0, done: 0, overdue: 0, decisionIds: { open: [], in_progress: [], done: [], overdue: [] } });
  });

  it('only counts accepted decisions', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'PENDING' }),
      makeDecision({ decision_id: 'd2', status: 'REJECTED', decided_at: '2026-02-17T15:00:00.000Z' }),
      makeDecision({ decision_id: 'd3', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z' }),
    ];
    const summary = computeFollowThroughSummary(decisions);
    // Only d3 counts; null follow_through_status → open
    expect(summary.open).toBe(1);
    expect(summary.in_progress).toBe(0);
    expect(summary.done).toBe(0);
  });

  it('counts statuses correctly', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z', follow_through_status: 'open' }),
      makeDecision({ decision_id: 'd2', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z', follow_through_status: 'in_progress' }),
      makeDecision({ decision_id: 'd3', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z', follow_through_status: 'done' }),
      makeDecision({ decision_id: 'd4', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z', follow_through_status: null }),
    ];
    const summary = computeFollowThroughSummary(decisions);
    expect(summary.open).toBe(2); // d1 + d4 (null → open)
    expect(summary.in_progress).toBe(1);
    expect(summary.done).toBe(1);
  });

  it('detects overdue items (open or in_progress with past due_date)', () => {
    const now = new Date('2026-02-20T12:00:00.000Z');
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z', follow_through_status: 'open', due_date: '2026-02-19' }),
      makeDecision({ decision_id: 'd2', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z', follow_through_status: 'in_progress', due_date: '2026-02-18' }),
      makeDecision({ decision_id: 'd3', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z', follow_through_status: 'open', due_date: '2026-02-25' }),
    ];
    const summary = computeFollowThroughSummary(decisions, now);
    expect(summary.overdue).toBe(2); // d1 + d2 are past due
    // Each count carries the decisions it counted, so it opens exactly those.
    expect(summary.decisionIds).toEqual({ open: ['d1', 'd3'], in_progress: ['d2'], done: [], overdue: ['d1', 'd2'] });
  });

  it('done items are never overdue even if past due_date', () => {
    const now = new Date('2026-02-20T12:00:00.000Z');
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z', follow_through_status: 'done', due_date: '2026-02-15' }),
    ];
    const summary = computeFollowThroughSummary(decisions, now);
    expect(summary.overdue).toBe(0);
    expect(summary.done).toBe(1);
  });

  it('no due_date means not overdue', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z', follow_through_status: 'open', due_date: null }),
    ];
    const summary = computeFollowThroughSummary(decisions);
    expect(summary.overdue).toBe(0);
    expect(summary.open).toBe(1);
  });
});

// ===== CAPACITY WEEK SNAPSHOT =====

describe('snapshotCapacityWeek / getCapacitySnapshot', () => {
  const snapshotData = {
    import_fingerprint: 'fp_abc',
    totalReqs: 50,
    totalWorkloadHours: 2000,
    totalCapacityHours: 1800,
    utilization: 1.11,
    status: 'overloaded',
    recruiterUtilizations: { 'rec-alice': 1.28, 'rec-bob': 0.72 },
    recruiterCounts: { critical: 1, overloaded: 2, balanced: 3, available: 1, underutilized: 0 },
  };

  it('saves and retrieves a capacity snapshot', () => {
    snapshotCapacityWeek(DATASET_ID, '2026-W08', snapshotData);

    const result = getCapacitySnapshot(DATASET_ID, '2026-W08');
    expect(result).not.toBeNull();
    expect(result!.week_key).toBe('2026-W08');
    expect(result!.dataset_id).toBe(DATASET_ID);
    expect(result!.totalReqs).toBe(50);
    expect(result!.import_fingerprint).toBe('fp_abc');
    expect(result!.captured_at).toBeDefined();
  });

  it('skips write when fingerprint matches (deduplication)', () => {
    snapshotCapacityWeek(DATASET_ID, '2026-W08', snapshotData);
    const first = getCapacitySnapshot(DATASET_ID, '2026-W08');

    // Snapshot again with same fingerprint — should not overwrite
    snapshotCapacityWeek(DATASET_ID, '2026-W08', { ...snapshotData, totalReqs: 999 });
    const second = getCapacitySnapshot(DATASET_ID, '2026-W08');

    expect(second!.totalReqs).toBe(50); // still 50, not 999
    expect(second!.captured_at).toBe(first!.captured_at);
  });

  it('overwrites when fingerprint changes (re-import)', () => {
    snapshotCapacityWeek(DATASET_ID, '2026-W08', snapshotData);

    snapshotCapacityWeek(DATASET_ID, '2026-W08', { ...snapshotData, import_fingerprint: 'fp_xyz', totalReqs: 60 });
    const result = getCapacitySnapshot(DATASET_ID, '2026-W08');

    expect(result!.totalReqs).toBe(60);
    expect(result!.import_fingerprint).toBe('fp_xyz');
  });

  it('stores multiple weeks independently', () => {
    snapshotCapacityWeek(DATASET_ID, '2026-W07', { ...snapshotData, totalReqs: 40 });
    snapshotCapacityWeek(DATASET_ID, '2026-W08', { ...snapshotData, totalReqs: 50 });

    expect(getCapacitySnapshot(DATASET_ID, '2026-W07')!.totalReqs).toBe(40);
    expect(getCapacitySnapshot(DATASET_ID, '2026-W08')!.totalReqs).toBe(50);
  });

  it('returns null for missing snapshot', () => {
    expect(getCapacitySnapshot(DATASET_ID, '2099-W01')).toBeNull();
  });

  // The dataset id used to change on every page load, and each one left its
  // own localStorage key behind — a production browser held 11 of them, none
  // of them reachable (reads only ever use the current id).
  it('leaves exactly one capacity-snapshot key behind', () => {
    localStorage.setItem('platovue_capacity_snapshots_dataset_1757000000000', '{}');
    localStorage.setItem('platovue_capacity_snapshots_dataset_1757000600000', '{}');
    localStorage.setItem('platovue_other_thing', 'keep me');

    snapshotCapacityWeek(DATASET_ID, '2026-W08', snapshotData);

    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i)!);
    const capacityKeys = keys.filter(k => k.startsWith('platovue_capacity_snapshots_'));
    expect(capacityKeys).toEqual([`platovue_capacity_snapshots_v2_${DATASET_ID}`]);
    // And it only touches its own keys.
    expect(localStorage.getItem('platovue_other_thing')).toBe('keep me');
    expect(getCapacitySnapshot(DATASET_ID, '2026-W08')!.totalReqs).toBe(50);
  });

  // Workload hours now count unbooked screens held at estimated lengths
  // (docs/unbooked-interviews-2026-10-11.md): a week counted the old way is
  // not last week to compare with, or the method change reads as a rise.
  it('never reads back a snapshot counted under the old workload method', () => {
    localStorage.setItem(`platovue_capacity_snapshots_${DATASET_ID}`, JSON.stringify({ '2026-W07': { ...snapshotData, week_key: '2026-W07', dataset_id: DATASET_ID, captured_at: '2026-02-12T00:00:00Z' } }));
    expect(getCapacitySnapshot(DATASET_ID, '2026-W07')).toBeNull();
    snapshotCapacityWeek(DATASET_ID, '2026-W08', snapshotData);
    expect(localStorage.getItem(`platovue_capacity_snapshots_${DATASET_ID}`)).toBeNull();
  });
});

// ===== PREVIOUS WEEK KEY =====

describe('getPreviousWeekKey', () => {
  it('returns previous week for mid-year', () => {
    expect(getPreviousWeekKey('2026-W08')).toBe('2026-W07');
  });

  it('returns previous week for week 2', () => {
    expect(getPreviousWeekKey('2026-W02')).toBe('2026-W01');
  });

  it('handles year boundary (week 1 → last week of previous year)', () => {
    const result = getPreviousWeekKey('2026-W01');
    // 2025 has 52 weeks (Dec 28 2025 is in W52)
    expect(result).toBe('2025-W52');
  });

  it('returns empty string for invalid input', () => {
    expect(getPreviousWeekKey('invalid')).toBe('');
  });
});

// ===== CSV WITH FOLLOW-THROUGH COLUMNS =====

describe('formatDecisionsForCSV (follow-through columns)', () => {
  it('includes follow-through headers', () => {
    const { headers } = formatDecisionsForCSV([]);
    expect(headers).toContain('Owner');
    expect(headers).toContain('Due Date');
    expect(headers).toContain('Follow-Through Status');
    expect(headers).toContain('Follow-Through Note');
  });

  it('includes follow-through data in rows', () => {
    const decision = makeDecision({
      status: 'ACCEPTED',
      decided_at: '2026-02-17T15:00:00.000Z',
      owner: 'Jane',
      due_date: '2026-02-21',
      follow_through_status: 'in_progress',
      follow_through_note: 'Reassigned',
    });
    const { rows } = formatDecisionsForCSV([decision]);
    const row = rows[0];
    expect(row[13]).toBe('Jane');
    expect(row[14]).toBe('2026-02-21');
    expect(row[15]).toBe('in_progress');
    expect(row[16]).toBe('Reassigned');
  });

  it('handles null follow-through fields', () => {
    const decision = makeDecision();
    const { rows } = formatDecisionsForCSV([decision]);
    const row = rows[0];
    expect(row[13]).toBeNull(); // owner
    expect(row[14]).toBeNull(); // due_date
    expect(row[15]).toBeNull(); // follow_through_status
    expect(row[16]).toBeNull(); // follow_through_note
  });
});

// ===== UTILIZATION SPREAD =====

describe('computeUtilizationSpread', () => {
  it('returns null for fewer than 2 recruiters', () => {
    expect(computeUtilizationSpread({})).toBeNull();
    expect(computeUtilizationSpread({ 'rec-1': 1.0 })).toBeNull();
  });

  it('returns ~0 stdDev for perfectly balanced team', () => {
    const result = computeUtilizationSpread({
      'rec-a': 1.0,
      'rec-b': 1.0,
      'rec-c': 1.0,
    });
    expect(result).not.toBeNull();
    expect(result!.stdDev).toBeCloseTo(0, 5);
    expect(result!.cv).toBeCloseTo(0, 5);
    expect(result!.count).toBe(3);
  });

  it('computes correct stdDev for known imbalance', () => {
    // utils: [0.5, 1.5] → mean = 1.0, variance = 0.25, stdDev = 0.5
    const result = computeUtilizationSpread({
      'rec-a': 0.5,
      'rec-b': 1.5,
    });
    expect(result).not.toBeNull();
    expect(result!.stdDev).toBeCloseTo(0.5, 5);
    expect(result!.cv).toBeCloseTo(0.5, 5);
  });

  it('handles extreme outlier', () => {
    // utils: [1.0, 1.0, 1.0, 3.0] → mean = 1.5
    // variance = ((-.5)^2 + (-.5)^2 + (-.5)^2 + (1.5)^2) / 4 = (0.25+0.25+0.25+2.25)/4 = 0.75
    // stdDev = sqrt(0.75) ≈ 0.866
    const result = computeUtilizationSpread({
      'a': 1.0, 'b': 1.0, 'c': 1.0, 'd': 3.0,
    });
    expect(result).not.toBeNull();
    expect(result!.stdDev).toBeCloseTo(Math.sqrt(0.75), 5);
  });

  it('computes coefficient of variation correctly', () => {
    // utils: [0.8, 1.2] → mean = 1.0, stdDev = 0.2, cv = 0.2
    const result = computeUtilizationSpread({
      'rec-a': 0.8,
      'rec-b': 1.2,
    });
    expect(result).not.toBeNull();
    expect(result!.cv).toBeCloseTo(0.2, 5);
  });
});

describe('computeProjectedSpread', () => {
  it('returns baseline spread when no accepted decisions', () => {
    const baseline = { 'a': 0.5, 'b': 1.5 };
    const result = computeProjectedSpread(baseline, []);
    const baselineResult = computeUtilizationSpread(baseline);
    expect(result).not.toBeNull();
    expect(result!.stdDev).toBeCloseTo(baselineResult!.stdDev, 5);
  });

  it('reduces spread after accepted move from overloaded to available', () => {
    const baseline = { 'rec-alice': 1.28, 'rec-bob': 0.72 };
    const accepted = [
      makeDecision({
        decision_id: 'd1',
        status: 'ACCEPTED',
        decided_at: '2026-02-17T15:00:00.000Z',
        projected_utilizations: {
          from_recruiter_util_after: 0.92,
          to_recruiter_util_after: 1.08,
        },
      }),
    ];

    const before = computeUtilizationSpread(baseline);
    const after = computeProjectedSpread(baseline, accepted);

    expect(before).not.toBeNull();
    expect(after).not.toBeNull();
    expect(after!.stdDev).toBeLessThan(before!.stdDev);
  });

  it('applies multiple accepted moves', () => {
    const baseline = { 'a': 1.5, 'b': 0.5, 'c': 0.5 };
    const accepted = [
      makeDecision({
        decision_id: 'd1',
        status: 'ACCEPTED',
        decided_at: '2026-02-17T15:00:00.000Z',
        recommendation: snapshotRecommendation(makeRec({
          fromRecruiterId: 'a',
          toRecruiterId: 'b',
        })),
        projected_utilizations: { from_recruiter_util_after: 1.1, to_recruiter_util_after: 0.9 },
      }),
      makeDecision({
        decision_id: 'd2',
        status: 'ACCEPTED',
        decided_at: '2026-02-17T16:00:00.000Z',
        recommendation: snapshotRecommendation(makeRec({
          fromRecruiterId: 'a',
          toRecruiterId: 'c',
        })),
        projected_utilizations: { from_recruiter_util_after: 0.9, to_recruiter_util_after: 0.7 },
      }),
    ];

    const result = computeProjectedSpread(baseline, accepted);
    expect(result).not.toBeNull();
    // Delta-based: both moves reduce 'a' additively
    // move1 fromDelta = 1.1 - 1.28 = -0.18, move2 fromDelta = 0.9 - 1.28 = -0.38
    // a = 1.5 + (-0.18) + (-0.38) = 0.94, b = 0.5 + 0.18 = 0.68, c = 0.5 + (-0.02) = 0.48
    const before = computeUtilizationSpread(baseline);
    expect(result!.stdDev).toBeLessThan(before!.stdDev);
  });

  it('composes deltas correctly when multiple moves touch the same recruiter', () => {
    // Two moves both reduce recruiter 'a' — deltas must stack, not overwrite
    const baseline = { 'a': 1.4, 'b': 0.8, 'c': 0.8 };
    const accepted = [
      makeDecision({
        decision_id: 'd1',
        status: 'ACCEPTED',
        decided_at: '2026-02-17T15:00:00.000Z',
        recommendation: snapshotRecommendation(makeRec({
          fromRecruiterId: 'a',
          fromUtilization: 1.4,
          toRecruiterId: 'b',
          toUtilization: 0.8,
        })),
        // Independently projected: a goes from 1.4 to 1.2 (delta = -0.2), b from 0.8 to 1.0 (delta = +0.2)
        projected_utilizations: { from_recruiter_util_after: 1.2, to_recruiter_util_after: 1.0 },
      }),
      makeDecision({
        decision_id: 'd2',
        status: 'ACCEPTED',
        decided_at: '2026-02-17T16:00:00.000Z',
        recommendation: snapshotRecommendation(makeRec({
          fromRecruiterId: 'a',
          fromUtilization: 1.4,
          toRecruiterId: 'c',
          toUtilization: 0.8,
        })),
        // Independently projected: a goes from 1.4 to 1.2 (delta = -0.2), c from 0.8 to 1.0 (delta = +0.2)
        projected_utilizations: { from_recruiter_util_after: 1.2, to_recruiter_util_after: 1.0 },
      }),
    ];

    const result = computeProjectedSpread(baseline, accepted);
    expect(result).not.toBeNull();
    // With delta composition: a = 1.4 + (-0.2) + (-0.2) = 1.0, b = 0.8 + 0.2 = 1.0, c = 0.8 + 0.2 = 1.0
    // Perfect balance → stdDev ≈ 0
    expect(result!.stdDev).toBeCloseTo(0, 5);
  });

  it('clamps projected utilizations to zero (no negative values)', () => {
    // Large deltas that would push utilization below zero
    const baseline = { 'a': 0.3, 'b': 0.8 };
    const accepted = [
      makeDecision({
        decision_id: 'd1',
        status: 'ACCEPTED',
        decided_at: '2026-02-17T15:00:00.000Z',
        recommendation: snapshotRecommendation(makeRec({
          fromRecruiterId: 'a',
          fromUtilization: 0.3,
          toRecruiterId: 'b',
          toUtilization: 0.8,
        })),
        // Delta for 'a' = 0.0 - 0.3 = -0.3, would push 0.3 + (-0.3) = 0.0 (OK)
        projected_utilizations: { from_recruiter_util_after: 0.0, to_recruiter_util_after: 1.1 },
      }),
      makeDecision({
        decision_id: 'd2',
        status: 'ACCEPTED',
        decided_at: '2026-02-17T16:00:00.000Z',
        recommendation: snapshotRecommendation(makeRec({
          fromRecruiterId: 'a',
          fromUtilization: 0.3,
          toRecruiterId: 'b',
          toUtilization: 0.8,
        })),
        // Delta for 'a' = 0.0 - 0.3 = -0.3, would push 0.0 + (-0.3) = -0.3 → clamped to 0
        projected_utilizations: { from_recruiter_util_after: 0.0, to_recruiter_util_after: 1.1 },
      }),
    ];

    const result = computeProjectedSpread(baseline, accepted);
    expect(result).not.toBeNull();
    // 'a' should be clamped to 0, not -0.3
    // Verify by checking stdDev is computed from non-negative values
    // a = max(0, 0.3 + (-0.3) + (-0.3)) = 0, b = max(0, 0.8 + 0.3 + 0.3) = 1.4
    // mean = 0.7, stdDev = sqrt(((0-0.7)^2 + (1.4-0.7)^2)/2) = sqrt(0.49) = 0.7
    expect(result!.stdDev).toBeCloseTo(0.7, 5);
  });

  it('ignores decisions referencing recruiters not in baseline', () => {
    const baseline = { 'a': 1.0, 'b': 1.0 };
    const accepted = [
      makeDecision({
        decision_id: 'd1',
        status: 'ACCEPTED',
        decided_at: '2026-02-17T15:00:00.000Z',
        recommendation: snapshotRecommendation(makeRec({
          fromRecruiterId: 'unknown-1',
          toRecruiterId: 'unknown-2',
        })),
        projected_utilizations: { from_recruiter_util_after: 0.5, to_recruiter_util_after: 1.5 },
      }),
    ];

    const result = computeProjectedSpread(baseline, accepted);
    const before = computeUtilizationSpread(baseline);
    // Should be unchanged since both recruiters are not in baseline
    expect(result!.stdDev).toBeCloseTo(before!.stdDev, 5);
  });
});

describe('computeDecisionMetrics (spread)', () => {
  it('returns spread metrics when snapshot provided', () => {
    const decisions = [
      makeDecision({
        decision_id: 'd1',
        status: 'ACCEPTED',
        decided_at: '2026-02-17T15:00:00.000Z',
      }),
    ];
    const snapshot = {
      recruiterUtilizations: { 'rec-alice': 1.28, 'rec-bob': 0.72 },
    };

    const metrics = computeDecisionMetrics(decisions, undefined, undefined, snapshot);
    expect(metrics.spread_baseline_stddev).not.toBeNull();
    expect(metrics.spread_projected_stddev).not.toBeNull();
    expect(metrics.spread_projected_stddev!).toBeLessThan(metrics.spread_baseline_stddev!);
  });

  it('returns null spread when no snapshot', () => {
    const decisions = [
      makeDecision({
        decision_id: 'd1',
        status: 'ACCEPTED',
        decided_at: '2026-02-17T15:00:00.000Z',
      }),
    ];

    const metrics = computeDecisionMetrics(decisions);
    expect(metrics.spread_baseline_stddev).toBeNull();
    expect(metrics.spread_projected_stddev).toBeNull();
  });
});

// ===== MEETING PACK =====

describe('formatMeetingPack', () => {
  const defaultOptions = {
    includeStatuses: ['ACCEPTED' as const, 'REJECTED' as const, 'DEFERRED' as const, 'PENDING' as const],
    privacyMode: 'normal' as const,
  };

  it('includes header with week key', () => {
    const text = formatMeetingPack([], '2026-W08', defaultOptions);
    expect(text).toContain('# Meeting Pack — 2026-W08');
  });

  it('includes generated date', () => {
    const text = formatMeetingPack([], '2026-W08', defaultOptions);
    expect(text).toContain('Generated:');
  });

  it('shows empty state when no decisions after filter', () => {
    const text = formatMeetingPack([], '2026-W08', defaultOptions);
    expect(text).toContain('No decisions for selected filters');
  });

  it('groups decisions by status in deterministic order', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'PENDING', recommendation: snapshotRecommendation(makeRec({ rank: 1 })) }),
      makeDecision({ decision_id: 'd2', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z', recommendation: snapshotRecommendation(makeRec({ rank: 2 })) }),
      makeDecision({ decision_id: 'd3', status: 'REJECTED', reason: 'bad fit', decided_at: '2026-02-17T16:00:00.000Z', recommendation: snapshotRecommendation(makeRec({ rank: 3 })) }),
      makeDecision({ decision_id: 'd4', status: 'DEFERRED', reason: 'wait', decided_at: '2026-02-17T17:00:00.000Z', recommendation: snapshotRecommendation(makeRec({ rank: 4 })) }),
    ];

    const text = formatMeetingPack(decisions, '2026-W08', defaultOptions);

    // ACCEPTED should appear before REJECTED before DEFERRED before PENDING
    const acceptedIdx = text.indexOf('## ACCEPTED');
    const rejectedIdx = text.indexOf('## REJECTED');
    const deferredIdx = text.indexOf('## DEFERRED');
    const pendingIdx = text.indexOf('## PENDING');

    expect(acceptedIdx).toBeGreaterThan(-1);
    expect(rejectedIdx).toBeGreaterThan(acceptedIdx);
    expect(deferredIdx).toBeGreaterThan(rejectedIdx);
    expect(pendingIdx).toBeGreaterThan(deferredIdx);
  });

  it('sorts within bucket by rank ascending', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z', recommendation: snapshotRecommendation(makeRec({ rank: 3, reqId: 'REQ-300' })) }),
      makeDecision({ decision_id: 'd2', status: 'ACCEPTED', decided_at: '2026-02-17T16:00:00.000Z', recommendation: snapshotRecommendation(makeRec({ rank: 1, reqId: 'REQ-100' })) }),
    ];

    const text = formatMeetingPack(decisions, '2026-W08', defaultOptions);
    const idx100 = text.indexOf('REQ-100');
    const idx300 = text.indexOf('REQ-300');
    expect(idx100).toBeLessThan(idx300);
  });

  it('filters by includeStatuses', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z' }),
      makeDecision({ decision_id: 'd2', status: 'REJECTED', reason: 'no', decided_at: '2026-02-17T16:00:00.000Z' }),
    ];

    const text = formatMeetingPack(decisions, '2026-W08', {
      ...defaultOptions,
      includeStatuses: ['ACCEPTED'],
    });

    expect(text).toContain('## ACCEPTED');
    expect(text).not.toContain('## REJECTED');
  });

  it('anonymizes recruiter names in anonymized mode', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z' }),
    ];

    const text = formatMeetingPack(decisions, '2026-W08', {
      ...defaultOptions,
      privacyMode: 'anonymized',
    });

    expect(text).toContain('Recruiter 1');
    expect(text).toContain('Recruiter 2');
    expect(text).not.toContain('Alice Chen');
    expect(text).not.toContain('Bob Kim');
  });

  it('shows real names in normal mode', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z' }),
    ];

    const text = formatMeetingPack(decisions, '2026-W08', {
      ...defaultOptions,
      privacyMode: 'normal',
    });

    expect(text).toContain('Alice Chen');
    expect(text).toContain('Bob Kim');
  });

  it('computes summary math correctly', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z', recommendation: snapshotRecommendation(makeRec({ demandImpact: 10 })) }),
      makeDecision({ decision_id: 'd2', status: 'ACCEPTED', decided_at: '2026-02-17T16:00:00.000Z', recommendation: snapshotRecommendation(makeRec({ demandImpact: 5, rank: 2 })) }),
      makeDecision({ decision_id: 'd3', status: 'REJECTED', reason: 'no', decided_at: '2026-02-17T17:00:00.000Z', recommendation: snapshotRecommendation(makeRec({ rank: 3 })) }),
      makeDecision({ decision_id: 'd4', status: 'PENDING', recommendation: snapshotRecommendation(makeRec({ rank: 4 })) }),
    ];

    const text = formatMeetingPack(decisions, '2026-W08', defaultOptions);

    // 3 decided / 4 total = 75%
    expect(text).toContain('Decided: 3/4 (75%)');
    // 2 accepted / 3 decided = 67%
    expect(text).toContain('Accepted: 2/3 (67%)');
    // 10 + 5 = 15 hrs/week
    expect(text).toContain('Projected relief: 15 hrs/week');
  });

  it('includes team context when provided', () => {
    const text = formatMeetingPack([], '2026-W08', {
      ...defaultOptions,
      context: {
        teamUtilizationPct: 92,
        totalReqs: 45,
        overloadCount: 3,
        availableCount: 2,
      },
    });

    expect(text).toContain('## Team Snapshot');
    expect(text).toContain('Team utilization: 92%');
    expect(text).toContain('near capacity');
    expect(text).toContain('Open reqs: 45');
    expect(text).toContain('Overloaded: 3 | Available: 2');
  });

  it('includes risks section with overdue follow-through', () => {
    const pastDate = '2026-01-01'; // well in the past
    const decisions = [
      makeDecision({
        decision_id: 'd1',
        status: 'ACCEPTED',
        decided_at: '2026-02-17T15:00:00.000Z',
        due_date: pastDate,
        follow_through_status: 'open',
      }),
    ];

    const text = formatMeetingPack(decisions, '2026-W08', defaultOptions);
    expect(text).toContain('## Risks');
    expect(text).toContain('[P0]');
    expect(text).toContain('Overdue follow-through: 1');
  });

  it('includes risks section with deferred unresolved count', () => {
    const decisions = [
      makeDecision({
        decision_id: 'd1',
        status: 'DEFERRED',
        reason: 'wait',
        decided_at: '2026-02-17T15:00:00.000Z',
      }),
      makeDecision({
        decision_id: 'd2',
        status: 'DEFERRED',
        reason: 'later',
        decided_at: '2026-02-17T16:00:00.000Z',
      }),
    ];

    const text = formatMeetingPack(decisions, '2026-W08', defaultOptions);
    expect(text).toContain('## Risks');
    expect(text).toContain('[P1]');
    expect(text).toContain('Deferred decisions: 2');
  });

  it('omits risks section when no overdue or deferred', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z' }),
    ];

    const text = formatMeetingPack(decisions, '2026-W08', defaultOptions);
    expect(text).not.toContain('## Risks');
  });

  it('includes follow-through details for accepted decisions', () => {
    const decisions = [
      makeDecision({
        decision_id: 'd1',
        status: 'ACCEPTED',
        decided_at: '2026-02-17T15:00:00.000Z',
        owner: 'Jane Doe',
        due_date: '2026-03-01',
        follow_through_status: 'in_progress',
        follow_through_note: 'Reaching out to candidate',
      }),
    ];

    const text = formatMeetingPack(decisions, '2026-W08', defaultOptions);
    expect(text).toContain('Owner: Jane Doe');
    expect(text).toContain('Due: 2026-03-01');
    expect(text).toContain('Follow-through: in_progress');
    expect(text).toContain('Note: Reaching out to candidate');
  });

  it('only includes decisions for the specified weekKey', () => {
    const decisions = [
      makeDecision({ decision_id: 'd1', week_key: '2026-W08', status: 'ACCEPTED', decided_at: '2026-02-17T15:00:00.000Z' }),
      makeDecision({ decision_id: 'd2', week_key: '2026-W07', status: 'ACCEPTED', decided_at: '2026-02-10T15:00:00.000Z' }),
    ];

    const text = formatMeetingPack(decisions, '2026-W08', defaultOptions);
    // Summary should show 1 decided, not 2
    expect(text).toContain('Decided: 1/1');
  });
});
