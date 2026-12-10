/**
 * The example data, run through the app's own builders: the same rows go
 * through `transformRawData` (the path the live Leader link uses) and every
 * screen on the landing is built from them by the function the app calls,
 * with one clock: the visitor's, to the half hour. Built once per half hour;
 * each section is built the first time a demo asks for it.
 */
import { addWeeks, endOfDay, subDays } from 'date-fns';
import { DEFAULT_CONFIG, type DashboardConfig, type StageMapping } from '../../../productivity-dashboard/types/config';
import type { Candidate, Event, Requisition, User } from '../../../productivity-dashboard/types/entities';
import type { DashboardContextType } from '../../../productivity-dashboard/hooks/useDashboardContext';
import { transformRawData } from '../../../productivity-dashboard/services/rowTransform';
import { buildOpenReqStatus, type OpenReqStatusBuild } from '../../../productivity-dashboard/services/openReqBuild';
import {
  buildInterviewCalendar,
  groupVisits,
  interviewsInRange,
  visitsByStage,
  withLiveStatus,
  type CalendarInterview,
  type CalendarVisit,
  type InterviewCalendarData,
} from '../../../productivity-dashboard/services/interviewCalendarService';
import { buildRoleOutcome, type RoleOutcome } from '../../../productivity-dashboard/services/roleOutcomeService';
import { computeExpectedHires, isPendingOffer } from '../../../productivity-dashboard/services/expectedHiresService';
import { basisForCandidates, buildHiringOutcomes, type HiringOutcomes } from '../../../productivity-dashboard/services/hiringOutcomesService';
import { buildStarts, type StartsSummary } from '../../../productivity-dashboard/services/startsService';
import { defaultPeriodFor, type HiresPeriod } from '../../../productivity-dashboard/services/hiresTrendService';
import { buildLiveLeaderPack } from '../../../productivity-dashboard/services/liveLeaderView';
import type { LeaderViewPack } from '../../../productivity-dashboard/services/leaderViewService';
import type { ReqPipelineEvidence } from '../../../productivity-dashboard/services/openReqPipelineEvidence';
import type { OpenReqRow } from '../../../productivity-dashboard/services/openReqStatusService';
import type { DateRange } from '../../../productivity-dashboard/types/metrics';
import { buildDemoRows, type DemoRows } from './demoDataset';

export interface DemoStore {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
}

export interface CalendarDemo {
  data: InterviewCalendarData;
  weekStart: Date;
  /** This week's interviews, last week's and next week's, on the page's clock. */
  week: CalendarInterview[];
  visits: CalendarVisit[];
  prior: ReturnType<typeof visitsByStage>;
  next: ReturnType<typeof visitsByStage>;
}

export interface RoleDemo {
  req: Requisition;
  /** The role's Open req status row: what is left to fill and whether it is paused. */
  row: OpenReqRow;
  outcome: RoleOutcome;
  evidence: ReqPipelineEvidence;
  interviews: CalendarInterview[];
  visits: CalendarVisit[];
  calendar: InterviewCalendarData;
  candidateById: Map<string, Candidate>;
}

export interface HiresDemo {
  outcomes: HiringOutcomes;
  starts: StartsSummary;
  dateRange: DateRange;
}

export interface DemoModel {
  rows: DemoRows;
  today: Date;
  now: Date;
  config: DashboardConfig;
  store: DemoStore;
  userNames: Map<string, string>;
  candidateNames: Map<string, string>;
  dashboardStub: DashboardContextType;
  openReqs: () => OpenReqStatusBuild & { heroRows: OpenReqRow[] };
  calendar: () => CalendarDemo;
  role: () => RoleDemo;
  hires: (period?: HiresPeriod) => HiresDemo;
  leader: () => LeaderViewPack;
}

/** The app's config with the example ATS's stage names mapped. */
export function demoConfig(rows: DemoRows): DashboardConfig {
  return {
    ...DEFAULT_CONFIG,
    stageMapping: { mappings: rows.stageMappings as StageMapping[], unmappedStages: [], isComplete: true },
  };
}

function once<T>(build: () => T): () => T {
  let value: T | undefined;
  let built = false;
  return () => {
    if (!built) { value = build(); built = true; }
    return value as T;
  };
}

