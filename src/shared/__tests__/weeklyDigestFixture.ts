/**
 * The weekly digest's hand-built organization (fictional names): two hiring
 * managers, two recruiters, six open roles in two functions, one person
 * waiting for a hiring manager's review on each role, a hire last week and an
 * offer out. The organization runs on Los Angeles dates.
 *
 * The owner (gh-hm-1) manages R1-R5. Each has one person at HM screen for
 * 10, 8, 6, 5 and 4 days; a review is due after 3 (DEFAULT_HM_RULES), so the
 * reviews are 7, 5, 3, 2 and 1 days overdue: P0, P0, P1, P1, P1 (over 3 days
 * is P0). Their queue order (priority, then the most overdue first) is
 * R1, R2, R3, R4, R5, so their top 3 is R1, R2, R3. R6 is the other manager's,
 * 9 days at HM screen: P0.
 *
 * Roles needing attention (Open Req Status: no recorded stage movement in 10
 * weekday business days): R7 (Engineering, recruiter A) and R8 (Sales,
 * recruiter B), whose one application moved 30 days ago and was rejected, so
 * they carry no action. R1-R6 moved 4-10 calendar days ago: under 10 business days.
 */
import { DEFAULT_CONFIG } from '../../productivity-dashboard/types/config';
import type { DashboardConfig } from '../../productivity-dashboard/types/config';
import { CandidateDisposition, EventType, RequisitionStatus, UserRole } from '../../productivity-dashboard/types/entities';
import type { Candidate, Event, Requisition, User } from '../../productivity-dashboard/types/entities';
import { DEFAULT_SLA_POLICIES } from '../../productivity-dashboard/types/slaTypes';
import type { PreparedOrgRows } from '../prepareOrgRows';

/** Monday Dec 21 2026, 07:00 in Los Angeles: the email's hour. */
export const DIGEST_AS_OF = new Date('2026-12-21T15:00:00Z');
export const DIGEST_TZ = 'America/Los_Angeles';
export const daysBefore = (n: number, from: Date = DIGEST_AS_OF) => new Date(from.getTime() - n * 86_400_000);

export const OWNER_HM = 'gh-hm-1';
export const OTHER_HM = 'gh-hm-2';
export const REC_A = 'gh-recruiter-1';
export const REC_B = 'gh-recruiter-2';
// Imported (CSV) ids: Open Req Status judges stage movement on them (a Greenhouse
// job's movement history is partial, so it never raises "no movement").
export const R = ['req-1', 'req-2', 'req-3', 'req-4', 'req-5', 'req-6', 'req-7', 'req-8'] as const;

/** Candidate names planted on the rows (never read by the digest), to prove none is copied out. */
export const PLANTED_NAMES = ['Quentin Marlowe', 'Odessa Brightwater', 'Lysander Okafor'];

