/**
 * The connector's Hiring Blueprint (get_blueprint, and `ask` for a hiring-plan
 * question): an organization's prepared rows in, the page's own plan out.
 *
 * rows -> buildPlanBenchmarks -> buildBlueprint -> summarizeBlueprint, the
 * same chain the Hiring Blueprint page runs, over the same rows the app
 * holds, so a number here is the page's number for the same role, hires and
 * date. The answer is the shared BlueprintSummary (src/shared/blueprintSummary.ts):
 * no candidate, requisition or person identifier, by shape.
 *
 * Not carried: Juicebox outreach and interview hours (the page adds both);
 * what-if edits. Pure: no network, no clock of its own (`now` is the data date).
 */

import { buildPlanBenchmarks, NoMeasuredHiresError } from '../productivity-dashboard/services/forecastingService';
import { buildBlueprint, type BlueprintConfidence } from '../productivity-dashboard/services/blueprint/blueprintPlan';
import { parseDay, summarizeBlueprint } from '../productivity-dashboard/services/blueprint/blueprintSummary';
import { blueprintAnswerMarkdown, blueprintLinkParams } from '../productivity-dashboard/services/blueprint/blueprintAsk';
import { isBlueprintQuestion, parseBlueprintQuestion, QUESTION_MAX_HIRES } from '../productivity-dashboard/services/blueprint/blueprintQuestion';
import type { BlueprintSummary } from './blueprintSummary';
import type { QueryRows } from './mcpQueries';
import { closestMatches } from './mcpScope';
import { officeOf } from '../productivity-dashboard/services/enrichment/selectors';

export interface BlueprintQueryInput {
  function: string;
  level?: string | null;
  job_family?: string | null;
  location_type?: string | null;
  /** The job's office ("Lakeside, OR", "USA - Remote"), any case. */
  office?: string | null;
  hires?: number | null;
  /** YYYY-MM-DD. */
  start_by?: string | null;
  confidence?: number | null;
}

export type BlueprintQueryResult =
  | {
      ok: true;
      summary: BlueprintSummary;
      /** The Hiring Blueprint page's address for this plan: path and the params it reads. */
      link: { path: string; params: Record<string, string> };
    }
  | BlueprintRefusal;

/** Why a plan was refused, as the connector's error codes (server/mcpErrors.mjs), with the input at fault. */
export interface BlueprintRefusal { ok: false; error: string; code: 'unknown_function' | 'invalid_plan'; param?: keyof BlueprintQueryInput; did_you_mean?: string[] }

const BLUEPRINT_PATH = '/plan/hiring-blueprint';
const CONFIDENCES: BlueprintConfidence[] = [50, 75, 90];

const clean = (v: string | null | undefined) => (typeof v === 'string' ? v.trim() : '');
const uniq = (values: Array<string | null | undefined>) => [...new Set(values.filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b));

/** One value of `field` (case-insensitive) among the values the rows hold; an error that says what is there otherwise. */
function resolveValue(param: keyof BlueprintQueryInput, label: string, wanted: string, present: string[]): { ok: true; value: string } | BlueprintRefusal {
  const hit = present.find(v => v.toLowerCase() === wanted.toLowerCase());
  if (hit) return { ok: true, value: hit };
  const near = closestMatches(wanted, present);
  return {
    ok: false,
    error: `No ${label} named "${wanted}" in this organization's requisitions.${near.length ? ` Did you mean: ${near.join(', ')}?` : ` Available: ${present.slice(0, 12).join(', ')}${present.length > 12 ? ', ...' : ''}.`}`,
    code: param === 'function' ? 'unknown_function' : 'invalid_plan',
    param,
    ...(near.length ? { did_you_mean: near } : {}),
  };
}

/** The values a role can be chosen from, as the page offers them: from the requisitions. */
export function blueprintOptions(rows: QueryRows) {
  const reqs = rows.requisitions;
  return {
    functions: uniq(reqs.map(r => r.function)),
    levelsOf: (fn: string) => uniq(reqs.filter(r => r.function === fn).map(r => r.level)),
    families: uniq(reqs.map(r => r.job_family)),
    locations: uniq(reqs.map(r => r.location_type)),
    offices: uniq(reqs.map(r => officeOf(r as never))),
  };
}

/**
 * The benchmarks pass walks every candidate and event, so it is kept for as
 * long as the snapshot's rows are (the server holds a snapshot warm between
 * calls). Keyed on the rows themselves: a rebuilt snapshot is new arrays.
 */
const benchmarksByRows = new WeakMap<object, ReturnType<typeof buildPlanBenchmarks>>();
function benchmarksFor(rows: QueryRows) {
  let found = benchmarksByRows.get(rows.candidates);
  if (!found) {
    // hmFriction is not read by the benchmarks pass, and no hiring manager is named.
    found = buildPlanBenchmarks(rows.requisitions, rows.candidates, rows.events, rows.users, [], rows.config);
    benchmarksByRows.set(rows.candidates, found);
  }
  return found;
}

const utcDayOf = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

