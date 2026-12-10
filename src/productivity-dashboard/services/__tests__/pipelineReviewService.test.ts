import {
  DEFAULT_PIPELINE_REVIEW_COLUMNS,
  matchesTitleTerms,
  parsePipelineReviewSpec,
  pipelineReviewSearch,
  rolesIncluded,
  buildPipelineReviewWeeks,
  groupHiringManagerIds,
  parsePipelineReviewGroups,
  pipelineReviewAverages,
  pipelineReviewCellRows,
  pipelineReviewTotals,
  PIPELINE_REVIEW_COLUMNS,
  resolveGroupLeaders,
} from '../pipelineReviewService';
import { CandidateDisposition, EventType, type Candidate, type Event, type Requisition, type User } from '../../types/entities';
import type { OrgStructurePayload } from '../../types/orgStructure';
import { bookedKitsOf, interviewStagesRecorded } from '../interviewCalendarService';
import { buildPipelineReviewSharePayload, revivePipelineReviewWeeks, type PipelineReviewSharePayload } from '../reportShareService';
import { buildLeaderView } from '../leaderViewService';
import { DEFAULT_CONFIG } from '../../types/config';
import { sanitizeSharePayload } from '../../../shared/reportSharePolicy';

const ASOF = new Date('2026-09-23T12:00:00Z'); // a Wednesday

const req = (id: string, hm: string) => ({ req_id: id, req_title: id, hiring_manager_id: hm, status: 'Open', raw_data: {} } as unknown as Requisition);
const candidate = (id: string, reqId: string, extra: Partial<Candidate> = {}) => ({
  candidate_id: id, req_id: reqId, current_stage: 'SCREEN', disposition: CandidateDisposition.Active, applied_at: new Date('2026-08-01T00:00:00Z'), ...extra,
} as unknown as Candidate);
const stageEvent = (id: string, candidateId: string, reqId: string, toStage: string, at: string) => ({
  event_id: id, candidate_id: candidateId, req_id: reqId, event_type: EventType.STAGE_CHANGE, to_stage: toStage, event_at: new Date(at),
} as unknown as Event);
// An interview Greenhouse marked complete: what the screen, HM screen and onsite columns count.
const heldEvent = (id: string, candidateId: string, reqId: string, stage: string, at: string) => ({
  event_id: id, candidate_id: candidateId, req_id: reqId, to_stage: stage, event_at: new Date(at), metadata_json: null,
  event_type: stage === 'SCREEN' ? EventType.SCREEN_COMPLETED : EventType.INTERVIEW_COMPLETED,
} as unknown as Event);

const requisitions = [req('in-1', 'hm-a'), req('out-1', 'hm-z')];
const candidates = [
  candidate('c1', 'in-1', { offer_extended_at: new Date('2026-09-16T00:00:00Z') }),
  candidate('c2', 'in-1', { hired_at: new Date('2026-09-15T00:00:00Z'), disposition: CandidateDisposition.Hired, current_stage: 'HIRED' }),
  candidate('c3', 'out-1', { hired_at: new Date('2026-09-15T00:00:00Z'), disposition: CandidateDisposition.Hired, current_stage: 'HIRED' }),
];
const events = [
  stageEvent('e1', 'c1', 'in-1', 'SCREEN', '2026-09-14T10:00:00Z'),
  heldEvent('e1h', 'c1', 'in-1', 'SCREEN', '2026-09-14T11:00:00Z'),
  stageEvent('e2', 'c1', 'in-1', 'HM_SCREEN', '2026-09-15T10:00:00Z'),
  heldEvent('e2h', 'c1', 'in-1', 'HM_SCREEN', '2026-09-15T11:00:00Z'),
  heldEvent('e3', 'c2', 'in-1', 'ONSITE', '2026-09-08T10:00:00Z'),
  // Moved into Screen, no screen held: not counted.
  stageEvent('e5', 'c2', 'in-1', 'SCREEN', '2026-09-14T10:00:00Z'),
  heldEvent('e4', 'c3', 'out-1', 'SCREEN', '2026-09-14T10:00:00Z'),
];
const users = [{ user_id: 'hm-a', name: 'Manager A' }] as unknown as User[];