export function createDemoModel(at: Date): DemoModel {
  const rows = buildDemoRows(at);
  const { now } = rows;
  const config = demoConfig(rows);
  const store: DemoStore = transformRawData(rows.requisitions, rows.candidates, rows.events, rows.users);
  const userNames = new Map(store.users.map(user => [user.user_id, user.name]));
  const dataStore = { ...store, config, lastImportAt: now, importSource: 'api' };
  // The last 90 days: the window the Leader View's "Hires · last 90 days" counts, so the two frames agree.
  const filters = { dateRange: { startDate: subDays(now, 90), endDate: endOfDay(now) }, useWeighted: false, normalizeByLoad: false };
  const dashboardStub = {
    state: { dataStore, filters },
    storeWithReviewQueues: dataStore,
    rawDataStore: dataStore,
    hiringDataStore: dataStore,
    dataWindowStart: null,
  } as unknown as DashboardContextType;

  const openReqs = once(() => {
    const build = buildOpenReqStatus(store, config, now);
    const byId = new Map(build.inventory.map(row => [row.req.req_id, row]));
    const heroRows = rows.heroReqIds.map(id => byId.get(id)).filter((row): row is OpenReqRow => !!row);
    return { ...build, heroRows };
  });

  const calendarData = once(() => buildInterviewCalendar({ ...store, now, historyCutoff: null }));

  const calendar = once((): CalendarDemo => {
    const data = calendarData();
    const weekStart = rows.boardWeekStart;
    const live = (list: CalendarInterview[]) => list.map(iv => withLiveStatus(iv, now, data.config));
    const week = live(interviewsInRange(data.interviews, weekStart, addWeeks(weekStart, 1)));
    const prior = live(interviewsInRange(data.interviews, addWeeks(weekStart, -1), weekStart));
    const next = live(interviewsInRange(data.interviews, addWeeks(weekStart, 1), addWeeks(weekStart, 2)));
    return { data, weekStart, week, visits: groupVisits(week), prior: visitsByStage(groupVisits(prior)), next: visitsByStage(groupVisits(next)) };
  });

  const role = once((): RoleDemo => {
    const reqId = rows.roles.backend;
    const req = store.requisitions.find(item => item.req_id === reqId)!;
    const { inventory, pipelineEvidence } = openReqs();
    const row = inventory.find(item => item.req.req_id === reqId)!;
    const roleCandidates = store.candidates.filter(c => c.req_id === reqId);
    const data = calendarData();
    const interviews = data.interviews.filter(iv => iv.reqId === reqId).map(iv => withLiveStatus(iv, now, data.config));
    return {
      req,
      row,
      outcome: buildRoleOutcome(req, roleCandidates, now, now),
      evidence: pipelineEvidence(row),
      interviews,
      visits: groupVisits(interviews),
      calendar: data,
      candidateById: new Map(roleCandidates.map(c => [c.candidate_id, c])),
    };
  });

  const expected = once(() => computeExpectedHires(store.requisitions, store.candidates.filter(isPendingOffer), store.candidates));
  const hiresCache = new Map<HiresPeriod, HiresDemo>();
  const hires = (period?: HiresPeriod): HiresDemo => {
    const dateRange = filters.dateRange;
    const requested = period ?? defaultPeriodFor(dateRange);
    const cached = hiresCache.get(requested);
    if (cached) return cached;
    const outcomes = buildHiringOutcomes({
      candidates: store.candidates,
      historicalCandidates: store.candidates,
      perOffer: expected().perOffer,
      dateRange,
      requestedPeriod: requested,
      basis: basisForCandidates(store.candidates),
      ledgerStatus: 'ready',
      dataWindowStart: null,
      today: now,
    });
    const value = { outcomes, starts: buildStarts({ candidates: store.candidates, dateRange, today: now }), dateRange };
    hiresCache.set(requested, value);
    return value;
  };

  const leader = once(() => buildLiveLeaderPack({
    asOf: now.toISOString(),
    windowMonths: 12,
    requisitions: rows.requisitions,
    candidates: rows.candidates,
    events: rows.events,
    users: rows.users,
    structure: null,
    config,
    scope: { rootId: null, depth: 'all' },
  }));

  return { rows, today: rows.today, now, config, store, userNames, candidateNames: rows.names, dashboardStub, openReqs, calendar, role, hires, leader };
}

/** The example data's clock: a moment, down to the half hour, so a page and its drawers read one time. */
export function demoNow(at: Date): Date {
  const d = new Date(at);
  d.setMinutes(d.getMinutes() < 30 ? 0 : 30, 0, 0);
  return d;
}

let cached: { at: number; model: DemoModel } | null = null;

/** The model for a moment (see demoNow), built once: every demo on the page shares it. */
export function demoModel(at: Date): DemoModel {
  const now = demoNow(at).getTime();
  if (!cached || cached.at !== now) cached = { at: now, model: createDemoModel(new Date(now)) };
  return cached.model;
}
