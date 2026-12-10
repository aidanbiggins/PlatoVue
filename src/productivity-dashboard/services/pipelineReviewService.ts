/**
 * Pipeline review: a standing weekly look at the hiring funnel for a few named
 * groups of the org chart (for example one leader's whole org, or the roles
 * under a few named managers).
 *
 * A group is a label and one or more leaders in the published org structure;
 * its roles are every requisition owned by a hiring manager in those leaders'
 * branches, the same scope the Leader view uses. The groups live in the page
 * URL (`?group=Northstar:21_Odile_Whitfield&group=GAMMA:19_Desmond_Okafor,18_Wendell_Tisdale`),
 * so nothing about any one company is written into the product.
 *
 * The weekly table is the Overview's Weekly funnel activity over the group's
 * requisitions (calculateWeeklyTrends): candidates entering recruiter screen,
 * HM screen and onsite beside the interviews held there (the Interview
 * Calendar's rule), offers by the day they were extended, hires by hire date.
 * The same rows open behind each cell (collectWeekEvidence). Entered and held
 * in one week are different people; the report never divides them.
 */

import { format, startOfWeek, subWeeks } from 'date-fns';
import type { Candidate, Event, Requisition, User } from '../types/entities';
import type { MetricFilters } from '../types/metrics';
import type { OrgStructurePayload } from '../types/orgStructure';
import { calculateWeeklyHeldVerdicts, calculateWeeklyTrends, collectWeekEvidence, type HeldInterviewOptions, type WeekEvidenceRow } from './metricsEngine';
import type { HeldVerdict } from './panelScorecards';
import { bookedKitsOf, interviewStagesRecorded, type HeldSeriesStage, type InterviewStagesRecorded } from './interviewCalendarService';
import { orgMatchIds, orgScopeNodeIds } from './orgStructureParser';
import { resolveOrgNodeId } from './orgNodeIdentity';
import type { InterviewStepMap } from '../types/config';

/** Weeks the table covers by default, the current (partial) week included. */
export const PIPELINE_REVIEW_WEEKS = 12;
/** The spans a report may cover, in weeks. */
export const PIPELINE_REVIEW_WEEK_OPTIONS = [4, 8, 12, 26, 52] as const;

export interface PipelineReviewGroupSpec {
  label: string;
  /** Org-structure node ids of the leaders whose branches make up the group. */
  rootIds: string[];
  /**
   * Keep only roles whose title contains one of these words ("engineer",
   * "designer"); empty keeps every role in the branches.
   */
  titleTerms?: string[];
}

/**
 * How a report's screen, HM screen and onsite columns count: interviews held,
 * or stage entries. Reports count held interviews; a link shared before
 * 2026-09-28 stored stage entries and keeps its words ('entered').
 */
export type PipelineReviewInterviewMeasure = 'held' | 'entered';

/**
 * Every column a report can show, in funnel order, with the words the table
 * uses. `enteredLabel` is what an older shared link, which counted stage
 * entries, calls the column.
 */
export const PIPELINE_REVIEW_COLUMNS = [
  { key: 'applicants', label: 'Applications', evidence: 'applicants' },
  { key: 'screensEntered', label: 'Entered recruiter screen', evidence: 'screensEntered' },
  { key: 'screens', label: 'Recruiter screens held', enteredLabel: 'Recruiter screens', evidence: 'screens' },
  { key: 'hmScreensEntered', label: 'Entered HM screen', evidence: 'submissionsEntered' },
  { key: 'hmScreens', label: 'HM screens held', enteredLabel: 'HM screens', evidence: 'submissions' },
  { key: 'panelsEntered', label: 'Entered onsite', evidence: 'onsitesEntered' },
  { key: 'panels', label: 'Onsites held', enteredLabel: 'Interviews', evidence: 'onsites' },
  { key: 'offers', label: 'Offers', evidence: 'offers' },
  { key: 'hires', label: 'Hires', evidence: 'hires' },
  { key: 'offerDeclines', label: 'Offer declines', evidence: 'offerDeclines' },
  { key: 'withdrawals', label: 'Withdrawals', evidence: 'withdrawals' },
] as const;