/** A plan for a role, hires and start date, from prepared rows. `now` is the data date (the snapshot's as-of). */
export function blueprintFromRows(rows: QueryRows, input: BlueprintQueryInput, options: { now: Date }): BlueprintQueryResult {
  const present = blueprintOptions(rows);
  if (present.functions.length === 0) return { ok: false, error: 'This organization has no requisitions with a function recorded, so there is no role to plan.', code: 'invalid_plan' };

  const wantedFunction = clean(input.function);
  if (!wantedFunction) return { ok: false, error: `Name the function. Available: ${present.functions.slice(0, 12).join(', ')}.`, code: 'unknown_function', param: 'function' };
  const fn = resolveValue('function', 'function', wantedFunction, present.functions);
  if (!fn.ok) return fn;

  const resolveOptional = (param: keyof BlueprintQueryInput, label: string, raw: string | null | undefined, values: string[]) => {
    const wanted = clean(raw);
    return wanted ? resolveValue(param, label, wanted, values) : ({ ok: true, value: '' } as const);
  };
  const level = resolveOptional('level', `level in ${fn.value}`, input.level, present.levelsOf(fn.value));
  if (!level.ok) return level;
  const family = resolveOptional('job_family', 'job family', input.job_family, present.families);
  if (!family.ok) return family;
  const location = resolveOptional('location_type', 'location type', input.location_type, present.locations);
  if (!location.ok) return location;
  const office = resolveOptional('office', 'office', input.office, present.offices);
  if (!office.ok) return office;

  const hires = input.hires === undefined || input.hires === null ? 1 : input.hires;
  if (!Number.isInteger(hires) || hires < 1 || hires > QUESTION_MAX_HIRES) return { ok: false, error: `hires must be a whole number from 1 to ${QUESTION_MAX_HIRES}.`, code: 'invalid_plan', param: 'hires' };
  const confidence = (input.confidence === undefined || input.confidence === null ? 75 : input.confidence) as BlueprintConfidence;
  if (!CONFIDENCES.includes(confidence)) return { ok: false, error: 'confidence must be 50, 75 or 90.', code: 'invalid_plan', param: 'confidence' };
  const startBy = clean(input.start_by);
  const target = startBy ? parseDay(/^\d{4}-\d{2}-\d{2}$/.test(startBy) ? startBy : null) : null;
  if (startBy && (!target || target.toISOString().slice(0, 10) !== startBy)) return { ok: false, error: 'start_by must be a real date as YYYY-MM-DD.', code: 'invalid_plan', param: 'start_by' };

  const profile = { function: fn.value, level: level.value, jobFamily: family.value, locationType: location.value, office: office.value || undefined };
  const kickoff = utcDayOf(options.now);
  const benchmarks = benchmarksFor(rows);
  let plan;
  try {
    plan = buildBlueprint({ profile, hires, kickoff, target, confidence, benchmarks, hmFriction: [], config: rows.config, outreach: null });
  } catch (error) {
    if (error instanceof NoMeasuredHiresError) return { ok: false, error: error.message, code: 'invalid_plan' };
    throw error;
  }
  const summary = summarizeBlueprint(plan, { profile, hires, confidence, kickoff });
  const params = blueprintLinkParams({ function: profile.function, level: profile.level || null }, hires, summary.target, confidence);
  return { ok: true, summary, link: { path: BLUEPRINT_PATH, params } };
}

export interface BlueprintAskResult {
  /** The question was a hiring-plan question. */
  matched: boolean;
  answer_markdown?: string;
  /** The plan, when the question named a role the rows hold. */
  result?: Extract<BlueprintQueryResult, { ok: true }>;
  /** What was read from the question, so the caller can say it. */
  parsed?: { function: string | null; level: string | null; hires: number; start_by: string | null; confidence: number };
  error?: string;
}

/**
 * A hiring-plan question answered from rows: the question is read with the
 * same parser as Ask PlatoVue in the app (services/blueprint/blueprintQuestion),
 * and the plan is blueprintFromRows' so the numbers are the page's.
 */
export function blueprintFromQuestion(rows: QueryRows, question: string, options: { now: Date }): BlueprintAskResult {
  if (!isBlueprintQuestion(question)) return { matched: false };
  const present = blueprintOptions(rows);
  const kickoff = utcDayOf(options.now);
  const parsed = parseBlueprintQuestion(question, { functions: present.functions, levelsOf: present.levelsOf, kickoff });
  const startBy = parsed.target ? parsed.target.toISOString().slice(0, 10) : null;
  const read = { function: parsed.function, level: parsed.level, hires: parsed.hires, start_by: startBy, confidence: parsed.confidence };
  const lead = parsed.unreadTime ? `I do not read "${parsed.unreadTime}" as a date. A quarter depends on your fiscal year, so give a day instead, like "by March 31".` : '';
  if (!parsed.function) {
    const shown = present.functions.slice(0, 8).join(', ');
    return {
      matched: true,
      parsed: read,
      answer_markdown: `## Hiring plan\n\n${lead ? `${lead}\n\n` : ''}Which role? Name a function, for example: ${shown}${present.functions.length > 8 ? ', ...' : ''}. Then ask again, or call get_blueprint with function, level, hires and start_by.\n`,
    };
  }
  const result = blueprintFromRows(rows, { function: parsed.function, level: parsed.level, hires: parsed.hires, start_by: startBy, confidence: parsed.confidence }, options);
  if (!result.ok) return { matched: true, parsed: read, error: result.error, answer_markdown: `## Hiring plan\n\n${result.error}\n` };
  const notes: string[] = [];
  if (parsed.hiresCapped) notes.push('The plan covers up to 50 hires, so I used 50.');
  notes.push('Interview hours and Juicebox outreach are on the Hiring Blueprint page.');
  return { matched: true, parsed: read, result, answer_markdown: blueprintAnswerMarkdown(result.summary, { notes, lead }) };
}
