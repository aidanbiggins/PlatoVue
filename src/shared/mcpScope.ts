/**
 * The MCP connector's shared filters, resolved into one scope every tool
 * computes from (docs/mcp-filters-plan-2026-10-09.md §3–§5).
 *
 * Rules, in one place:
 * - People resolve by id, exact email or exact name (trailing "(on leave)",
 *   "(C)", "(contractor)" labels ignored, as the org-chart matcher does), and
 *   email aliases collapse to one person. hiring_managers become that
 *   person's hiring-manager records, recruiters their recruiter records;
 *   the two are never crossed.
 * - include_reports walks the published org chart from the named managers'
 *   nodes down and keeps every matched hiring-manager record in the downline.
 *   A named manager who is not in the chart is an error.
 * - departments match a requisition's function (Greenhouse department) or its
 *   cost center exactly, case-insensitively; the echo names which field.
 * - req_ids match req_id, a bare job number, req_number, raw_data.requisition_id
 *   or raw_data.gh_job_id.
 * - Dates are whole days in the organization's timezone.
 * - Anything that resolves to nothing is an error. Suggestions are offered
 *   only when the organization shows people names to AI connections.
 *
 * Pure: no React, no network; the caller supplies rows, chart and settings.
 */

import type { Requisition, User } from '../productivity-dashboard/types/entities';
import { UserRole } from '../productivity-dashboard/types/entities';
import type { DateRange, MetricFilters } from '../productivity-dashboard/types/metrics';
import type { OrgStructureNode, OrgStructurePayload } from '../productivity-dashboard/types/orgStructure';
import type { AnonymizationMaps } from '../productivity-dashboard/types/askTypes';
import { orgMatchIds, orgScopeNodeIds } from '../productivity-dashboard/services/orgStructureParser';
import { isPlaceholderRecruiterId } from '../productivity-dashboard/services/enrichment/selectors';
import { samePersonIdsOf } from '../productivity-dashboard/services/outreachService';

// ─────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────

export interface ScopeInput {
  hiring_managers?: string[];
  include_reports?: boolean;
  recruiters?: string[];
  departments?: string[];
  req_ids?: string[];
  /** ISO calendar date, YYYY-MM-DD, read in the organization's timezone. */
  start_date?: string;
  end_date?: string;
  /** Kept for the pack tools: the window when no dates are given. */
  period?: 'last_90d' | 'last_365d';
}

export interface PersonEcho {
  input: string;
  matched: Array<{ id: string; anonymized_label: string; name?: string }>;
}

export interface DepartmentEcho {
  input: string;
  field: 'function' | 'cost_center';
  /** The requisition value as stored (filters match it exactly). */
  value: string;
}

export interface ReqEcho {
  input: string;
  req_id: string;
  req_number?: string | null;
}

export interface FilterEcho {
  hiring_managers: PersonEcho[];
  include_reports: { requested: boolean; managers_after_expansion: number };
  recruiters: PersonEcho[];
  departments: DepartmentEcho[];
  req_ids: ReqEcho[];
  date_range: { start: string; end: string };
  timezone: string;
}

export interface ResolvedScope {
  filters: MetricFilters;
  /** When req_ids was given: applied before anything else, like pipelineReviewService.scopedRows. */
  reqIds: Set<string> | null;
  /** After include_reports expansion. */
  hiringManagerIds: string[];
  recruiterIds: string[];
  echo: FilterEcho;
  showPeopleNames: boolean;
  timezone: string;
}

export interface ScopeContext {
  users: User[];
  requisitions: Requisition[];
  orgStructure: OrgStructurePayload | null;
  showPeopleNames: boolean;
  /** IANA name; 'UTC' when the organization has not set one. */
  timezone: string;
  now: Date;
  /** The pack's anonymized label for a user id ("Manager 3", "Recruiter 12"). */
  anonLabels: (userId: string) => string | undefined;
}

/** Why a scope was refused, as the connector's error codes (server/mcpErrors.mjs), with the input at fault. */
export type ScopeErrorCode =
  | 'unknown_person' | 'ambiguous_person' | 'hiring_manager_required' | 'unknown_department' | 'mixed_department_kinds'
  | 'unknown_requisition' | 'invalid_date' | 'invalid_date_range' | 'no_org_chart' | 'not_in_org_chart';
