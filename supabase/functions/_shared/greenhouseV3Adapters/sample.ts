// Operator-only diagnostic for the Harvest v3 shadow run: body.shadow =
// { sample: { resource, ids } } returns what v3 says about a handful of rows
// the parity report flagged, so a mismatch whose cause lives in the raw v3
// payload can be settled without anyone calling Greenhouse by hand.
//
// READ-ONLY and REDACTED. Nothing is written anywhere (no shadow table, no
// sync state). Each resource returns an allowlist of fields that carry no
// personal data: Greenhouse ids, statuses, timestamps, stage and field
// LABELS (taxonomy, not people), and every raw key name so the payload shape
// is visible. Free text, names, emails and notes never come back. Offer
// custom fields return their label, type, the v1 key the adapter derives,
// and a value only when the type is numeric / currency / date / yes-no /
// select (option labels); any other value is reduced to its type and length.
// Object values (currency) keep only amount / unit / frequency keys: their
// free-text `rationale` is reduced to its length.
//
// Resources and the ids they take (at most SAMPLE_MAX_IDS):
//   applications  application ids → /v3/applications (stage fields) +
//                 /v3/application_stages rows + their stage definitions
//   offers        application ids → /v3/offers (every version)
//   scorecards    scorecard ids   → /v3/scorecards (drafts included)
//   interviews    interview ids   → /v3/interviews + /v3/interviewers rows
//   jobs          job ids         → /v3/job_owners + /v3/job_hiring_managers
// Every result lists `not_returned`: requested ids v3 did not return.
//
// Deno runtime, no Deno-only imports: Jest runs this file.

import type { V3Session } from '../greenhouseV3.ts';
import { v1CustomFieldKey } from './common.ts';
import { fetchV3ByIds } from './v3Fetch.ts';

export const SAMPLE_RESOURCES = ['applications', 'offers', 'scorecards', 'interviews', 'jobs'] as const;
export type SampleResource = (typeof SAMPLE_RESOURCES)[number];
export const SAMPLE_MAX_IDS = 50;

export interface ShadowSample {
  resource: SampleResource;
  ids: number[];
}

/** Validates `shadow.sample`: { resource, ids: [positive integers, ≤ 50] }. */
export function parseShadowSample(raw: unknown): { ok: true; sample: ShadowSample } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'shadow.sample must be an object: { resource, ids }' };
  const input = raw as { resource?: unknown; ids?: unknown };
  const resource = String(input.resource ?? '');
  if (!(SAMPLE_RESOURCES as readonly string[]).includes(resource)) {
    return { ok: false, error: `shadow.sample.resource must be one of: ${SAMPLE_RESOURCES.join(', ')}` };
  }
  if (!Array.isArray(input.ids) || input.ids.length === 0) return { ok: false, error: 'shadow.sample.ids must list at least one id' };
  const ids = [...new Set(input.ids.map((v) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : v)))];
  if (!ids.every((v) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0)) {
    return { ok: false, error: 'shadow.sample.ids must be positive integer Greenhouse ids' };
  }
  if (ids.length > SAMPLE_MAX_IDS) return { ok: false, error: `shadow.sample.ids: at most ${SAMPLE_MAX_IDS} ids` };
  return { ok: true, sample: { resource: resource as SampleResource, ids: ids as number[] } };
}

type Row = Record<string, unknown>;

/** The allowlisted fields of a row, plus every key it carried (names only). */
export function pickFields(row: Row, fields: readonly string[]): Row {
  const out: Row = {};
  for (const f of fields) if (f in row) out[f] = row[f];
  out._keys = Object.keys(row).sort();
  return out;
}

/** A value reduced to its shape: type, and length for strings and arrays. */
export function shapeOf(value: unknown): Row {
  if (value === null || value === undefined) return { type: 'null' };
  if (Array.isArray(value)) return { type: 'array', length: value.length };
  if (typeof value === 'string') return { type: 'string', length: value.length };
  if (typeof value === 'object') return { type: 'object', keys: Object.keys(value as Row).sort() };
  return { type: typeof value };
}