export type PipelineReviewColumn = typeof PIPELINE_REVIEW_COLUMNS[number]['key'];

/** A column's words for a report counting `measure`. */
export function pipelineReviewColumnLabel(key: PipelineReviewColumn, measure: PipelineReviewInterviewMeasure = 'held'): string {
  const spec = PIPELINE_REVIEW_COLUMNS.find(column => column.key === key);
  if (!spec) return key;
  return measure === 'entered' && 'enteredLabel' in spec ? spec.enteredLabel : spec.label;
}

const HELD_COLUMN_STAGE: Partial<Record<PipelineReviewColumn, HeldSeriesStage>> = { screens: 'SCREEN', hmScreens: 'HM_SCREEN', panels: 'ONSITE' };

/**
 * The stage whose held interviews a column counts; null for the others. Such
 * a column is unknown (null) when the data records no interview at its stage.
 */
export const heldColumnStage = (key: PipelineReviewColumn): HeldSeriesStage | null => HELD_COLUMN_STAGE[key] ?? null;

/** The columns that count interviews held. */
export const isHeldInterviewColumn = (key: PipelineReviewColumn): boolean => heldColumnStage(key) !== null;

/** The columns a stored link with none recorded showed: the five funnel stages, before entered counts existed. */
export const STORED_REVIEW_DEFAULT_COLUMNS: PipelineReviewColumn[] = ['screens', 'hmScreens', 'panels', 'offers', 'hires'];

/** The columns a new report starts with: recruiter screens (entered and held) through hires. */
export const DEFAULT_PIPELINE_REVIEW_COLUMNS: PipelineReviewColumn[] = ['screensEntered', 'screens', 'hmScreensEntered', 'hmScreens', 'panelsEntered', 'panels', 'offers', 'hires'];

/** Everything a report is: its groups, its columns, its span, and whether role detail follows the table. */
export interface PipelineReviewSpec {
  groups: PipelineReviewGroupSpec[];
  columns: PipelineReviewColumn[];
  weeks: number;
  detail: boolean;
}

/** Screen, HM screen and onsite counts are null when the data records no interview at that stage (unknown, not 0). */
export interface PipelineReviewWeek extends Record<PipelineReviewColumn, number | null> {
  /** Monday the week starts. */
  weekStart: Date;
  /** The week is still running (it holds `asOf`). */
  partial: boolean;
}

/**
 * `group=Label:root1,root2;roles=engineer,designer` params, in order. A group
 * with no leader, or a param that does not parse, is skipped rather than
 * guessed at.
 */
export function parsePipelineReviewGroups(params: URLSearchParams): PipelineReviewGroupSpec[] {
  const groups: PipelineReviewGroupSpec[] = [];
  for (const raw of params.getAll('group')) {
    const split = raw.indexOf(':');
    if (split <= 0) continue;
    const label = raw.slice(0, split).trim();
    const [ids, ...options] = raw.slice(split + 1).split(';');
    const rootIds = ids.split(',').map(id => id.trim()).filter(Boolean);
    const roles = options.find(option => option.startsWith('roles='));
    const titleTerms = roles ? roles.slice('roles='.length).split(',').map(term => term.trim()).filter(Boolean) : [];
    if (label && rootIds.length) groups.push({ label, rootIds, ...(titleTerms.length ? { titleTerms } : {}) });
  }
  return groups;
}

/** The whole report from its link. Unknown columns and spans fall back to the defaults. */
export function parsePipelineReviewSpec(params: URLSearchParams): PipelineReviewSpec {
  const known = new Set<string>(PIPELINE_REVIEW_COLUMNS.map(column => column.key));
  const asked = (params.get('cols') ?? '').split(',').filter(key => known.has(key)) as PipelineReviewColumn[];
  const columns = PIPELINE_REVIEW_COLUMNS.map(column => column.key).filter(key => asked.includes(key));
  const weeks = Number(params.get('weeks'));
  return {
    groups: parsePipelineReviewGroups(params),
    columns: columns.length ? columns : DEFAULT_PIPELINE_REVIEW_COLUMNS,
    weeks: (PIPELINE_REVIEW_WEEK_OPTIONS as readonly number[]).includes(weeks) ? weeks : PIPELINE_REVIEW_WEEKS,
    detail: params.get('detail') !== '0',
  };
}