export interface ScopeRefusal { ok: false; error: string; code: ScopeErrorCode; param: keyof ScopeInput }
export type ScopeResult = { ok: true; scope: ResolvedScope } | ScopeRefusal;

// ─────────────────────────────────────────────────────────────
// Normalization and matching helpers
// ─────────────────────────────────────────────────────────────

/** Same rule as orgIdentityMatching: NFC, collapsed spaces, lower case. */
export function normalizedText(value: string | null | undefined): string {
  return (value || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
}

/** A person's name without trailing employment labels: "Ana Ruiz (on leave)" is Ana Ruiz. */
export function normalizedPersonName(value: string | null | undefined): string {
  return normalizedText(value).replace(/(?:\s*(?:\(\s*(?:on\s+leave|c|contractor)\s*\)|\[\s*(?:on\s+leave|c|contractor)\s*\]))+$/, '').trim();
}

function tokens(value: string): Set<string> {
  return new Set(normalizedText(value).split(/[^a-z0-9]+/).filter(Boolean));
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    previous = current;
  }
  return previous[b.length];
}

/**
 * The candidates that read most like the query: shared words first, then
 * edit distance. Nothing is returned when nothing is close, so an error never
 * lists unrelated people.
 */
export function closestMatches(query: string, candidates: string[], n = 3): string[] {
  const q = normalizedText(query);
  const qTokens = tokens(query);
  const scored = candidates.map(candidate => {
    const c = normalizedText(candidate);
    const cTokens = tokens(candidate);
    let overlap = 0;
    for (const token of qTokens) if (cTokens.has(token)) overlap++;
    return { candidate, overlap, distance: editDistance(q, c) };
  });
  const limit = Math.max(2, Math.floor(q.length / 3));
  return scored
    .filter(s => s.overlap > 0 || s.distance <= limit)
    .sort((a, b) => b.overlap - a.overlap || a.distance - b.distance || a.candidate.localeCompare(b.candidate))
    .slice(0, n)
    .map(s => s.candidate);
}

/** The pack's anonymization maps as the label lookup the resolver echoes. */
export function anonLabelsFrom(maps: AnonymizationMaps): (userId: string) => string | undefined {
  return (userId) => maps.hms.get(userId) ?? maps.recruiters.get(userId);
}

// ─────────────────────────────────────────────────────────────
// Dates in the organization's timezone
// ─────────────────────────────────────────────────────────────

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function partsIn(date: Date, timeZone: string): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const out: Record<string, number> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') out[part.type] = Number(part.value);
  }
  return { year: out.year, month: out.month, day: out.day, hour: out.hour % 24, minute: out.minute, second: out.second };
}

/** Offset of the zone at `date`, in milliseconds east of UTC. */
function offsetAt(date: Date, timeZone: string): number {
  const p = partsIn(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

/**
 * The first and last instant of a calendar day in a timezone. Found by
 * guessing the UTC midnight, correcting by the zone's offset there, and
 * correcting once more so a DST change on that day lands on the right side.
 */
export function zonedDayBounds(dateStr: string, timeZone: string): { start: Date; end: Date } {
  const match = ISO_DATE.exec(dateStr.trim());
  if (!match) throw new Error(`Not a calendar date (YYYY-MM-DD): "${dateStr}"`);
  const [, y, m, d] = match.map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d, 12));
  const check = partsIn(probe, timeZone);
  if (check.year !== y || check.month !== m || check.day !== d) throw new Error(`Not a calendar date: "${dateStr}"`);
  const start = zonedMidnight(y, m, d, timeZone);
  const nextDay = new Date(Date.UTC(y, m - 1, d + 1, 12));
  const next = partsIn(nextDay, timeZone);
  const end = new Date(zonedMidnight(next.year, next.month, next.day, timeZone).getTime() - 1);
  return { start, end };
}

