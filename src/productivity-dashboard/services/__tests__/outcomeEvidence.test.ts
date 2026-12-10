// outcomeEvidence — a tile's drawer lists exactly the rows it counted.
//
// The Command Center's "Offers made" tile read 183 and its drill-down listed
// 291 records: the tile counted offers extended in the selected period, the
// drill-down every offer on record. The outcome metrics now carry the ids
// they counted, and the drawer is built from those ids, so the two are one set.

import { calculateOutcomeMetrics } from '../metricsEngine';
import { evidenceLookup } from '../evidenceRows';
import {
  acceptRateEvidence,
  daysOpenMeasure,
  hiresEvidence,
  offersEvidence,
  requisitionEvidence,
  timeToFillEvidence,
  weightedHiresEvidence,
  type OutcomeEvidenceContext,
} from '../outcomeEvidence';
import { CandidateDisposition, RequisitionStatus, type Candidate, type Requisition, type User } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';

const DAY = 24 * 60 * 60 * 1000;
const START = new Date('2026-06-01T00:00:00Z');
const END = new Date('2026-08-31T23:59:59Z');
const at = (iso: string) => new Date(`${iso}T12:00:00Z`);

const FILTER: MetricFilters = { dateRange: { startDate: START, endDate: END }, useWeighted: false, normalizeByLoad: false };

const req = (id: string, opened: string | null): Requisition => ({
  req_id: id,
  req_number: id.toUpperCase(),
  req_title: `Role ${id}`,
  recruiter_id: 'u-rec',
  hiring_manager_id: 'u-hm',
  status: RequisitionStatus.Open,
  opened_at: opened ? at(opened) : null,
  closed_at: null,
} as unknown as Requisition);

const users = [{ user_id: 'u-rec', name: 'Rita Recruiter' }, { user_id: 'u-hm', name: 'Hal Manager' }] as unknown as User[];

function cand(id: string, reqId: string, fields: Partial<Candidate>): Candidate {
  return {
    candidate_id: id,
    req_id: reqId,
    current_stage: 'OFFER',
    disposition: CandidateDisposition.Active,
    applied_at: at('2026-05-01'),
    ...fields,
  } as unknown as Candidate;
}

const reqs = [req('r1', '2026-04-01'), req('r2', null)];
const candidates = [
  // Offers extended in the window: accepted (and hired), declined, still pending.
  cand('accepted', 'r1', { offer_extended_at: at('2026-07-01'), offer_accepted_at: at('2026-07-03'), hired_at: at('2026-07-20'), disposition: CandidateDisposition.Hired, current_stage: 'HIRED' }),
  cand('declined', 'r1', { offer_extended_at: at('2026-07-05'), offer_declined_at: at('2026-07-08'), disposition: CandidateDisposition.Withdrawn }),
  cand('pending', 'r1', { offer_extended_at: at('2026-08-10') }),
  // An offer before the window and one after it: on record, never in the count.
  cand('before', 'r1', { offer_extended_at: at('2026-03-10'), offer_accepted_at: at('2026-03-12') }),
  cand('after', 'r1', { offer_extended_at: at('2026-10-29') }),
  // A hire on a req with no open date: counted as a hire, not measurable for time to fill.
  cand('unmeasured', 'r2', { offer_extended_at: null, hired_at: at('2026-08-01'), disposition: CandidateDisposition.Hired, current_stage: 'HIRED' }),
];

const ctx: OutcomeEvidenceContext = {
  candidateById: new Map(candidates.map(c => [c.candidate_id, c])),
  lookup: evidenceLookup(reqs, users),
  rangeLabel: 'Jun 1 – Aug 31, 2026',
  scope: 'the current filters',
  subtitle: 'Command Center',
};

describe('calculateOutcomeMetrics carries the ids it counted', () => {
  const outcomes = calculateOutcomeMetrics(candidates, reqs, FILTER);

  it('lists the offers extended in the window, and only those', () => {
    expect(outcomes.offersExtended).toBe(3);
    expect(outcomes.ids?.offerIds.sort()).toEqual(['accepted', 'declined', 'pending']);
  });

  it('splits the accept rate into its two halves', () => {
    expect(outcomes.ids?.acceptedOfferIds).toEqual(['accepted']);
    expect(outcomes.ids?.declinedOfferIds).toEqual(['declined']);
    expect(outcomes.offerAcceptanceRate).toBe(0.5);
  });

  it('lists the hires and splits them by whether time to fill could be measured', () => {
    expect(outcomes.hires).toBe(2);
    expect(outcomes.ids?.hireIds.sort()).toEqual(['accepted', 'unmeasured']);
    expect(outcomes.ids?.timeToFillMeasuredIds).toEqual(['accepted']);
    expect(outcomes.ids?.timeToFillExcludedIds).toEqual(['unmeasured']);
    expect(outcomes.timeToFillSample).toBe(1);
    expect(outcomes.timeToFillExcluded).toBe(1);
  });
});