/** The link for a report: the inverse of parsePipelineReviewSpec. */
export function pipelineReviewSearch(spec: PipelineReviewSpec): URLSearchParams {
  const params = new URLSearchParams();
  for (const group of spec.groups) {
    if (!group.label.trim() || !group.rootIds.length) continue;
    const terms = (group.titleTerms ?? []).map(term => term.trim()).filter(Boolean);
    const roles = terms.length ? `;roles=${terms.join(',')}` : '';
    params.append('group', `${group.label.trim().replace(/:/g, ' ')}:${group.rootIds.join(',')}${roles}`);
  }
  params.set('cols', spec.columns.join(','));
  params.set('weeks', String(spec.weeks));
  if (!spec.detail) params.set('detail', '0');
  return params;
}

/** A role belongs to a group with title words when its title contains any of them. */
export function matchesTitleTerms(title: string | null | undefined, terms: string[] | undefined): boolean {
  const words = (terms ?? []).map(term => term.trim().toLowerCase()).filter(Boolean);
  if (!words.length) return true;
  const text = (title ?? '').toLowerCase();
  return words.some(word => text.includes(word));
}

/** One line of a group's "Roles included": a title, how many requisitions share it, and their hiring manager's name (null: none recorded, or an older link). */
export interface PipelineReviewRole {
  title: string;
  count: number;
  hiringManager?: string | null;
}

/**
 * The roles a group's numbers cover: requisitions open now, on hold (listed
 * apart as "(on hold)"), closed inside the window ("(closed Oct 19)"), or
 * closed with no recorded close date but with activity inside the window
 * ("(closed)"), by hiring manager and title with how many requisitions share
 * both. A closed role stays listed because its earlier weeks are in the counts.
 */
export function rolesIncluded(
  requisitions: Requisition[],
  reqIds: ReadonlySet<string>,
  asOf: Date,
  weeks: number,
  activity?: { candidates: Candidate[]; events: Event[] },
): Array<{ title: string; count: number; hiringManagerId: string | null }> {
  const since = startOfWeek(subWeeks(asOf, weeks - 1));
  const inRange = (at: Date | null | undefined): boolean => !!at && at >= since && at <= asOf;
  const activeReqIds = new Set<string>();
  if (activity) {
    for (const event of activity.events) {
      if (reqIds.has(event.req_id) && inRange(event.event_at)) activeReqIds.add(event.req_id);
    }
    for (const candidate of activity.candidates) {
      if (reqIds.has(candidate.req_id) && (inRange(candidate.applied_at) || inRange(candidate.hired_at))) activeReqIds.add(candidate.req_id);
    }
  }
  const titles = new Map<string, { title: string; count: number; hiringManagerId: string | null }>();
  for (const req of requisitions) {
    if (!reqIds.has(req.req_id)) continue;
    const onHold = req.status === 'OnHold';
    const closedInWindow = req.closed_at ? req.closed_at >= since : false;
    const undatedWithActivity = !req.closed_at && activeReqIds.has(req.req_id);
    if (req.status !== 'Open' && !onHold && !closedInWindow && !undatedWithActivity) continue;
    const baseTitle = (req.req_title ?? '').trim() || 'Untitled role';
    const closed = req.status !== 'Open' && !onHold;
    const title = onHold ? `${baseTitle} (on hold)`
      : closed ? `${baseTitle} (closed${req.closed_at ? ` ${format(req.closed_at, 'MMM d')}` : ''})`
        : baseTitle;
    // The sync's placeholder for a job with no hiring manager is not a person.
    const hiringManagerId = req.hiring_manager_id && !req.hiring_manager_id.endsWith('-unknown') ? req.hiring_manager_id : null;
    const key = `${hiringManagerId ?? ''}|${title.toLowerCase()}`;
    const entry = titles.get(key) ?? { title, count: 0, hiringManagerId };
    entry.count += 1;
    titles.set(key, entry);
  }
  return [...titles.values()].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
}