function zonedMidnight(y: number, m: number, d: number, timeZone: string): Date {
  let guess = Date.UTC(y, m - 1, d, 0, 0, 0);
  for (let i = 0; i < 3; i++) {
    const offset = offsetAt(new Date(guess), timeZone);
    const candidate = Date.UTC(y, m - 1, d, 0, 0, 0) - offset;
    if (candidate === guess) break;
    guess = candidate;
  }
  return new Date(guess);
}

/** YYYY-MM-DD of an instant in a timezone. */
export function zonedDateString(date: Date, timeZone: string): string {
  const p = partsIn(date, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

function shiftCalendarDays(dateStr: string, days: number): string {
  const [, y, m, d] = ISO_DATE.exec(dateStr)!.map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + days, 12));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
}

/**
 * The dashboard's default window in the organization's day: N days back at
 * the same wall-clock time, to the end of today.
 */
export function defaultDateRange(now: Date, timeZone: string, days: number): DateRange {
  const today = zonedDateString(now, timeZone);
  const todayStart = zonedDayBounds(today, timeZone).start.getTime();
  const sinceMidnight = Math.max(0, now.getTime() - todayStart);
  const startDay = zonedDayBounds(shiftCalendarDays(today, -days), timeZone).start.getTime();
  return { startDate: new Date(startDay + sinceMidnight), endDate: zonedDayBounds(today, timeZone).end };
}

// ─────────────────────────────────────────────────────────────
// People
// ─────────────────────────────────────────────────────────────

type PersonKind = 'hiring_manager' | 'recruiter';

interface PersonIndex {
  byId: Map<string, User>;
  byEmail: Map<string, User[]>;
  byName: Map<string, User[]>;
  aliases: ReturnType<typeof samePersonIdsOf>;
  users: User[];
}

function indexPeople(users: User[]): PersonIndex {
  const real = users.filter(u => !isPlaceholderRecruiterId(u.user_id) && u.recruiter_status !== 'placeholder');
  const byId = new Map<string, User>();
  const byEmail = new Map<string, User[]>();
  const byName = new Map<string, User[]>();
  for (const user of real) {
    byId.set(user.user_id, user);
    const email = normalizedText(user.email);
    if (email) byEmail.set(email, [...(byEmail.get(email) || []), user]);
    const name = normalizedPersonName(user.name);
    if (name) byName.set(name, [...(byName.get(name) || []), user]);
  }
  return { byId, byEmail, byName, aliases: samePersonIdsOf(real), users: real };
}

function isHiringManagerRecord(user: User): boolean {
  return /^gh-hm-/.test(user.user_id) || user.role === UserRole.HiringManager;
}

function isRecruiterRecord(user: User): boolean {
  return /^gh-recruiter-/.test(user.user_id) || user.role === UserRole.Recruiter || user.role === UserRole.Sourcer;
}

/** Every record of the people a query names: the direct hits plus their email aliases. */
function recordsFor(query: string, index: PersonIndex): User[] {
  const trimmed = query.trim();
  const direct = index.byId.get(trimmed)
    ? [index.byId.get(trimmed)!]
    : index.byEmail.get(normalizedText(trimmed)) || index.byName.get(normalizedPersonName(trimmed)) || [];
  const ids = new Set<string>();
  for (const user of direct) {
    for (const id of index.aliases.idsOf(index.aliases.personOf(user.user_id))) ids.add(id);
    ids.add(user.user_id);
  }
  return [...ids].map(id => index.byId.get(id)).filter((u): u is User => !!u);
}

/** Distinct people among records: one per alias group. */
function personKeys(records: User[], index: PersonIndex): Set<string> {
  return new Set(records.map(u => index.aliases.personOf(u.user_id)));
}

function unresolvedPersonError(kind: PersonKind, query: string, index: PersonIndex, showPeopleNames: boolean): string {
  const noun = kind === 'hiring_manager' ? 'hiring manager' : 'recruiter';
  if (!showPeopleNames) {
    return `No ${noun} matched "${query}". Turn on people names under Settings → Organization to see suggestions.`;
  }
  const pool = index.users.filter(kind === 'hiring_manager' ? isHiringManagerRecord : isRecruiterRecord);
  const names = [...new Set(pool.map(u => u.name).filter(Boolean))];
  const closest = closestMatches(query, names);
  return closest.length
    ? `No ${noun} matched "${query}". Closest: ${closest.join(', ')}`
    : `No ${noun} matched "${query}".`;
}