describe('parsePipelineReviewGroups', () => {
  it('reads one group per param, in order, and skips what does not parse', () => {
    const params = new URLSearchParams();
    params.append('group', 'Northstar:21_Odile_Whitfield');
    params.append('group', 'GAMMA Engineering: 19_Desmond, 18_Wendell ,');
    params.append('group', 'no-colon');
    params.append('group', 'Empty:');
    expect(parsePipelineReviewGroups(params)).toEqual([
      { label: 'Northstar', rootIds: ['21_Odile_Whitfield'] },
      { label: 'GAMMA Engineering', rootIds: ['19_Desmond', '18_Wendell'] },
    ]);
  });
});

describe('group scope helpers', () => {
  const structure = {
    schemaVersion: 2, asOf: '2026-09-15', sourceName: 'x',
    nodes: [
      { id: 'lead', parentId: null, name: 'Lead Person', title: 'VP' },
      { id: 'mgr', parentId: 'lead', name: 'Manager A', title: 'Manager' },
      { id: 'other', parentId: null, name: 'Other', title: null },
    ],
    matches: { lead: ['hm-lead'], mgr: ['hm-a'], other: ['hm-z'] },
  } as unknown as OrgStructurePayload;

  it('resolves leaders and names the missing ones', () => {
    const { found, missing } = resolveGroupLeaders({ label: 'G', rootIds: ['lead', 'gone'] }, structure);
    expect(found).toEqual([{ id: 'lead', name: 'Lead Person', title: 'VP' }]);
    expect(missing).toEqual(['gone']);
  });

  it('collects every matched hiring manager in the branches', () => {
    expect(groupHiringManagerIds({ label: 'G', rootIds: ['lead'] }, structure).sort()).toEqual(['hm-a', 'hm-lead']);
  });
});