/**
 * The report with every saved leader id matched to the published chart
 * (orgNodeIdentity.ts): a re-exported chart renumbers its ids, and a leader
 * still in it keeps their place in the report. An id the chart cannot place
 * stays as it is (the page says that leader is gone); duplicates collapse.
 */
export function healPipelineReviewSpec(spec: PipelineReviewSpec, structure: OrgStructurePayload | null): PipelineReviewSpec {
  if (!structure) return spec;
  const nodes = structure.nodes ?? [];
  let changed = false;
  const groups = spec.groups.map(group => {
    const rootIds = [...new Set(group.rootIds.map(id => resolveOrgNodeId(nodes, id) ?? id))];
    if (rootIds.length !== group.rootIds.length || rootIds.some((id, index) => id !== group.rootIds[index])) changed = true;
    return { ...group, rootIds };
  });
  return changed ? { ...spec, groups } : spec;
}

/** The leaders a group names that the published structure actually holds. */
export function resolveGroupLeaders(group: PipelineReviewGroupSpec, structure: OrgStructurePayload | null): { found: Array<{ id: string; name: string; title: string | null }>; missing: string[] } {
  const all = structure?.nodes ?? [];
  const nodes = new Map(all.map(node => [node.id, node]));
  const found: Array<{ id: string; name: string; title: string | null }> = [];
  const missing: string[] = [];
  for (const saved of group.rootIds) {
    const id = resolveOrgNodeId(all, saved);
    const node = id ? nodes.get(id) : undefined;
    if (node && id) found.push({ id, name: node.name, title: node.title ?? null }); else missing.push(saved);
  }
  return { found, missing };
}

/** Hiring-manager accounts in the group's branches, for a link to Open Req Status filtered the same way. */
export function groupHiringManagerIds(group: PipelineReviewGroupSpec, structure: OrgStructurePayload | null): string[] {
  if (!structure) return [];
  const scope = new Set<string>();
  for (const saved of group.rootIds) {
    const id = resolveOrgNodeId(structure.nodes, saved);
    if (!id) continue;
    for (const nodeId of orgScopeNodeIds(structure.nodes, id, 'all')) scope.add(nodeId);
  }
  const managers = new Set<string>();
  for (const [nodeId, ids] of Object.entries(structure.matches ?? {})) {
    if (scope.has(nodeId)) for (const managerId of orgMatchIds(ids)) managers.add(managerId);
  }
  return [...managers];
}

function scopedRows(reqIds: ReadonlySet<string>, candidates: Candidate[], events: Event[], requisitions: Requisition[]) {
  return {
    requisitions: requisitions.filter(req => reqIds.has(req.req_id)),
    candidates: candidates.filter(candidate => reqIds.has(candidate.req_id)),
    events: events.filter(event => reqIds.has(event.req_id)),
  };
}

/**
 * Asked of the whole loaded data before a group's rows are cut out: a group
 * with no interview at a stage the data records held 0 there, not unknown.
 * `recorded` is the caller's answer over the data before any filter; without
 * it, the events handed in are asked. `countScorecardOnly` is the org's
 * switch for interviews recorded by scorecard alone
 * (config.countScorecardOnlyInterviews; unset means on). `bookedKits` is
 * the caller's bookedKitsOf over the data before any filter; without it, the
 * events handed in are asked (before a group's rows are cut out).
 */
function heldOptions(events: Event[], asOf: Date, recorded: InterviewStagesRecorded | undefined, countScorecardOnly: boolean, timezone?: string, bookedKits?: ReadonlySet<string>, interviewSteps?: InterviewStepMap): HeldInterviewOptions {
  const kits = countScorecardOnly ? bookedKits ?? bookedKitsOf(events) : undefined;
  return {
    interviewStages: recorded ?? interviewStagesRecorded(events, { countScorecardOnly, timezone, bookedKits: kits, interviewSteps }),
    now: asOf,
    countScorecardOnlyInterviews: countScorecardOnly,
    timezone,
    interviewSteps,
    bookedKits: kits,
  };
}