function resolvePeople(kind: PersonKind, inputs: string[], index: PersonIndex, ctx: ScopeContext): { ok: true; ids: string[]; echo: PersonEcho[] } | ScopeRefusal {
  const keep = kind === 'hiring_manager' ? isHiringManagerRecord : isRecruiterRecord;
  const param = kind === 'hiring_manager' ? 'hiring_managers' : 'recruiters';
  const ids = new Set<string>();
  const echo: PersonEcho[] = [];
  for (const input of inputs) {
    if (!input || !input.trim()) continue;
    const records = recordsFor(input, index);
    if (records.length === 0) return { ok: false, error: unresolvedPersonError(kind, input, index, ctx.showPeopleNames), code: 'unknown_person', param };
    if (personKeys(records, index).size > 1 && !index.byId.has(input.trim())) {
      return { ok: false, error: `"${input}" matches more than one person. Use an email or id.`, code: 'ambiguous_person', param };
    }
    const kept = records.filter(keep);
    if (kept.length === 0) {
      const noun = kind === 'hiring_manager' ? 'a hiring manager' : 'a recruiter';
      return { ok: false, error: `"${input}" is not ${noun} in PlatoVue.`, code: 'unknown_person', param };
    }
    const matched = kept.map(u => ({
      id: u.user_id,
      anonymized_label: ctx.anonLabels(u.user_id) ?? (kind === 'hiring_manager' ? 'Manager (unlisted)' : 'Recruiter (unlisted)'),
      ...(ctx.showPeopleNames ? { name: u.name } : {}),
    }));
    for (const m of matched) ids.add(m.id);
    echo.push({ input, matched });
  }
  return { ok: true, ids: [...ids], echo };
}

// ─────────────────────────────────────────────────────────────
// The org chart downline
// ─────────────────────────────────────────────────────────────

function chartNodeFor(records: User[], payload: OrgStructurePayload): OrgStructureNode | null {
  const ids = new Set(records.map(u => u.user_id));
  // 1. The chart's own matches, reversed.
  for (const node of payload.nodes) {
    if (orgMatchIds(payload.matches[node.id]).some(id => ids.has(id))) return node;
  }
  // 2. Exact work email.
  const emails = new Set(records.map(u => normalizedText(u.email)).filter(Boolean));
  const byEmail = payload.nodes.filter(node => node.kind === 'person' && emails.has(normalizedText(node.email)));
  if (byEmail.length === 1) return byEmail[0];
  // 3. A unique chart name.
  const names = new Set(records.map(u => normalizedPersonName(u.name)).filter(Boolean));
  const byName = payload.nodes.filter(node => node.kind === 'person' && names.has(normalizedPersonName(node.name)));
  if (byName.length === 1) return byName[0];
  return null;
}

function expandReports(hmInputs: string[], index: PersonIndex, payload: OrgStructurePayload | null, showPeopleNames: boolean): { ok: true; ids: string[] } | ScopeRefusal {
  if (!payload || payload.nodes.length === 0) {
    return { ok: false, error: 'include_reports needs a published organization chart (Settings → Organization structure). None is published.', code: 'no_org_chart', param: 'include_reports' };
  }
  const ids = new Set<string>();
  for (const input of hmInputs) {
    const records = recordsFor(input, index);
    const node = chartNodeFor(records, payload);
    if (!node) {
      const label = showPeopleNames ? `"${input}"` : 'That manager';
      return { ok: false, error: `${label} is not in the organization chart, so include_reports cannot follow their reporting line.`, code: 'not_in_org_chart', param: 'include_reports' };
    }
    for (const nodeId of orgScopeNodeIds(payload.nodes, node.id, 'all')) {
      for (const userId of orgMatchIds(payload.matches[nodeId])) {
        const user = index.byId.get(userId);
        if (!user) continue;
        for (const aliasId of index.aliases.idsOf(index.aliases.personOf(user.user_id))) {
          const record = index.byId.get(aliasId);
          if (record && isHiringManagerRecord(record)) ids.add(record.user_id);
        }
        if (isHiringManagerRecord(user)) ids.add(user.user_id);
      }
    }
    for (const record of records) if (isHiringManagerRecord(record)) ids.add(record.user_id);
  }
  return { ok: true, ids: [...ids] };
}