describe('buildPipelineReviewWeeks', () => {
  const inScope = new Set(['in-1']);
  const weeks = buildPipelineReviewWeeks(inScope, candidates, events, requisitions, ASOF);

  it('covers twelve Monday weeks, the running one marked partial', () => {
    expect(weeks).toHaveLength(12);
    expect(weeks.every(week => week.weekStart.getDay() === 1)).toBe(true);
    expect(weeks.filter(week => week.partial)).toHaveLength(1);
    expect(weeks[weeks.length - 1].partial).toBe(true);
  });

  it('counts only the group\'s requisitions', () => {
    const week = weeks.find(item => item.weekStart.getDate() === 14 && item.weekStart.getMonth() === 8)!;
    expect(week).toMatchObject({ screens: 1, hmScreens: 1, offers: 1, hires: 1 });
    const earlier = weeks.find(item => item.weekStart.getDate() === 7 && item.weekStart.getMonth() === 8)!;
    expect(earlier.panels).toBe(1);
  });

  it('counts candidates entering each stage beside the interviews held there', () => {
    const week = weeks.find(item => item.weekStart.getDate() === 14 && item.weekStart.getMonth() === 8)!;
    // c1 and c2 both moved into Screen; only c1's screen was held.
    expect(week).toMatchObject({ screensEntered: 2, screens: 1, hmScreensEntered: 1, hmScreens: 1 });
    // Entered stands when held is unknown.
    const stageOnly = events.filter(event => event.event_type === EventType.STAGE_CHANGE);
    const unknown = buildPipelineReviewWeeks(inScope, candidates, stageOnly, requisitions, ASOF)
      .find(item => item.weekStart.getTime() === week.weekStart.getTime())!;
    expect(unknown).toMatchObject({ screensEntered: 2, screens: null, hmScreensEntered: 1, hmScreens: null });
    expect(DEFAULT_PIPELINE_REVIEW_COLUMNS.slice(0, 2)).toEqual(['screensEntered', 'screens']);
  });

  it('opens exactly the rows it counted', () => {
    for (const week of weeks) {
      for (const column of PIPELINE_REVIEW_COLUMNS) {
        const rows = pipelineReviewCellRows(inScope, candidates, events, requisitions, users, ASOF, week.weekStart, column.key);
        expect(rows).toHaveLength(week[column.key] as number);
      }
    }
  });

  it('counts a group with no interview as 0 when the data records interviews elsewhere', () => {
    const outOnly = buildPipelineReviewWeeks(new Set(['out-1']), candidates, events, requisitions, ASOF);
    const week = outOnly.find(item => item.weekStart.getDate() === 7 && item.weekStart.getMonth() === 8)!;
    expect(week).toMatchObject({ screens: 0, hmScreens: 0, panels: 0 });
  });

  it('leaves the interview columns unknown, not 0, when the data records no interviews', () => {
    const stageOnly = events.filter(event => event.event_type === EventType.STAGE_CHANGE);
    const unknown = buildPipelineReviewWeeks(inScope, candidates, stageOnly, requisitions, ASOF);
    expect(unknown.every(week => week.screens === null && week.hmScreens === null && week.panels === null)).toBe(true);
    expect(pipelineReviewTotals(unknown)).toMatchObject({ screens: null, hmScreens: null, panels: null, hires: 1 });
    expect(pipelineReviewAverages(unknown)).toMatchObject({ screens: null, panels: null });
  });

  it('leaves unknown only the column whose stage the data has no interview at', () => {
    const noScreens = events.filter(event => event.event_type !== EventType.SCREEN_COMPLETED);
    const report = buildPipelineReviewWeeks(inScope, candidates, noScreens, requisitions, ASOF);
    expect(report.every(week => week.screens === null)).toBe(true);
    const week = report.find(item => item.weekStart.getDate() === 14 && item.weekStart.getMonth() === 8)!;
    expect(week).toMatchObject({ screens: null, hmScreens: 1, panels: 0 });
    expect(pipelineReviewTotals(report)).toMatchObject({ screens: null, hmScreens: 1, panels: 1 });
  });

  it('takes the unfiltered data\'s answer: a channel with no interviews counts 0 where the data records them', () => {
    // A source filter kept stage moves only; the provider asked the data
    // before the filter.
    const stageOnly = events.filter(event => event.event_type === EventType.STAGE_CHANGE);
    const recorded = { SCREEN: true, HM_SCREEN: true, ONSITE: false };
    const report = buildPipelineReviewWeeks(inScope, candidates, stageOnly, requisitions, ASOF, undefined, recorded);
    expect(report.every(week => week.screens === 0 && week.hmScreens === 0 && week.panels === null)).toBe(true);
    const week = report.find(item => item.weekStart.getDate() === 14 && item.weekStart.getMonth() === 8)!;
    expect(pipelineReviewCellRows(inScope, candidates, stageOnly, requisitions, users, ASOF, week.weekStart, 'screens', undefined, recorded)).toEqual([]);
  });

  it('counts an interview recorded by scorecard alone in its held column, unless the org switch is off', () => {
    // c2 was moved into Screen in the week of 14 Sep and never booked; the
    // interviewer filed a scorecard naming Wednesday as the day.
    const card = {
      event_id: 'card-c2', candidate_id: 'c2', req_id: 'in-1', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'SCREEN',
      event_at: new Date('2026-09-17T18:00:00Z'),
      metadata_json: JSON.stringify({ interviewer_id: 'hm-a', gh_interview_id: 5, interview_name: 'Recruiter Screen', interviewed_at: '2026-09-16T19:00:00Z' }),
    } as unknown as Event;
    // The kit was booked on another role (placed at no stage, cancelled): a
    // card for a kit never booked anywhere is a review step, not an interview.
    const kitBooked = {
      event_id: 'kit-booked', candidate_id: 'c-elsewhere', req_id: 'req-elsewhere', event_type: EventType.INTERVIEW_SCHEDULED, from_stage: null, to_stage: null,
      actor_user_id: 'u-coordinator', event_at: new Date('2026-01-05T17:00:00Z'),
      metadata_json: JSON.stringify({ interview_name: 'Recruiter Screen', cancelled_at: '2026-01-04T17:00:00Z' }),
    } as unknown as Event;
    const withCard = [...events, card, kitBooked];
    const weekOf = (report: ReturnType<typeof buildPipelineReviewWeeks>) => report.find(item => item.weekStart.getDate() === 14 && item.weekStart.getMonth() === 8)!;

    const on = weekOf(buildPipelineReviewWeeks(inScope, candidates, withCard, requisitions, ASOF));
    expect(on).toMatchObject({ screensEntered: 2, screens: 2 });
    const rows = pipelineReviewCellRows(inScope, candidates, withCard, requisitions, users, ASOF, on.weekStart, 'screens');
    expect(rows).toHaveLength(2);
    expect(rows.find(row => row.candidateId === 'c2')?.interview?.status).toBe('Recorded by scorecard, not scheduled in Greenhouse');

    const off = weekOf(buildPipelineReviewWeeks(inScope, candidates, withCard, requisitions, ASOF, undefined, undefined, false));
    expect(off).toMatchObject({ screensEntered: 2, screens: 1 });
    expect(pipelineReviewCellRows(inScope, candidates, withCard, requisitions, users, ASOF, off.weekStart, 'screens', undefined, undefined, false)).toHaveLength(1);
  });

  it('carries the held counts the app worked out (never-booked kits counted at Greenhouse\'s stage) through the Funnel report link unchanged', () => {
    // The link stores the weeks the app built from every loaded row and the
    // store's booked-kit set; the policy strips booking metadata, so the held
    // rule must never run again on what the link serves.
    const screenCard = {
      event_id: 'card-c2', candidate_id: 'c2', req_id: 'in-1', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'SCREEN',
      event_at: new Date('2026-09-17T18:00:00Z'),
      metadata_json: JSON.stringify({ interviewer_id: 'hm-a', gh_interview_id: 5, interview_name: 'Recruiter Screen', interviewed_at: '2026-09-16T19:00:00Z' }),
    } as unknown as Event;
    // Application Review is never booked anywhere: until an admin maps the step, this card counts as an HM screen.
    const reviewCard = {
      event_id: 'card-review', candidate_id: 'c2', req_id: 'in-1', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'HM_SCREEN',
      event_at: new Date('2026-09-17T18:00:00Z'),
      metadata_json: JSON.stringify({ interviewer_id: 'hm-a', gh_interview_id: 9, interview_name: 'Application Review', interviewed_at: '2026-09-16T19:00:00Z' }),
    } as unknown as Event;
    // Recruiter Screen is booked only on a role outside the group.
    const kitBooked = {
      event_id: 'kit-booked', candidate_id: 'c-elsewhere', req_id: 'req-elsewhere', event_type: EventType.INTERVIEW_SCHEDULED, from_stage: null, to_stage: null,
      actor_user_id: 'u-coordinator', event_at: new Date('2026-01-05T17:00:00Z'),
      metadata_json: JSON.stringify({ interview_name: 'Recruiter Screen', cancelled_at: '2026-01-04T17:00:00Z' }),
    } as unknown as Event;
    const store = [...events, screenCard, reviewCard, kitBooked];
    const kits = bookedKitsOf(store);
    const stages = interviewStagesRecorded(store, { bookedKits: kits });
    const appWeeks = buildPipelineReviewWeeks(inScope, candidates, store, requisitions, ASOF, undefined, stages, true, undefined, kits);
    const weekOf = (report: ReturnType<typeof buildPipelineReviewWeeks>) => report.find(item => item.weekStart.getDate() === 14 && item.weekStart.getMonth() === 8)!;
    // c1's booked screen and c2's unbooked one; c1's booked HM screen and c2's Application Review card.
    expect(weekOf(appWeeks)).toMatchObject({ screensEntered: 2, screens: 2, hmScreens: 2 });
    // The booked-kit set changes no count: the same weeks whether or not the review kit is in it.
    expect(weekOf(buildPipelineReviewWeeks(inScope, candidates, store, requisitions, ASOF, undefined, stages, true, undefined, new Set([...kits, 'application review']))).hmScreens).toBe(2);

    const pack = buildLeaderView({ requisitions: [], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, filters: { dateRange: { startDate: new Date('2026-01-01'), endDate: ASOF }, useWeighted: false, normalizeByLoad: false }, structure: null, rootId: null, depth: 'all', asOf: ASOF });
    const stored = buildPipelineReviewSharePayload({
      orgName: 'Example Org', namesMasked: false, asOf: ASOF, greenhouseHost: null, columns: DEFAULT_PIPELINE_REVIEW_COLUMNS, detail: false,
      groups: [{ label: 'Northstar', leaders: [], roles: [], pack, openReqRows: [], people: {}, weeks: appWeeks }],
    });
    // What the share function serves a reader: the stored row, sanitized again.
    const served = sanitizeSharePayload('pipeline-review', JSON.parse(JSON.stringify(stored))).payload as unknown as PipelineReviewSharePayload;
    expect(revivePipelineReviewWeeks(served.groups[0].weeks as never)).toEqual(appWeeks);

    // Rebuilt from the group's own rows, with that slice's own kit set, the
    // screens are the same: the kit set no longer changes a count.
    const slice = store.filter(event => inScope.has(event.req_id));
    expect(weekOf(buildPipelineReviewWeeks(inScope, candidates, slice, requisitions, ASOF, undefined, stages, true, undefined, bookedKitsOf(slice))).screens).toBe(2);
  });

  it("carries each role's hiring manager on a shared link, masked like every other name", () => {
    const pack = buildLeaderView({ requisitions: [], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, filters: { dateRange: { startDate: new Date('2026-01-01'), endDate: ASOF }, useWeighted: false, normalizeByLoad: false }, structure: null, rootId: null, depth: 'all', asOf: ASOF });
    const roles = [{ title: 'Firmware Engineer', count: 2, hiringManager: 'Nils Ortiz' }, { title: 'Civil Engineer', count: 1, hiringManager: null }];
    const share = (namesMasked: boolean) => {
      const stored = buildPipelineReviewSharePayload({
        orgName: 'Example Org', namesMasked, asOf: ASOF, greenhouseHost: null, columns: DEFAULT_PIPELINE_REVIEW_COLUMNS, detail: false,
        groups: [{ label: 'Northstar', leaders: [], roles, pack, openReqRows: [], people: {}, weeks: [] }],
      });
      return (sanitizeSharePayload('pipeline-review', JSON.parse(JSON.stringify(stored))).payload as unknown as PipelineReviewSharePayload).groups[0].roles;
    };
    expect(share(false)).toEqual(roles);
    expect(share(true)?.map(role => role.hiringManager)).toEqual(['Person 1', null]);
  });

  it('averages over full weeks only', () => {
    const averages = pipelineReviewAverages(weeks)!;
    expect(averages.hires).toBeCloseTo(1 / 11);
  });
});