function windowFilter(asOf: Date, weeks: number): MetricFilters {
  return {
    dateRange: { startDate: startOfWeek(subWeeks(asOf, weeks - 1)), endDate: asOf },
    useWeighted: false,
    normalizeByLoad: false,
  };
}

/**
 * What the weekly table is worked out from: the group's rows, the window and
 * the held rule (asked of the events before the group is cut out). Shared by
 * buildPipelineReviewWeeks and heldVerdictsByWeek, so the two count the same loops.
 */
function weeklyInputs(
  reqIds: ReadonlySet<string>,
  candidates: Candidate[],
  events: Event[],
  requisitions: Requisition[],
  asOf: Date,
  weeks: number,
  interviewStages: InterviewStagesRecorded | undefined,
  countScorecardOnlyInterviews: boolean,
  timezone: string | undefined,
  bookedKits: ReadonlySet<string> | undefined,
  interviewSteps: InterviewStepMap | undefined,
) {
  return {
    rows: scopedRows(reqIds, candidates, events, requisitions),
    filter: windowFilter(asOf, weeks),
    options: heldOptions(events, asOf, interviewStages, countScorecardOnlyInterviews, timezone, bookedKits, interviewSteps),
  };
}

/** The last `weeks` Monday–Sunday weeks of funnel activity on the given requisitions, oldest first. */
export function buildPipelineReviewWeeks(
  reqIds: ReadonlySet<string>,
  candidates: Candidate[],
  events: Event[],
  requisitions: Requisition[],
  asOf: Date,
  weeks: number = PIPELINE_REVIEW_WEEKS,
  /** Which stages the loaded data, before the source filter, records interviews at. */
  interviewStages?: InterviewStagesRecorded,
  /** The org's scorecard-only switch (config.countScorecardOnlyInterviews ?? true). */
  countScorecardOnlyInterviews: boolean = true,
  /** The org's IANA timezone (config.timezone): a recorded sitting is placed on the day its card names in that zone. */
  timezone?: string,
  /** The interview kits ever booked (bookedKitsOf over the loaded data before the source filter). */
  bookedKits?: ReadonlySet<string>,
  /** The admin's step mapping (config.interviewSteps). */
  interviewSteps?: InterviewStepMap,
): PipelineReviewWeek[] {
  const { rows, filter, options } = weeklyInputs(reqIds, candidates, events, requisitions, asOf, weeks, interviewStages, countScorecardOnlyInterviews, timezone, bookedKits, interviewSteps);
  const currentWeek = startOfWeek(asOf).getTime();
  return calculateWeeklyTrends(rows.candidates, rows.events, rows.requisitions, filter, undefined, undefined, options).map(trend => ({
    weekStart: trend.weekStart,
    partial: startOfWeek(trend.weekStart).getTime() === currentWeek,
    applicants: trend.applicants,
    screensEntered: trend.screensEntered,
    screens: trend.screens,
    hmScreensEntered: trend.submissionsEntered,
    hmScreens: trend.submissions,
    panelsEntered: trend.onsitesEntered,
    panels: trend.onsites,
    offers: trend.offers,
    hires: trend.hires,
    offerDeclines: trend.offerDeclines,
    withdrawals: trend.withdrawals,
  }));
}

/**
 * One week's held interviews (the Held cells of the weekly table), each as
 * its panel's verdict (heldVerdictOf), in start order. `screens.length`
 * equals that week's `screens` in buildPipelineReviewWeeks, and so on; null
 * where the count is null (the data records no interview at that stage).
 * App-only: never part of a shared report's payload (PipelineReviewWeek).
 */
export interface PipelineReviewHeldVerdicts {
  /** Monday the week starts, as buildPipelineReviewWeeks dates it. */
  weekStart: Date;
  screens: HeldVerdict[] | null;
  hmScreens: HeldVerdict[] | null;
  panels: HeldVerdict[] | null;
}