const SAFE_CUSTOM_FIELD_TYPES = new Set(['number', 'currency', 'date', 'yes_no', 'single_select', 'multi_select', 'number_range', 'currency_range']);
/**
 * The only keys an object value (currency, ranges) may return. Greenhouse
 * currency values also carry free text (`rationale`, which names people):
 * every other key is reduced to its shape.
 */
const SAFE_VALUE_KEYS = new Set(['value', 'amount', 'unit', 'frequency', 'min_value', 'max_value']);

function safeValue(value: unknown): unknown {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) return value ?? null;
  const out: Row = {};
  for (const [k, v] of Object.entries(value as Row)) {
    out[k] = SAFE_VALUE_KEYS.has(k) && (v == null || typeof v !== 'object') ? v : { redacted: shapeOf(v) };
  }
  return out;
}

/**
 * Offer / job custom fields, redacted: per v3 name_key, the field's label and
 * type, the v1 key the adapter derives from the label, and the value only for
 * non-personal types; anything else (text, url, user, unknown) is its shape.
 */
export function redactCustomFields(cf: unknown): Row | null {
  if (cf == null || typeof cf !== 'object' || Array.isArray(cf)) return cf == null ? null : { _shape: shapeOf(cf) };
  const out: Row = {};
  for (const [nameKey, raw] of Object.entries(cf as Row)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      out[nameKey] = { keyed: false, value_shape: shapeOf(raw) };
      continue;
    }
    const entry = raw as { name?: unknown; type?: unknown; value?: unknown };
    const label = typeof entry.name === 'string' ? entry.name : null;
    const type = typeof entry.type === 'string' ? entry.type : null;
    const safe = type != null && SAFE_CUSTOM_FIELD_TYPES.has(type.toLowerCase());
    out[nameKey] = {
      keyed: true,
      name: label,
      type,
      v1_key: label ? v1CustomFieldKey(label) : null,
      value_shape: shapeOf(entry.value),
      ...(safe ? { value: safeValue(entry.value) } : {}),
      entry_keys: Object.keys(entry).sort(),
    };
  }
  return out;
}

function notReturned(ids: readonly number[], rows: readonly Row[], key: string): number[] {
  const seen = new Set(rows.map((r) => r[key]).filter((v): v is number => typeof v === 'number'));
  return ids.filter((id) => !seen.has(id));
}

const APPLICATION_FIELDS = [
  'id', 'candidate_id', 'job_id', 'prospective_job_ids', 'status', 'stage_id', 'job_interview_stage_id', 'stage_name',
  'prospect', 'created_at', 'updated_at', 'last_activity_at', 'rejected_at', 'rejection_reason_id', 'source_id', 'referrer_id',
] as const;
const APPLICATION_STAGE_FIELDS = ['id', 'application_id', 'job_interview_stage_id', 'entered_at', 'exited_at', 'current', 'created_at', 'updated_at'] as const;
const STAGE_DEFINITION_FIELDS = ['id', 'job_id', 'name', 'sort_order', 'active', 'created_at', 'updated_at'] as const;
const OFFER_FIELDS = ['id', 'application_id', 'opening_id', 'version', 'status', 'sent_on', 'starts_on', 'resolved_at', 'created_at', 'updated_at'] as const;
const SCORECARD_FIELDS = [
  'id', 'application_id', 'status', 'interview_kit_id', 'interviewer_id', 'submitter_id', 'candidate_rating',
  'created_at', 'updated_at', 'submitted_at', 'interviewed_at',
] as const;
const INTERVIEW_FIELDS = [
  'id', 'application_id', 'job_id', 'job_interview_id', 'status', 'starts_at', 'ends_at', 'all_day_start_on', 'all_day_end_on',
  'created_at', 'updated_at', 'scheduled_at', 'organizer_id', 'availability_received_at',
] as const;
const INTERVIEWER_FIELDS = ['id', 'interview_id', 'user_id', 'scorecard_id', 'response_status', 'created_at', 'updated_at'] as const;
const JOB_OWNER_FIELDS = ['id', 'job_id', 'user_id', 'type', 'responsible', 'created_at', 'updated_at'] as const;
const JOB_HIRING_MANAGER_FIELDS = ['id', 'job_id', 'user_id', 'created_at', 'updated_at'] as const;