describe('the drawer requests list exactly those rows', () => {
  const ids = calculateOutcomeMetrics(candidates, reqs, FILTER).ids;

  it('opens the offers the tile counted: the section count equals the tile', () => {
    const request = offersEvidence(ids, ctx, 'Offers made');
    expect(request.title).toBe('Offers made');
    expect(request.sections).toHaveLength(1);
    expect(request.sections[0].rows.map(r => r.candidateId).sort()).toEqual(['accepted', 'declined', 'pending']);
    expect(request.sections[0].rows.map(r => r.offerOutcome).sort()).toEqual(['accepted', 'declined', 'pending']);
    expect(request.description).toContain('Jun 1 – Aug 31, 2026');
  });

  it('opens the accept rate as its accepted and declined halves, with the undecided apart', () => {
    const request = acceptRateEvidence(ids, ctx);
    expect(request.sections.map(s => [s.label, s.rows.length])).toEqual([
      ['Accepted', 1],
      ['Declined', 1],
      ['Pending or closed, not in the rate', 1],
    ]);
    expect(request.description).toContain('1 of 2 decided offers');
  });

  it('opens time to fill with each measured hire\'s days and the reason a hire was not measured', () => {
    const request = timeToFillEvidence(ids, ctx);
    const [measured, notMeasured] = request.sections;
    expect(measured.measureHeader).toBe('Days to fill');
    // Opened Apr 1, hired Jul 20: 110 days.
    expect(measured.rows[0].measure).toEqual({ value: 110, text: '110 days' });
    expect(notMeasured.rows[0].candidateId).toBe('unmeasured');
    expect(notMeasured.rows[0].reason).toBe('The requisition has no open date on or before this hire.');
  });

  it('opens the hires with their hire dates', () => {
    const request = hiresEvidence(ids, ctx);
    expect(request.sections[0].rows.map(r => r.candidateId).sort()).toEqual(['accepted', 'unmeasured']);
    expect(request.sections[0].shape).toBe('hire');
  });

  it('shows each hire\'s weight beside it, never a weight it did not carry', () => {
    const request = weightedHiresEvidence(ids?.hireIds, { accepted: 1.25 }, '2.3', ctx);
    const byId = new Map(request.sections[0].rows.map(r => [r.candidateId, r.measure]));
    expect(byId.get('accepted')).toEqual({ value: 1.25, text: '1.25' });
    expect(byId.get('unmeasured')).toEqual({ value: null, text: '—' });
    expect(request.sections[0].measureHeader).toBe('Weight');
  });

  it('says the rows were not kept rather than opening an empty list as if nothing were counted', () => {
    const request = offersEvidence(undefined, ctx);
    expect(request.sections).toEqual([]);
    expect(request.note).toMatch(/not kept with it/);
  });
});

describe('requisition counts', () => {
  it('lists every counted req with its days open, and the candidates still in play on it', () => {
    const asOf = new Date(at('2026-04-01').getTime() + 30 * DAY);
    const request = requisitionEvidence({
      title: 'Open reqs',
      description: 'Open today.',
      label: 'Open reqs',
      reqIds: ['r1', 'r2'],
      candidates,
      lookup: ctx.lookup,
      measureHeader: 'Days open',
      measureOf: r => daysOpenMeasure(r, asOf),
    });
    const section = request.sections[0];
    expect(section.shape).toBe('reqSummary');
    expect(section.measureHeader).toBe('Days open');
    expect(section.requisitions?.map(r => [r.reqId, r.measure])).toEqual([
      ['r1', { value: 30, text: '30 days' }],
      ['r2', { value: null, text: 'No open date' }],
    ]);
    // Hired and withdrawn candidates have left the pipeline.
    expect(section.rows.map(r => r.candidateId).sort()).toEqual(['after', 'before', 'pending']);
  });
});