describe('a report in its link', () => {
  it('round-trips groups, title words, columns, weeks and detail', () => {
    const spec = {
      groups: [
        { label: 'Northstar', rootIds: ['21_Odile_Whitfield'] },
        { label: 'GAMMA Engineering', rootIds: ['19_Desmond', '18_Wendell'], titleTerms: ['engineer', ' designer', ''] },
      ],
      columns: ['applicants', 'hires'] as const,
      weeks: 26,
      detail: false,
    };
    const parsed = parsePipelineReviewSpec(pipelineReviewSearch({ ...spec, columns: [...spec.columns] }));
    expect(parsed.groups).toEqual([
      { label: 'Northstar', rootIds: ['21_Odile_Whitfield'] },
      { label: 'GAMMA Engineering', rootIds: ['19_Desmond', '18_Wendell'], titleTerms: ['engineer', 'designer'] },
    ]);
    expect(parsed.columns).toEqual(['applicants', 'hires']);
    expect(parsed.weeks).toBe(26);
    expect(parsed.detail).toBe(false);
  });

  it('falls back to the defaults for what it does not know', () => {
    const parsed = parsePipelineReviewSpec(new URLSearchParams('cols=bogus&weeks=13'));
    expect(parsed.columns).toEqual(DEFAULT_PIPELINE_REVIEW_COLUMNS);
    expect(parsed.weeks).toBe(12);
    expect(parsed.detail).toBe(true);
  });

  it('matches a role by any title word, ignoring blanks and case', () => {
    expect(matchesTitleTerms('Senior Platform Software Engineer', ['firmware', 'ENGINEER'])).toBe(true);
    expect(matchesTitleTerms('Electrician, Facilities', ['engineer'])).toBe(false);
    expect(matchesTitleTerms('Anything', ['', ' '])).toBe(true);
  });
});