/**
 * The verdicts behind buildPipelineReviewWeeks' held columns, week by week,
 * oldest first: called with the same arguments, it reads the same loops, so
 * each week's verdicts line up with its rows and sum to its counts.
 */
export function heldVerdictsByWeek(
  reqIds: ReadonlySet<string>,
  candidates: Candidate[],
  events: Event[],
  requisitions: Requisition[],
  asOf: Date,
  weeks: number = PIPELINE_REVIEW_WEEKS,
  interviewStages?: InterviewStagesRecorded,
  countScorecardOnlyInterviews: boolean = true,
  timezone?: string,
  bookedKits?: ReadonlySet<string>,
  interviewSteps?: InterviewStepMap,
): PipelineReviewHeldVerdicts[] {
  const { rows, filter, options } = weeklyInputs(reqIds, candidates, events, requisitions, asOf, weeks, interviewStages, countScorecardOnlyInterviews, timezone, bookedKits, interviewSteps);
  return calculateWeeklyHeldVerdicts(rows.candidates, rows.events, rows.requisitions, filter, options).map(week => ({
    weekStart: week.weekStart,
    screens: week.screens,
    hmScreens: week.submissions,
    panels: week.onsites,
  }));
}

/** The people behind one cell: the same predicate the count used. */
export function pipelineReviewCellRows(
  reqIds: ReadonlySet<string>,
  candidates: Candidate[],
  events: Event[],
  requisitions: Requisition[],
  users: User[],
  asOf: Date,
  weekStart: Date,
  column: PipelineReviewColumn,
  weeks: number = PIPELINE_REVIEW_WEEKS,
  /** Which stages the loaded data, before the source filter, records interviews at. */
  interviewStages?: InterviewStagesRecorded,
  /** The org's scorecard-only switch (config.countScorecardOnlyInterviews ?? true). */
  countScorecardOnlyInterviews: boolean = true,
  /** The org's IANA timezone (config.timezone): a recorded sitting is placed on the day its card names in that zone. */
  timezone?: string,
  /** The interview kits ever booked (bookedKitsOf over the loaded data before the source filter). */
  bookedKits?: ReadonlySet<string>,
  /** The admin's step mapping (config.interviewSteps). */
  interviewSteps?: InterviewStepMap,
): WeekEvidenceRow[] {
  const rows = scopedRows(reqIds, candidates, events, requisitions);
  const evidence = collectWeekEvidence(rows.candidates, rows.events, rows.requisitions, users, windowFilter(asOf, weeks), weekStart, heldOptions(events, asOf, interviewStages, countScorecardOnlyInterviews, timezone, bookedKits, interviewSteps));
  const spec = PIPELINE_REVIEW_COLUMNS.find(item => item.key === column);
  return spec ? evidence[spec.evidence] : [];
}

/** A sum over weeks; unknown when any week is unknown. */
function sumOf(weeks: PipelineReviewWeek[], key: PipelineReviewColumn): number | null {
  let sum = 0;
  for (const week of weeks) {
    const value = week[key];
    if (value === null) return null;
    sum += value;
  }
  return sum;
}

/** Per-week average over the full weeks only (the running week would pull it down). */
export function pipelineReviewAverages(weeks: PipelineReviewWeek[]): Record<PipelineReviewColumn, number | null> | null {
  const full = weeks.filter(week => !week.partial);
  if (!full.length) return null;
  const average = (key: PipelineReviewColumn) => { const sum = sumOf(full, key); return sum === null ? null : sum / full.length; };
  return Object.fromEntries(PIPELINE_REVIEW_COLUMNS.map(column => [column.key, average(column.key)])) as Record<PipelineReviewColumn, number | null>;
}

/** Totals over every week shown, the running one included. */
export function pipelineReviewTotals(weeks: PipelineReviewWeek[]): Record<PipelineReviewColumn, number | null> {
  return Object.fromEntries(PIPELINE_REVIEW_COLUMNS.map(column => [column.key, sumOf(weeks, column.key)])) as Record<PipelineReviewColumn, number | null>;
}