// ─────────────────────────────────────────────────────────────
// Departments and requisitions
// ─────────────────────────────────────────────────────────────

function resolveDepartments(inputs: string[], requisitions: Requisition[]): { ok: true; functions: string[]; costCenters: string[]; echo: DepartmentEcho[] } | ScopeRefusal {
  const functions = new Map<string, string>();
  const costCenters = new Map<string, string>();
  for (const req of requisitions) {
    if (req.function) functions.set(normalizedText(String(req.function)), String(req.function));
    if (req.cost_center) costCenters.set(normalizedText(req.cost_center), req.cost_center);
  }
  const echo: DepartmentEcho[] = [];
  const fnValues: string[] = [];
  const ccValues: string[] = [];
  for (const input of inputs) {
    if (!input || !input.trim()) continue;
    const key = normalizedText(input);
    const fn = functions.get(key);
    const cc = costCenters.get(key);
    if (fn) { fnValues.push(fn); echo.push({ input, field: 'function', value: fn }); continue; }
    if (cc) { ccValues.push(cc); echo.push({ input, field: 'cost_center', value: cc }); continue; }
    const closest = closestMatches(input, [...new Set([...functions.values(), ...costCenters.values()])]);
    return { ok: false, error: `No department or cost center matched "${input}".${closest.length ? ` Closest: ${closest.join(', ')}` : ''}`, code: 'unknown_department', param: 'departments' };
  }
  if (fnValues.length && ccValues.length) {
    return { ok: false, error: 'departments mixed Greenhouse departments with cost centers. Give one kind at a time: the two filters would otherwise have to both hold on every requisition.', code: 'mixed_department_kinds', param: 'departments' };
  }
  return { ok: true, functions: [...new Set(fnValues)], costCenters: [...new Set(ccValues)], echo };
}

function resolveReqIds(inputs: string[], requisitions: Requisition[]): { ok: true; reqIds: Set<string>; echo: ReqEcho[] } | ScopeRefusal {
  const index = new Map<string, Requisition>();
  const put = (key: unknown, req: Requisition) => {
    if (key === null || key === undefined) return;
    const k = normalizedText(String(key));
    if (k && !index.has(k)) index.set(k, req);
  };
  for (const req of requisitions) {
    put(req.req_id, req);
    const jobNumber = /^gh-job-(\d+)$/.exec(req.req_id)?.[1];
    if (jobNumber) put(jobNumber, req);
    put(req.req_number, req);
    put(req.raw_data?.requisition_id, req);
    put(req.raw_data?.gh_job_id, req);
  }
  const reqIds = new Set<string>();
  const echo: ReqEcho[] = [];
  for (const input of inputs) {
    if (!input || !input.trim()) continue;
    const key = normalizedText(input);
    const req = index.get(key) ?? (/^\d+$/.test(key) ? index.get(`gh-job-${key}`) : undefined);
    if (!req) return { ok: false, error: `No requisition matched "${input}". Give a JR number, a Greenhouse job id or a PlatoVue req id.`, code: 'unknown_requisition', param: 'req_ids' };
    reqIds.add(req.req_id);
    echo.push({ input, req_id: req.req_id, req_number: req.req_number ?? null });
  }
  return { ok: true, reqIds, echo };
}

// ─────────────────────────────────────────────────────────────
// The resolver
// ─────────────────────────────────────────────────────────────

