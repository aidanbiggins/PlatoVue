// The Leader view's momentum starts where the loaded data does, its recruiters
// carry the columns the Teams table would, and its stage buckets are named for
// what they hold.

import { buildLeaderView, leaderStageCovers, leaderStageName } from '../leaderViewService';
import { DEFAULT_CONFIG } from '../../types/config';
import type { Candidate, Requisition, User } from '../../types/entities';
import { CandidateDisposition, CanonicalStage, LocationRegion, LocationType, RequisitionStatus } from '../../types/entities';

const d = (iso: string) => new Date(iso);
const asOf = d('2026-09-16T12:00:00Z');
const req = (o: Partial<Requisition> & { req_id: string }): Requisition => ({
  req_title: 'Engineer', function: 'Engineering', job_family: 'Exempt', level: 'P3', location_type: LocationType.Onsite, location_region: LocationRegion.AMER, location_city: null,
  opened_at: d('2026-07-01T00:00:00Z'), closed_at: null, status: RequisitionStatus.Open, hiring_manager_id: 'hm-a', recruiter_id: 'rec-1', business_unit: 'BETA', headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, ...o,
}) as Requisition;
const cand = (o: Partial<Candidate> & { candidate_id: string; req_id: string }): Candidate => ({
  name: null, source: 'Other', applied_at: d('2026-08-01T00:00:00Z'), first_contacted_at: null, current_stage: CanonicalStage.SCREEN, current_stage_entered_at: d('2026-09-10T00:00:00Z'),
  disposition: CandidateDisposition.Active, hired_at: null, rejected_at: null, withdrawn_at: null, offer_extended_at: null, offer_accepted_at: null, ...o,
}) as Candidate;
const users = [{ user_id: 'hm-a', name: 'Ada Manager' }, { user_id: 'rec-1', name: 'Ann Recruiter' }] as User[];
const filters = { dateRange: { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf } };
const build = (config = DEFAULT_CONFIG, candidates = [cand({ candidate_id: 'c1', req_id: 'R0' })]) => buildLeaderView({
  requisitions: [req({ req_id: 'R0', req_number: 'JR0' }), req({ req_id: 'R1', req_number: 'JR1', status: RequisitionStatus.OnHold })],
  candidates, events: [], users, config, filters, structure: null, rootId: null, depth: 'all', asOf,
});

describe('momentum covers only the weeks the loaded data reaches', () => {
  it('marks the weeks before the earliest loaded application as not covered', () => {
    const { momentum } = build();
    const uncovered = momentum.filter(week => week.covered === false);
    const covered = momentum.filter(week => week.covered === true);
    expect(uncovered.length).toBeGreaterThan(0);
    expect(covered.length).toBeGreaterThan(0);
    // The series is contiguous: uncovered weeks come first, and the first covered week holds Aug 1.
    expect(momentum.slice(0, uncovered.length).every(week => week.covered === false)).toBe(true);
    const first = covered[0].weekStart.getTime();
    expect(first).toBeLessThanOrEqual(d('2026-08-01T00:00:00Z').getTime());
    expect(first + 7 * 86400000).toBeGreaterThan(d('2026-08-01T00:00:00Z').getTime());
  });

  it('starts at the data window\'s cutoff when the org loads a window', () => {
    const { momentum } = build({ ...DEFAULT_CONFIG, dataWindowDays: 60 });
    const covered = momentum.filter(week => week.covered);
    // 60 days before Sep 16 is Sat Jul 18: the week of Jul 13 holds it, so ten Monday-Sunday weeks reach asOf.
    expect(covered).toHaveLength(10);
  });

  it('counts every week as covered when no application is loaded to say otherwise', () => {
    const { momentum } = build(DEFAULT_CONFIG, []);
    expect(momentum.every(week => week.covered === undefined)).toBe(true);
  });
});

describe('recruiter rows carry the Teams table\'s columns', () => {
  it('sums to fill, need attention and active applications over their roles', () => {
    const pack = build();
    const ann = pack.recruiters.find(r => r.id === 'rec-1');
    // R1 is on hold: listed as Paused in the table, not an open role.
    expect(ann?.openRoles).toBe(1);
    expect(ann?.active).toBe(1);
    expect(ann?.needsAttention).toBe(0);
    expect(ann && 'remaining' in ann).toBe(true);
  });
});

describe('stage buckets', () => {
  it('names the four buckets for what they hold and lists the stages they cover', () => {
    expect(leaderStageName('Screen')).toBe('Recruiter screen');
    expect(leaderStageName('Interview')).toBe('Interviews (HM screen–final)');
    expect(leaderStageName('Review')).toBe('Review');
    expect(leaderStageName('Offer')).toBe('Offer');
    expect(leaderStageCovers('Interview')).toBe('HM screen, Onsite and Final');
    expect(leaderStageName('Something else')).toBe('Something else');
    expect(leaderStageCovers('Something else')).toBeNull();
  });
});