describe('rolesIncluded', () => {
  it('orders titles as people read numbers: Role 2 before Role 10', () => {
    const reqs = ['Role 10', 'Role 2', 'Role 1'].map((title, index) => ({ req_id: `r${index}`, req_title: title, status: 'Open' })) as unknown as Requisition[];
    expect(rolesIncluded(reqs, new Set(['r0', 'r1', 'r2']), ASOF, 12).map(role => role.title)).toEqual(['Role 1', 'Role 2', 'Role 10']);
  });

  it('lists open roles and roles closed in the window, by title', () => {
    const reqs = [
      { req_id: 'a', req_title: 'Firmware Engineer', status: 'Open' },
      { req_id: 'b', req_title: 'Firmware Engineer', status: 'Open' },
      { req_id: 'c', req_title: 'Civil Engineer', status: 'Closed', closed_at: new Date('2026-09-01T18:00:00Z') },
      { req_id: 'd', req_title: 'Old Role', status: 'Closed', closed_at: new Date('2025-01-01T00:00:00Z') },
      { req_id: 'e', req_title: 'Out of scope', status: 'Open' },
    ] as unknown as Requisition[];
    expect(rolesIncluded(reqs, new Set(['a', 'b', 'c', 'd']), ASOF, 12)).toEqual([
      { title: 'Civil Engineer (closed Sep 1)', count: 1, hiringManagerId: null },
      { title: 'Firmware Engineer', count: 2, hiringManagerId: null },
    ]);
  });

  it('lists an on-hold role on its own "(on hold)" line, apart from an open copy of the title', () => {
    const reqs = [
      { req_id: 'a', req_title: 'Firmware Engineer', status: 'Open' },
      { req_id: 'h', req_title: 'Firmware Engineer', status: 'OnHold' },
    ] as unknown as Requisition[];
    expect(rolesIncluded(reqs, new Set(['a', 'h']), ASOF, 12)).toEqual([
      { title: 'Firmware Engineer', count: 1, hiringManagerId: null },
      { title: 'Firmware Engineer (on hold)', count: 1, hiringManagerId: null },
    ]);
  });

  it('lists a closed role with no close date only when it has activity inside the window', () => {
    const reqs = [
      { req_id: 'x', req_title: 'Quiet Closed Role', status: 'Closed', closed_at: null },
      { req_id: 'y', req_title: 'Busy Closed Role', status: 'Closed', closed_at: null },
      { req_id: 'z', req_title: 'Hired Closed Role', status: 'Closed', closed_at: null },
    ] as unknown as Requisition[];
    const activity = {
      events: [
        { event_id: 'e1', candidate_id: 'c1', req_id: 'y', event_at: new Date('2026-09-10T00:00:00Z') },
        { event_id: 'e2', candidate_id: 'c2', req_id: 'x', event_at: new Date('2025-01-10T00:00:00Z') },
      ] as unknown as Event[],
      candidates: [
        { candidate_id: 'c3', req_id: 'z', applied_at: new Date('2025-01-01T00:00:00Z'), hired_at: new Date('2026-09-05T00:00:00Z') },
        { candidate_id: 'c2', req_id: 'x', applied_at: new Date('2025-01-01T00:00:00Z'), hired_at: null },
      ] as unknown as Candidate[],
    };
    const ids = new Set(['x', 'y', 'z']);
    expect(rolesIncluded(reqs, ids, ASOF, 12)).toEqual([]);
    expect(rolesIncluded(reqs, ids, ASOF, 12, activity)).toEqual([
      { title: 'Busy Closed Role (closed)', count: 1, hiringManagerId: null },
      { title: 'Hired Closed Role (closed)', count: 1, hiringManagerId: null },
    ]);
  });

  it('lists a title once per hiring manager, and leaves the sync placeholder unnamed', () => {
    const reqs = [
      { req_id: 'a', req_title: 'Firmware Engineer', status: 'Open', hiring_manager_id: 'gh-hm-1' },
      { req_id: 'b', req_title: 'Firmware Engineer', status: 'Open', hiring_manager_id: 'gh-hm-1' },
      { req_id: 'c', req_title: 'Firmware Engineer', status: 'Open', hiring_manager_id: 'gh-hm-2' },
      { req_id: 'd', req_title: 'Civil Engineer', status: 'Open', hiring_manager_id: 'gh-hm-unknown' },
    ] as unknown as Requisition[];
    expect(rolesIncluded(reqs, new Set(['a', 'b', 'c', 'd']), ASOF, 12)).toEqual([
      { title: 'Civil Engineer', count: 1, hiringManagerId: null },
      { title: 'Firmware Engineer', count: 2, hiringManagerId: 'gh-hm-1' },
      { title: 'Firmware Engineer', count: 1, hiringManagerId: 'gh-hm-2' },
    ]);
  });
});