export function resolveScope(input: ScopeInput, ctx: ScopeContext): ScopeResult {
  const timezone = ctx.timezone && isValidTimeZone(ctx.timezone) ? ctx.timezone : 'UTC';

  // Dates first: cheap, and a bad date should not depend on anything else.
  let dateRange: DateRange;
  if (input.start_date || input.end_date) {
    if (!input.start_date || !input.end_date) return { ok: false, error: 'Give both start_date and end_date (YYYY-MM-DD).', code: 'invalid_date', param: input.start_date ? 'end_date' : 'start_date' };
    let start: { start: Date; end: Date };
    let end: { start: Date; end: Date };
    let param: 'start_date' | 'end_date' = 'start_date';
    try {
      start = zonedDayBounds(input.start_date, timezone);
      param = 'end_date';
      end = zonedDayBounds(input.end_date, timezone);
    } catch (error) {
      return { ok: false, error: (error as Error).message, code: 'invalid_date', param };
    }
    if (start.start.getTime() > end.end.getTime()) return { ok: false, error: 'start_date is after end_date.', code: 'invalid_date_range', param: 'start_date' };
    dateRange = { startDate: start.start, endDate: end.end };
  } else {
    dateRange = defaultDateRange(ctx.now, timezone, input.period === 'last_365d' ? 365 : 90);
  }

  const index = indexPeople(ctx.users);

  const hms = resolvePeople('hiring_manager', input.hiring_managers ?? [], index, ctx);
  if (!hms.ok) return hms;
  const recruiters = resolvePeople('recruiter', input.recruiters ?? [], index, ctx);
  if (!recruiters.ok) return recruiters;

  let hiringManagerIds = hms.ids;
  const includeReports = !!input.include_reports;
  if (includeReports) {
    if (hms.ids.length === 0) return { ok: false, error: 'include_reports needs at least one hiring manager.', code: 'hiring_manager_required', param: 'hiring_managers' };
    const expanded = expandReports((input.hiring_managers ?? []).filter(v => v && v.trim()), index, ctx.orgStructure, ctx.showPeopleNames);
    if (!expanded.ok) return expanded;
    hiringManagerIds = [...new Set([...hms.ids, ...expanded.ids])];
  }

  const departments = resolveDepartments(input.departments ?? [], ctx.requisitions);
  if (!departments.ok) return departments;

  const reqs = input.req_ids && input.req_ids.length ? resolveReqIds(input.req_ids, ctx.requisitions) : null;
  if (reqs && !reqs.ok) return reqs;

  const filters: MetricFilters = {
    dateRange,
    useWeighted: false,
    normalizeByLoad: false,
    ...(hiringManagerIds.length ? { hiringManagerIds } : {}),
    ...(recruiters.ids.length ? { recruiterIds: recruiters.ids } : {}),
    ...(departments.functions.length ? { functions: departments.functions } : {}),
    ...(departments.costCenters.length ? { costCenters: departments.costCenters } : {}),
  };

  return {
    ok: true,
    scope: {
      filters,
      reqIds: reqs && reqs.ok ? reqs.reqIds : null,
      hiringManagerIds,
      recruiterIds: recruiters.ids,
      echo: {
        hiring_managers: hms.echo,
        include_reports: { requested: includeReports, managers_after_expansion: hiringManagerIds.length },
        recruiters: recruiters.echo,
        departments: departments.echo,
        req_ids: reqs && reqs.ok ? reqs.echo : [],
        date_range: { start: zonedDateString(dateRange.startDate, timezone), end: zonedDateString(dateRange.endDate, timezone) },
        timezone,
      },
      showPeopleNames: ctx.showPeopleNames,
      timezone,
    },
  };
}

/** True when any dimension or requisition filter is set (dates alone do not need the snapshot path). */
export function scopeHasDimensionFilters(scope: ResolvedScope): boolean {
  return scope.hiringManagerIds.length > 0 || scope.recruiterIds.length > 0
    || !!scope.filters.functions?.length || !!scope.filters.costCenters?.length || !!scope.reqIds;
}

/**
 * The address bar's own names and encoding (utils/urlState.ts): one repeated
 * parameter per value, never comma-joined, since ATS labels can contain
 * commas. Dates are the calendar days in the organization's timezone.
 */
export function scopeDeepLinkParams(scope: ResolvedScope): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  for (const id of scope.hiringManagerIds) entries.push(['hms', id]);
  for (const id of scope.recruiterIds) entries.push(['recruiters', id]);
  for (const value of scope.filters.functions ?? []) entries.push(['functions', value]);
  for (const value of scope.filters.costCenters ?? []) entries.push(['costCenters', value]);
  entries.push(['start', scope.echo.date_range.start]);
  entries.push(['end', scope.echo.date_range.end]);
  return entries;
}
