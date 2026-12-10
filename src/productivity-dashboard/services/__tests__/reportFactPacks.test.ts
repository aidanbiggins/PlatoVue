/**
 * reportFactPacks — the "So what?" packs for Interviewers and Sourcers carry
 * the screen's numbers under citable paths, mask people, and give the
 * deterministic fallback something to say when AI is off.
 */
import { buildInterviewerFactPack, buildSourcerFactPack } from '../reportFactPacks';
import { computeInterviewerLoad } from '../interviewerLoadService';
import { computeSourcerReport } from '../sourcerReportService';
import { buildDeterministicFallback } from '../soWhatValidation';
import { buildOutreachSummary } from '../outreachService';
import type { SourcingActivityRow } from '../juiceboxIntegrationService';
import { DEFAULT_CONFIG } from '../../types/config';
import type { OutreachSnapshot } from '../../types/outreach';
import {
  Candidate, CandidateDisposition, CandidateSource, Event, EventType, HeadcountType, LocationRegion, LocationType,
  MetricFilters, Requisition, RequisitionStatus, User, UserRole,
} from '../../types';

const NOW = new Date('2026-09-09T15:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86400000);
const daysAhead = (n: number) => new Date(NOW.getTime() + n * 86400000);
const mask = (v: string) => `[${v}]`;

const REQ: Requisition = {
  req_id: 'REQ-1', req_title: 'Engineer', function: 'Engineering', job_family: 'Software', level: 'IC3',
  location_type: LocationType.Remote, location_region: LocationRegion.AMER, location_city: null,
  comp_band_min: null, comp_band_max: null, opened_at: daysAgo(200), closed_at: null,
  status: RequisitionStatus.Open, hiring_manager_id: 'HM-1', recruiter_id: 'REC-1', business_unit: null,
  headcount_type: HeadcountType.New, priority: null, target_start_date: null,
  candidate_slate_required: false, search_firm_used: false,
} as Requisition;
const USERS: User[] = [
  { user_id: 'REC-1', name: 'Rae Recruiter', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
  { user_id: 'INT-1', name: 'Ian Interviewer', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
  { user_id: 'SRC-1', name: 'Silas Sourcer', role: UserRole.Sourcer, team: null, manager_user_id: null, email: null },
];
const cand = (id: string, o: Partial<Candidate> = {}): Candidate => ({
  candidate_id: id, name: null, req_id: 'REQ-1', source: CandidateSource.Sourced, applied_at: daysAgo(30),
  first_contacted_at: null, current_stage: 'ONSITE', current_stage_entered_at: daysAgo(10),
  disposition: CandidateDisposition.Active, hired_at: null, offer_extended_at: null, offer_accepted_at: null, ...o,
} as Candidate);
let seq = 0;
const interview = (candId: string, at: Date, status: 'completed' | 'scheduled' = 'completed'): Event => {
  seq++;
  const ended = new Date(at.getTime() + 3600000);
  return {
    event_id: `int-${seq}`, candidate_id: candId, req_id: 'REQ-1',
    event_type: status === 'completed' ? EventType.INTERVIEW_COMPLETED : EventType.INTERVIEW_SCHEDULED,
    from_stage: null, to_stage: 'ONSITE', actor_user_id: 'REC-1', event_at: status === 'completed' ? ended : at,
    metadata_json: JSON.stringify({ gh_interview_id: 'step-1', interview_name: 'Onsite Panel', interviewer_ids: ['INT-1'], responses: {}, reschedule_count: 0, started_at: at.toISOString(), ended_at: ended.toISOString(), duration_min: 60 }),
  };
};

describe('buildInterviewerFactPack', () => {
  it('counts as interviewers only people with interviews: a lunch-only host is not one', () => {
    // Ian sits the onsite; Rae only covers a hosted lunch (a step answered "No scorecard").
    const lunch: Event = {
      event_id: 'lunch-1', candidate_id: 'C1', req_id: 'REQ-1', event_type: EventType.INTERVIEW_COMPLETED,
      from_stage: null, to_stage: 'ONSITE', actor_user_id: 'REC-1', event_at: daysAgo(3),
      metadata_json: JSON.stringify({ gh_interview_id: 'step-lunch', interview_name: 'Candidate Lunch', interviewer_ids: ['REC-1'], started_at: daysAgo(3).toISOString(), ended_at: daysAgo(3).toISOString(), duration_min: 60 }),
    };
    const interviewSteps = { 'candidate lunch': { milestone: 'ONSITE' as const, scorecard: false, label: 'Candidate Lunch', decidedAt: '2026-09-01T00:00:00.000Z' } };
    const report = computeInterviewerLoad({ requisitions: [REQ], candidates: [cand('C1')], events: [interview('C1', daysAgo(5)), lunch], users: USERS, now: NOW, config: { interviewSteps } });
    expect(report.interviewers.map(r => r.interviewerId).sort()).toEqual(['INT-1', 'REC-1']);
    const pack = buildInterviewerFactPack(report, 'org', null, mask, undefined);
    expect(pack.sample_sizes.interviewers).toBe(1);
    expect((pack.data as any).heaviest_interviewers.map((r: { name: string }) => r.name)).toEqual(['[Ian Interviewer]']);
  });

  it('carries the tiles, the chase list and the caveats under citable paths, with people masked', () => {
    // Four sat interviews, none with a scorecard: all four are overdue, and
    // this week's booking (5 h) is past the 3 h default budget.
    const events = [
      interview('C1', daysAgo(5)), interview('C2', daysAgo(4)), interview('C3', daysAgo(3)), interview('C4', daysAgo(2)),
      ...[1, 2, 3, 4, 5].map(h => interview(`B${h}`, new Date(NOW.getTime() + h * 3600000), 'scheduled')),
    ];
    const report = computeInterviewerLoad({ requisitions: [REQ], candidates: [cand('C1'), cand('C2')], events, users: USERS, now: NOW });
    const pack = buildInterviewerFactPack(report, 'org', null, mask, undefined);
    const data = pack.data as any;
    expect(pack.page_id).toBe('diagnose-interviewers');
    expect(data.org.interviews_in_range).toBe(4);
    expect(data.org.over_budget_this_week).toBe(1);
    expect(data.scorecards_to_chase.total).toBe(4);
    expect(data.scorecards_to_chase.top_owers[0]).toMatchObject({ name: '[Ian Interviewer]', owed: 4 });
    expect(data.heaviest_interviewers[0].name).toBe('[Ian Interviewer]');
    expect(data.caveats.length).toBeGreaterThan(0);
    expect(pack.valid_key_paths).toEqual(expect.arrayContaining(['org.over_budget_this_week', 'scorecards_to_chase.total', 'org.interviews_recorded_by_scorecard_only']));
    expect((pack.data as any).org.interviews_recorded_by_scorecard_only).toBe(0);
    expect(pack.sample_sizes.interviews).toBe(4);
    expect(pack.data_quality).toBe('LOW');
    expect(pack.filter_context.date_range).toEqual({ start: '2026-06-11', end: '2026-09-09' });

    const fallback = buildDeterministicFallback(pack);
    expect(fallback.insights.map(i => i.headline)).toEqual(expect.arrayContaining([
      '1 interviewer booked past budget this week',
      expect.stringMatching(/^4 scorecards overdue/),
    ]));
  });

  it('carries how many of the hours are estimated beside every hours key, so they are never read as measured', () => {
    // One booked 60-minute Onsite, and a scorecard Ian filed with no booking
    // behind it: counted at his own median booked Onsite length (60 min).
    const card: Event = {
      event_id: 'fb-unbooked', candidate_id: 'C2', req_id: 'REQ-1', event_type: EventType.FEEDBACK_SUBMITTED,
      from_stage: null, to_stage: 'ONSITE', actor_user_id: 'INT-1', event_at: daysAgo(2),
      metadata_json: JSON.stringify({ interviewer_id: 'INT-1', gh_interview_id: 'step-9', interview_name: 'Onsite Panel', overall_recommendation: 'yes', interviewed_at: daysAgo(3).toISOString() }),
    };
    const report = computeInterviewerLoad({ requisitions: [REQ], candidates: [cand('C1'), cand('C2')], events: [interview('C1', daysAgo(5)), card], users: USERS, now: NOW });
    const pack = buildInterviewerFactPack(report, 'self', report.interviewers[0], mask, undefined);
    const data = pack.data as any;
    expect(data.org).toMatchObject({ interviewer_hours_in_range: 2, interviewer_hours_estimated_in_range: 1, interviewer_hours_last_7d: 2, interviewer_hours_estimated_last_7d: 1, interviews_length_unknown_in_range: 0, interviews_length_unknown_last_7d: 0 });
    expect(data.selected_interviewer).toMatchObject({ hours_in_range: 2, hours_estimated_in_range: 1, interviews_length_unknown_in_range: 0, hours_last_4_weeks: 2, hours_estimated_last_4_weeks: 1, interviews_length_unknown_last_4_weeks: 0 });
    expect(pack.valid_key_paths).toEqual(expect.arrayContaining(['org.interviewer_hours_estimated_in_range', 'selected_interviewer.hours_estimated_in_range']));
    expect(data.window.note).toMatch(/never present it as measured/);
  });

  it('says how many lengths are unknown in every window it reports hours for, and never sends 0% budget for an unknown', () => {
    // Ian's only interview: a Final card with no booking, and no Final was ever booked.
    const card: Event = {
      event_id: 'fb-final', candidate_id: 'C2', req_id: 'REQ-1', event_type: EventType.FEEDBACK_SUBMITTED,
      from_stage: null, to_stage: 'FINAL', actor_user_id: 'INT-1', event_at: daysAgo(2),
      metadata_json: JSON.stringify({ interviewer_id: 'INT-1', gh_interview_id: 'step-f', interview_name: 'Onsite Panel', overall_recommendation: 'yes', interviewed_at: daysAgo(3).toISOString() }),
    };
    const report = computeInterviewerLoad({ requisitions: [REQ], candidates: [cand('C1'), cand('C2')], events: [interview('C1', daysAgo(400)), card], users: USERS, now: NOW });
    const pack = buildInterviewerFactPack(report, 'self', report.interviewers[0], mask, undefined);
    const data = pack.data as any;
    expect(data.org).toMatchObject({ interviewer_hours_last_7d: 0, interviews_length_unknown_in_range: 1, interviews_length_unknown_last_7d: 1 });
    expect(data.selected_interviewer).toMatchObject({ hours_last_4_weeks: 0, interviews_length_unknown_last_4_weeks: 1, budget_used_pct: null });
  });

  it('includes the chosen interviewer when one is selected', () => {
    const report = computeInterviewerLoad({ requisitions: [REQ], candidates: [], events: [interview('C1', daysAgo(5))], users: USERS, now: NOW });
    const pack = buildInterviewerFactPack(report, 'self', report.interviewers[0], mask, undefined);
    expect((pack.data as any).selected_interviewer).toMatchObject({ name: '[Ian Interviewer]', interviews_in_range: 1 });
  });

  it('says moves after a decline are unknown (null, not 0) when a move predates the decline record', () => {
    const later = new Date('2026-10-07T12:00:00Z');
    const moved = (declineTracked: boolean): Event => {
      const start = new Date('2026-09-29T15:00:00Z');
      return {
        event_id: `int-moved-${declineTracked}`, candidate_id: 'C1', req_id: 'REQ-1', event_type: EventType.INTERVIEW_COMPLETED,
        from_stage: null, to_stage: 'ONSITE', actor_user_id: 'REC-1', event_at: new Date(start.getTime() + 3600000),
        metadata_json: JSON.stringify({ gh_interview_id: 'step-1', interview_name: 'Onsite Panel', interviewer_ids: ['INT-1'], responses: {}, reschedule_count: 1, ...(declineTracked ? { decline_tracked_moves: 1 } : {}), started_at: start.toISOString(), ended_at: new Date(start.getTime() + 3600000).toISOString(), duration_min: 60 }),
      };
    };
    const filters = { dateRange: { startDate: new Date('2026-09-20T00:00:00Z'), endDate: later } } as never;
    const unknown = buildInterviewerFactPack(computeInterviewerLoad({ requisitions: [REQ], candidates: [], events: [moved(false)], users: USERS, now: later, filters }), 'org', null, mask, undefined);
    expect((unknown.data as any).reschedules).toMatchObject({ moved_or_rebooked: 1, moved_after_an_interviewer_declined: null, moved_interviews_with_no_decline_record: 1 });
    const known = buildInterviewerFactPack(computeInterviewerLoad({ requisitions: [REQ], candidates: [], events: [moved(true)], users: USERS, now: later, filters }), 'org', null, mask, undefined);
    expect((known.data as any).reschedules).toMatchObject({ moved_after_an_interviewer_declined: 0, moved_interviews_with_no_decline_record: 0 });
  });
});

describe('buildSourcerFactPack', () => {
  it('carries the funnel comparison, the sourcers and the uncovered reqs, and feeds the fallback', () => {
    const reqs = [REQ, { ...REQ, req_id: 'REQ-2', req_title: 'Analyst' }];
    const candidates = [
      cand('S1', { sourced_by_id: 'SRC-1', applied_at: daysAgo(20), is_prospect: true, current_stage: 'APPLIED' }),
      cand('S2', { sourced_by_id: 'SRC-1', applied_at: daysAgo(20), disposition: CandidateDisposition.Hired, hired_at: daysAgo(2), is_hire: true } as Partial<Candidate>),
      cand('I1', { sourced_by_id: null, applied_at: daysAgo(15), source: CandidateSource.Inbound }),
      cand('I2', { sourced_by_id: null, applied_at: daysAgo(15), req_id: 'REQ-2', source: CandidateSource.Inbound }),
      // Channel Sourced, no sourcer named: its own group, not inbound.
      cand('U1', { sourced_by_id: null, applied_at: daysAgo(15) }),
    ];
    const report = computeSourcerReport({ requisitions: reqs, candidates, events: [], users: USERS, stageMapping: DEFAULT_CONFIG.stageMapping, now: NOW });
    const pack = buildSourcerFactPack(report, 'org', null, mask, undefined);
    const data = pack.data as any;
    expect(pack.page_id).toBe('diagnose-sourcers');
    expect(data.org).toMatchObject({ sourced_added: 2, prospects: 1, sourcers: 1, open_reqs: 2, open_reqs_no_application_credited_to_a_sourcer: 1 });
    expect(data.sourced_funnel).toMatchObject({ added: 2, hired: 1, yield_pct: 50 });
    expect(data.inbound_funnel_same_reqs).toMatchObject({ added: 1, hired: 0, yield_pct: 0 });
    expect(data.sourced_no_sourcer_credit).toMatchObject({ added: 1, reached_screen: 1, funnel_same_reqs: { added: 1 }, top_req_owners: [{ recruiter: '[Rae Recruiter]', added: 1 }] });
    expect(data.window.note).toContain('whose channel is a sourcing one');
    expect(data.window.note).toContain('not sourcing: those are inbound');
    expect(data.sourcers[0]).toMatchObject({ name: '[Silas Sourcer]', added: 2, prospects: 1, waiting_for_a_screen: 1, sourced_no_credit_on_same_reqs: { added: 1, hired: 0 } });
    expect(data.uncovered_open_reqs[0]).toMatchObject({ req: 'Analyst', inbound_in_range: 1, sourced_no_credit_in_range: 0, recruiter: '[Rae Recruiter]' });
    expect(pack.valid_key_paths).toEqual(expect.arrayContaining(['sourced_funnel.yield_pct', 'org.open_reqs_no_application_credited_to_a_sourcer', 'sourced_no_sourcer_credit.added']));
    expect(pack.sample_sizes).toMatchObject({ inbound_added: 1, sourced_no_sourcer_credit: 1 });
    expect(data.outreach).toBeUndefined();

    const fallback = buildDeterministicFallback(pack);
    expect(fallback.insights.map(i => i.headline)).toEqual(expect.arrayContaining([
      '1 of 2 open reqs had no sourced add in the window',
      'Sourced candidates convert at 50% against 0% inbound',
      '1 sourced candidate still waiting for a recruiter screen',
    ]));
    // Uncovered means no credited sourcing, not nothing at all: an uncovered req can hold inbound and uncredited sourced applications.
    const uncovered = fallback.insights.find(i => i.headline.startsWith('1 of 2 open reqs'))!;
    expect(`${uncovered.headline} ${uncovered.detail}`).not.toMatch(/nothing sourced|inbound applicants alone/);
    for (const e of uncovered.evidence) expect(pack.valid_key_paths).toContain(e.key_path);
    expect(JSON.stringify(pack.data)).not.toContain('nothing_sourced');
  });

  it('adds the chosen sourcer with their reqs and weeks', () => {
    const report = computeSourcerReport({ requisitions: [REQ], candidates: [cand('S1', { sourced_by_id: 'SRC-1', applied_at: daysAgo(3) })], events: [], users: USERS, stageMapping: DEFAULT_CONFIG.stageMapping, now: NOW });
    const pack = buildSourcerFactPack(report, 'sourcer', report.sourcers[0], mask, undefined);
    const sel = (pack.data as any).selected_sourcer;
    expect(sel.by_req[0]).toMatchObject({ req: 'Engineer', added: 1 });
    expect(sel.by_week.reduce((n: number, w: any) => n + w.added, 0)).toBe(1);
    expect(daysAhead(1).getTime()).toBeGreaterThan(NOW.getTime());
  });

  describe('with Juicebox outreach', () => {
    const SYNCED_AT = '2026-09-08T13:00:00Z';
    const row = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
      week_start: '2026-08-31', recruiter_key: 'jb-key-silas-0001', recruiter_email: 'Silas@Example.test', recruiter_name: 'Silas Sourcer', enrolled_by: 'recruiter',
      contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
      searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
    });
    const snapshot: OutreachSnapshot = {
      orgId: 'org-1', available: true,
      connection: { connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null },
      connectionError: null,
      rows: [
        row({ contacted: 40, replied: 6, interested: 2, still_running: 10 }),
        row({ enrolled_by: 'agent_auto', contacted: 60, replied: 3, still_running: 30 }),
        row({ recruiter_key: 'jb-key-stranger-0002', recruiter_email: 'stranger@example.test', recruiter_name: 'Sam Stranger', contacted: 5 }),
      ],
      weeks: [{ week_start: '2026-08-31', synced_at: SYNCED_AT, truncated: false }],
      rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT,
    };
    const users: User[] = [...USERS.filter(u => u.user_id !== 'SRC-1'), { ...USERS[2], email: 'silas@example.test' }];
    const summary = buildOutreachSummary({
      snapshot, users, now: NOW,
      window: { kind: 'range', dateRange: { startDate: new Date('2026-08-31T12:00:00'), endDate: new Date('2026-09-06T12:00:00') } },
      filters: { dateRange: { startDate: daysAgo(90), endDate: NOW }, functions: ['Engineering'], useWeighted: false, normalizeByLoad: false } as MetricFilters,
    });
    const report = computeSourcerReport({ requisitions: [REQ], candidates: [cand('S1', { sourced_by_id: 'SRC-1', applied_at: daysAgo(3) })], events: [], users: USERS, stageMapping: DEFAULT_CONFIG.stageMapping, now: NOW });

    it('carries the outreach the view shows, names masked, with no email and no Juicebox key', () => {
      const pack = buildSourcerFactPack(report, 'outreach', null, mask, undefined, summary);
      const data = pack.data as any;
      expect(data.outreach).toMatchObject({
        status: 'ok',
        weeks: { first_week: '2026-08-31', last_week: '2026-08-31', complete_weeks: 1, not_synced_weeks: 0 },
        totals: { put_into_outreach: 105, replied_so_far: 9, reply_rate_so_far_pct: 9, positive_replies_so_far: 2 },
        by_enrolled_by: { by_a_person: 45, by_an_agent_no_one_approving: 60, no_one_approving_share_pct: 57 },
        still_in_sequences: 40,
        filters_not_narrowing: ['Function'],
      });
      expect(data.outreach.people).toEqual([
        { name: '[Silas Sourcer]', matched_to_platovue_person: true, put_into_outreach: 100, replied_so_far: 9, positive_replies_so_far: 2, by_agents_no_one_approving: 60 },
        { name: '[Sam Stranger]', matched_to_platovue_person: false, put_into_outreach: 5, replied_so_far: 0, positive_replies_so_far: 0, by_agents_no_one_approving: 0 },
      ]);
      expect(data.outreach.not_linked).toContain('no rate between the two');
      const text = JSON.stringify(pack);
      expect(text).not.toContain('@');
      expect(text).not.toContain('jb-key');
      expect(text).not.toContain('person:');
      expect(pack.sample_sizes.put_into_outreach).toBe(105);
    });

    it('gives the fallback one outreach insight, the agent share, citing keys the pack has', () => {
      const pack = buildSourcerFactPack(report, 'outreach', null, mask, undefined, summary);
      const insight = buildDeterministicFallback(pack).insights.find(i => i.headline.startsWith('Agents put'))!;
      expect(insight.headline).toBe('Agents put 60 of 105 people (57%) into outreach with no one approving');
      expect(insight.detail).toContain('The week of Aug 31 (UTC).');
      for (const e of insight.evidence) expect(pack.valid_key_paths).toContain(e.key_path);
      expect(insight.evidence.map(e => e.value)).toEqual([60, 105]);
    });

    it('names a shown week the last sync did not read, as the Ask pack does', () => {
      expect((buildSourcerFactPack(report, 'outreach', null, mask, undefined, summary).data as any).outreach.oldest_week_read).toBeNull();
      // The last sync (Sep 8) read the week of Aug 24 again; the week of Aug 31 was last read on Sep 2.
      const OLDER = '2026-09-02T10:00:00Z';
      const older = buildOutreachSummary({
        snapshot: {
          ...snapshot,
          rows: [...snapshot.rows!.map(r => ({ ...r, synced_at: OLDER })), row({ week_start: '2026-08-24', contacted: 7 })],
          weeks: [{ week_start: '2026-08-24', synced_at: SYNCED_AT, truncated: false }, { week_start: '2026-08-31', synced_at: OLDER, truncated: false }],
        },
        users, now: NOW,
        window: { kind: 'range', dateRange: { startDate: new Date('2026-08-24T12:00:00'), endDate: new Date('2026-09-06T12:00:00') } },
        filters: null,
      });
      const data = buildSourcerFactPack(report, 'outreach', null, mask, undefined, older).data as any;
      expect(data.outreach.as_of).toBe('2026-09-08T13:00:00.000Z');
      expect(data.outreach.oldest_week_read).toEqual({ week_start: '2026-08-31', read_at: '2026-09-02T10:00:00.000Z' });
    });

    it('says nothing about outreach when the view shows none', () => {
      const pack = buildSourcerFactPack(report, 'org', null, mask, undefined, null);
      expect((pack.data as any).outreach).toBeUndefined();
      expect(buildDeterministicFallback(pack).insights.some(i => i.headline.startsWith('Agents put'))).toBe(false);
    });
  });
});