/** Runs one sample. GET-only (fetchV3ByIds → paginateV3). */
export async function runShadowSample(session: V3Session, sample: ShadowSample): Promise<Row> {
  const { resource, ids } = sample;
  if (resource === 'applications') {
    const apps = await fetchV3ByIds<Row>(session, '/v3/applications', 'ids', ids);
    const history = await fetchV3ByIds<Row>(session, '/v3/application_stages', 'application_ids', ids);
    const stageIds = new Set<number>();
    for (const r of [...apps, ...history]) if (typeof r.job_interview_stage_id === 'number') stageIds.add(r.job_interview_stage_id);
    const stages = await fetchV3ByIds<Row>(session, '/v3/job_interview_stages', 'ids', stageIds);
    return {
      resource,
      applications: apps.map((r) => pickFields(r, APPLICATION_FIELDS)),
      application_stages: history
        .map((r) => pickFields(r, APPLICATION_STAGE_FIELDS))
        .sort((a, b) => Number(a.application_id) - Number(b.application_id) || Number(a.id) - Number(b.id)),
      stage_definitions: stages.map((r) => pickFields(r, STAGE_DEFINITION_FIELDS)),
      not_returned: notReturned(ids, apps, 'id'),
    };
  }
  if (resource === 'offers') {
    const offers = await fetchV3ByIds<Row>(session, '/v3/offers', 'application_ids', ids);
    return {
      resource,
      offers: offers
        .map((r): Row => ({ ...pickFields(r, OFFER_FIELDS), custom_fields: redactCustomFields(r.custom_fields) }))
        .sort((a, b) => Number(a.application_id) - Number(b.application_id) || Number(a.id) - Number(b.id)),
      not_returned: notReturned(ids, offers, 'application_id'),
    };
  }
  if (resource === 'scorecards') {
    const cards = await fetchV3ByIds<Row>(session, '/v3/scorecards', 'ids', ids);
    return { resource, scorecards: cards.map((r) => pickFields(r, SCORECARD_FIELDS)), not_returned: notReturned(ids, cards, 'id') };
  }
  if (resource === 'interviews') {
    const interviews = await fetchV3ByIds<Row>(session, '/v3/interviews', 'ids', ids);
    const panel = await fetchV3ByIds<Row>(session, '/v3/interviewers', 'interview_ids', ids);
    return {
      resource,
      interviews: interviews.map((r): Row => ({
        ...pickFields(r, INTERVIEW_FIELDS),
        has_external_event_id: r.external_event_id != null && r.external_event_id !== '',
      })),
      interviewers: panel.map((r) => pickFields(r, INTERVIEWER_FIELDS)),
      not_returned: notReturned(ids, interviews, 'id'),
    };
  }
  const owners = await fetchV3ByIds<Row>(session, '/v3/job_owners', 'job_ids', ids);
  const managers = await fetchV3ByIds<Row>(session, '/v3/job_hiring_managers', 'job_ids', ids);
  const byJobThenId = (a: Row, b: Row) => Number(a.job_id) - Number(b.job_id) || Number(a.id) - Number(b.id);
  return {
    resource,
    job_owners: owners.map((r) => pickFields(r, JOB_OWNER_FIELDS)).sort(byJobThenId),
    job_hiring_managers: managers.map((r) => pickFields(r, JOB_HIRING_MANAGER_FIELDS)).sort(byJobThenId),
    not_returned: notReturned(ids, [...owners, ...managers], 'job_id'),
  };
}