export function digestFixture(over: Partial<DashboardConfig> = {}): PreparedOrgRows {
  const users: User[] = [
    { user_id: OWNER_HM, name: 'Hana Example', role: UserRole.HiringManager, team: null, manager_user_id: null, email: 'Owner@Example.test' },
    { user_id: OTHER_HM, name: 'Florian Example', role: UserRole.HiringManager, team: null, manager_user_id: null, email: 'florian@example.test' },
    { user_id: REC_A, name: 'Rae Recruiter', role: UserRole.Recruiter, team: null, manager_user_id: null, email: 'rae@example.test' },
    { user_id: REC_B, name: 'Rob Recruiter', role: UserRole.Recruiter, team: null, manager_user_id: null, email: 'rob@example.test' },
  ];
  const req = (i: number, fn: string, hm: string, rec: string): Requisition => ({
    // R5 and R8 have no req number of their own (a blank ATS field): the email shows none, never the id.
    req_id: R[i], req_number: i === 4 || i === 7 ? null : `JR-10${i + 1}`,
    // The first title names the person being backfilled, as ATS titles do: redacted on the way out.
    req_title: i === 0 ? 'Staff Engineer (Backfill - Quentin Marlowe)' : `${fn} Role ${i + 1}`,
    function: fn, job_family: null, level: null,
    location_type: 'Hybrid' as Requisition['location_type'], location_region: 'AMER', location_city: 'Eugene',
    comp_band_min: null, comp_band_max: null, opened_at: daysBefore(120), closed_at: null, business_unit: null,
    headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, search_firm_used: false,
    hiring_manager_id: hm, recruiter_id: rec, status: RequisitionStatus.Open,
    raw_data: { open_openings: 1 },
  } as Requisition);
  const requisitions: Requisition[] = [
    req(0, 'Engineering', OWNER_HM, REC_A),
    req(1, 'Engineering', OWNER_HM, REC_A),
    req(2, 'Engineering', OWNER_HM, REC_A),
    req(3, 'Sales', OWNER_HM, REC_B),
    req(4, 'Sales', OWNER_HM, REC_B),
    req(5, 'Sales', OTHER_HM, REC_B),
    req(6, 'Engineering', OTHER_HM, REC_A),
    req(7, 'Sales', OTHER_HM, REC_B),
  ];
  const cand = (id: string, reqId: string, stage: string, inStageDays: number, extra: Partial<Candidate> = {}, name?: string): Candidate => ({
    candidate_id: id, req_id: reqId, source: 'Referral', applied_at: daysBefore(40), first_contacted_at: null,
    current_stage: stage, current_stage_entered_at: daysBefore(inStageDays), disposition: CandidateDisposition.Active,
    hired_at: null, offer_extended_at: null, offer_accepted_at: null, ats_candidate_id: `9000${id.slice(2)}`,
    // Never read by the digest; planted to prove nothing copies it out.
    ...(name ? { candidate_name: name, raw_data: { name } } as unknown as Partial<Candidate> : {}),
    ...extra,
  });
  // [id, req, stage, days in stage, planted name]
  const waiting: Array<[string, string, string, number, string?]> = [
    ['c-101', R[0], 'HM_SCREEN', 10, PLANTED_NAMES[0]],
    ['c-102', R[1], 'HM_SCREEN', 8],
    ['c-103', R[2], 'HM_SCREEN', 6, PLANTED_NAMES[1]],
    ['c-104', R[3], 'HM_SCREEN', 5],
    ['c-105', R[4], 'HM_SCREEN', 4],
    ['c-106', R[5], 'HM_SCREEN', 9, PLANTED_NAMES[2]],
  ];
  const candidates: Candidate[] = waiting.map(([id, reqId, stage, days, name]) => cand(id, reqId, stage, days, {}, name));
  // A hire last week (Wed Dec 16) on R6, and an offer out since Fri Dec 18 on R4.
  const hiredAt = new Date('2026-12-16T18:00:00Z');
  const offerAt = new Date('2026-12-18T18:00:00Z');
  candidates.push(cand('c-107', R[5], 'HIRED', 5, { disposition: CandidateDisposition.Hired, hired_at: hiredAt, offer_extended_at: daysBefore(12), offer_accepted_at: daysBefore(8) }));
  candidates.push(cand('c-108', R[3], 'OFFER', 3, { offer_extended_at: offerAt }));
  candidates.push(cand('c-109', R[6], 'REJECTED', 30, { disposition: CandidateDisposition.Rejected }));
  candidates.push(cand('c-110', R[7], 'REJECTED', 30, { disposition: CandidateDisposition.Rejected }));
  let n = 0;
  const entry = (candidateId: string, reqId: string, toStage: string, at: Date, from: string | null = 'APPLIED'): Event => ({
    event_id: `e${++n}`, candidate_id: candidateId, req_id: reqId, event_type: EventType.STAGE_CHANGE,
    from_stage: toStage === 'APPLIED' ? null : from, to_stage: toStage, actor_user_id: REC_A, event_at: at, metadata_json: null,
  } as Event);
  const events: Event[] = [];
  for (const [id, reqId, stage, days] of waiting) {
    events.push(entry(id, reqId, 'APPLIED', daysBefore(40)));
    events.push(entry(id, reqId, stage, daysBefore(days)));
  }
  events.push(entry('c-107', R[5], 'APPLIED', daysBefore(40)), entry('c-107', R[5], 'OFFER', daysBefore(12)), entry('c-107', R[5], 'HIRED', hiredAt));
  events.push(entry('c-108', R[3], 'APPLIED', daysBefore(30)), entry('c-108', R[3], 'OFFER', offerAt));
  for (const [id, reqId] of [['c-109', R[6]], ['c-110', R[7]]]) {
    events.push(entry(id, reqId, 'APPLIED', daysBefore(40)), entry(id, reqId, 'REJECTED', daysBefore(30)));
  }
  const config = { ...DEFAULT_CONFIG, slaPolicies: DEFAULT_SLA_POLICIES, dataWindowDays: null, timezone: DIGEST_TZ, ...over } as DashboardConfig;
  return { requisitions, candidates, events, users, config };
}

// Jest lists every file under __tests__ as a suite (mcpQueriesFixture does the same).
test('weekly digest fixture module loads', () => {});
