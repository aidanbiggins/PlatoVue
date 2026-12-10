/**
 * reportShareService
 *
 * "Send a link": the TA leader's boss has no PlatoVue login, so the report
 * travels as a snapshot instead of a query. This service takes an
 * already-computed `WeeklyHiringUpdatePack`, scrubs it, serialises it, and
 * writes one `report_shares` row under RLS. The reader's side is the
 * `report-share` Edge Function (service role), which is the only path that
 * can read the row back.
 *
 * What leaves the tenant, exactly:
 *   - every number and sentence the panel already renders;
 *   - job titles, req numbers, hiring manager and recruiter names;
 *   - NOT new-hire names — a row never carries one (the signed-in screen
 *     resolves them at render, through the permission), and a link with no
 *     login is the wrong place for "who we just hired";
 *   - NOT candidate or ATS person ids — replaced with positional row keys
 *     and null, so the payload carries no handle back into the ATS;
 *   - person names are pseudonymised with the same function the UI uses when
 *     privacy mode is on, so the shared copy reads like the sender's screen.
 *
 * Dates: `WeeklyHiringUpdatePack` holds real `Date` objects and JSONB does
 * not, so the stored payload carries ISO strings (`SerializedDates<T>`) and
 * `reviveHiringUpdatePack` turns them back into Dates on the reading side.
 * Nothing is invented on the way through — a null stays null.
 */

import { supabase } from '../../lib/supabase';
import { generatePseudonym } from '../contexts/DataMaskingContext';
import type {
  RoleFilledRow,
  WeeklyHiringUpdatePack,
} from './weeklyHiringUpdateService';
import { stripLeaderViewIds, type LeaderViewPack } from './leaderViewService';
import { serializeOpenReqRows, type SharedOpenReqRow } from './sharedOpenReqs';
import { sanitizeBlueprintSummary, sanitizePipelineReviewSharePayload } from '../../shared/reportSharePolicy';
import { BLUEPRINT_KIND, type BlueprintSummary } from '../../shared/blueprintSummary';
import {
  buildLeaderViewSharePayload, generateShareToken, leaderViewShareTitle, liveShareAllowed,
  DEFAULT_SHARE_EXPIRY_DAYS, LEADER_VIEW_KIND, SHARE_EXPIRY_DAYS, SHARE_PAYLOAD_VERSION, SHARE_TOKEN_BYTES,
  type LeaderShareMode, type LeaderShareScope, type LeaderViewSharePayload, type SerializedDates, type SerializedLeaderViewPack,
} from '../../shared/leaderSharePayload';

import { PIPELINE_REVIEW_COLUMNS, type PipelineReviewColumn, type PipelineReviewInterviewMeasure, type PipelineReviewRole, type PipelineReviewWeek } from './pipelineReviewService';
import { startDayFromShared } from './startDay';
// The pure half of a Leader View share lives in shared/leaderSharePayload so
// the MCP server can build the same row; every name stays importable from here.
export {
  buildLeaderViewSharePayload, generateShareToken, leaderViewShareTitle, liveShareAllowed,
  DEFAULT_SHARE_EXPIRY_DAYS, LEADER_VIEW_KIND, SHARE_EXPIRY_DAYS, SHARE_PAYLOAD_VERSION, SHARE_TOKEN_BYTES,
};
export type { LeaderShareMode, LeaderShareScope, LeaderViewSharePayload, SerializedDates, SerializedLeaderViewPack };

// ===== CONSTANTS =====

/** The weekly hiring update: the first report kind that could be shared. */
export const HIRING_UPDATE_KIND = 'hiring-update';
/** The weekly pipeline review for named groups of the org chart. Snapshot only. */
export const PIPELINE_REVIEW_KIND = 'pipeline-review';


/**
 * Pipeline review payloads: version 1 stored stage entries in the screen, HM
 * screen and onsite columns; version 2 stores interviews held (null in a
 * column whose stage the data records no interview at). A version 1 link
 * keeps its meaning and words.
 */
export const PIPELINE_REVIEW_PAYLOAD_VERSION = 2;



const DAY_MS = 24 * 60 * 60 * 1000;

// ===== TYPES =====

export type SerializedHiringUpdatePack = SerializedDates<WeeklyHiringUpdatePack>;

export interface HiringUpdateSharePayload {
  version: typeof SHARE_PAYLOAD_VERSION;
  kind: typeof HIRING_UPDATE_KIND;
  /** Whose data this is, for the shared page's header. */
  orgName: string | null;
  /** Which slice of the data the sender was looking at, or null for all of it. */
  scopeLabel: string | null;
  /** True when person names in the payload are pseudonyms. */
  namesMasked: boolean;
  pack: SerializedHiringUpdatePack;
}

export interface PipelineReviewShareGroup {
  label: string;
  leaders: Array<{ name: string | null; title: string | null }>;
  missingLeaders: number;
  titleTerms?: string[];
  pack: SerializedLeaderViewPack;
  openReqs: SharedOpenReqRow[];
  people: Record<string, string>;
  weeks: Array<SerializedDates<PipelineReviewWeek>>;
  roles?: PipelineReviewRole[];
}

export interface PipelineReviewSharePayload {
  /** 1: stage entries (links made before 2026-09-28); 2: interviews held. */
  version: typeof SHARE_PAYLOAD_VERSION | typeof PIPELINE_REVIEW_PAYLOAD_VERSION;
  kind: typeof PIPELINE_REVIEW_KIND;
  orgName: string | null;
  namesMasked: boolean;
  asOf: string | null;
  /** The org's Greenhouse host, so a role links to the right tenant. */
  greenhouseHost?: string | null;
  /** The stage columns the sender chose; older links carry none and show the defaults. */
  columns?: PipelineReviewColumn[];
  /** Whether each group's open roles follow the table. */
  detail?: boolean;
  scopeLabel: string;
  groups: PipelineReviewShareGroup[];
}

export type SharePayload = HiringUpdateSharePayload | LeaderViewSharePayload | PipelineReviewSharePayload | BlueprintSummary;

export interface CreateLeaderViewShareInput {
  pack: LeaderViewPack;
  organizationId: string;
  orgName?: string | null;
  expiresInDays?: number;
  /** True when the pack's person names are already pseudonyms (privacy mode). */
  namesMasked?: boolean;
  mode?: LeaderShareMode;
  /** Required for a live link. */
  scope?: LeaderShareScope | null;
  /** Names for the ids the Open Req Status rows carry, masked already when privacy mode is on. Stored with a snapshot. */
  people?: Record<string, string>;
}

export interface CreateHiringUpdateShareInput {
  pack: WeeklyHiringUpdatePack;
  organizationId: string;
  orgName?: string | null;
  scopeLabel?: string | null;
  expiresInDays?: number;
  /** Privacy mode: pseudonymise every person name before it is stored. */
  maskNames?: boolean;
}

export interface CreatedShare {
  id: string;
  url: string;
  token: string;
  expiresAt: Date;
}

export interface ShareListItem {
  id: string;
  title: string;
  url: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
  viewCount: number;
  /** Neither revoked nor past its expiry. */
  isLive: boolean;
}

// ===== TOKEN =====

export function shareUrlFor(token: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/share/${token}`;
}

// ===== PAYLOAD =====

/**
 * Drop everything that could identify a candidate, and pseudonymise the
 * people who stay.
 *
 * An allow-list, not a spread: a row is rebuilt from the fields the shared
 * table renders, so a field added to the row later never travels by
 * accident. Masking is about the sender's privacy mode, not about whether a
 * name is safe to put behind a link with no login.
 */
function scrubRow(row: RoleFilledRow, index: number, maskNames: boolean): RoleFilledRow {
  const person = (name: string | null): string | null => {
    if (!name) return null;
    return maskNames ? generatePseudonym(name, 'name') : name;
  };
  return {
    // Positional key: the table needs a React key, the reader needs no handle
    // back into the ATS — and no ATS person id either.
    candidateId: `row-${index + 1}`,
    atsCandidateId: null,
    reqId: row.reqId,
    reqNumber: row.reqNumber,
    reqTitle: row.reqTitle,
    hiringManagerName: person(row.hiringManagerName),
    recruiterName: person(row.recruiterName),
    kind: row.kind,
    hiredAt: row.hiredAt,
  };
}

/** The pack as it will be stored: scrubbed, then Dates → ISO strings. */
export function buildHiringUpdateSharePack(
  pack: WeeklyHiringUpdatePack,
  maskNames: boolean,
): SerializedHiringUpdatePack {
  // Row identity has to survive the split between `rows` and `groups`: the
  // same hire appears in both, and both must carry the same positional key.
  const keyed = new Map<string, RoleFilledRow>();
  const scrubbedRows = pack.rolesFilled.rows.map((row, i) => {
    const next = scrubRow(row, i, maskNames);
    keyed.set(row.candidateId, next);
    return next;
  });
  let overflow = scrubbedRows.length;
  const scrubGroupRow = (row: RoleFilledRow): RoleFilledRow => {
    const known = keyed.get(row.candidateId);
    if (known) return known;
    const next = scrubRow(row, overflow, maskNames);
    keyed.set(row.candidateId, next);
    overflow += 1;
    return next;
  };

  const scrubbed: WeeklyHiringUpdatePack = {
    ...pack,
    rolesFilled: {
      ...pack.rolesFilled,
      rows: scrubbedRows,
      groups: pack.rolesFilled.groups.map((g) => ({ ...g, rows: g.rows.map(scrubGroupRow) })),
    },
  };

  // JSON.stringify turns Date into its ISO string and drops undefined, which
  // is exactly the JSONB shape we want to store.
  return JSON.parse(JSON.stringify(scrubbed)) as SerializedHiringUpdatePack;
}

export function buildHiringUpdateSharePayload(
  input: Omit<CreateHiringUpdateShareInput, 'organizationId' | 'expiresInDays'>,
): HiringUpdateSharePayload {
  const maskNames = input.maskNames === true;
  return {
    version: SHARE_PAYLOAD_VERSION,
    kind: HIRING_UPDATE_KIND,
    orgName: input.orgName ?? null,
    scopeLabel: input.scopeLabel ?? null,
    namesMasked: maskNames,
    pack: buildHiringUpdateSharePack(input.pack, maskNames),
  };
}

/** ISO strings → Dates. The mirror of what `JSON.stringify` did on the way in. */
export function reviveHiringUpdatePack(serialized: SerializedHiringUpdatePack): WeeklyHiringUpdatePack {
  const date = (value: string): Date => new Date(value);
  const nullableDate = (value: string | null): Date | null => (value == null ? null : new Date(value));

  return {
    ...serialized,
    generatedAt: date(serialized.generatedAt),
    window: {
      ...serialized.window,
      asOf: date(serialized.window.asOf),
      lastWeekStart: date(serialized.window.lastWeekStart),
      lastWeekEnd: date(serialized.window.lastWeekEnd),
      thisWeekStart: date(serialized.window.thisWeekStart),
    },
    hires: {
      ...serialized.hires,
      weekly: serialized.hires.weekly.map((w) => ({ ...w, weekStart: date(w.weekStart) })),
      recordWeek: serialized.hires.recordWeek
        ? { ...serialized.hires.recordWeek, weekStart: date(serialized.hires.recordWeek.weekStart) }
        : null,
    },
    rolesFilled: {
      ...serialized.rolesFilled,
      rows: serialized.rolesFilled.rows.map((r) => ({ ...r, hiredAt: date(r.hiredAt) })),
      groups: serialized.rolesFilled.groups.map((g) => ({
        ...g,
        rows: g.rows.map((r) => ({ ...r, hiredAt: date(r.hiredAt) })),
      })),
    },
    offers: {
      ...serialized.offers,
      maxPriorWeekStart: nullableDate(serialized.offers.maxPriorWeekStart),
    },
  };
}

export function hiringUpdateShareTitle(pack: WeeklyHiringUpdatePack, orgName?: string | null): string {
  const week = `Weekly hiring update — week of ${pack.window.lastWeekLabel}`;
  return orgName ? `${week} · ${orgName}` : week;
}

// ===== WRITES =====

function requireClient(): NonNullable<typeof supabase> {
  if (!supabase) throw new Error('Supabase is not configured');
  return supabase;
}

async function currentUserId(client: NonNullable<typeof supabase>): Promise<string> {
  const { data, error } = await client.auth.getUser();
  if (error || !data?.user) throw new Error('You need to be signed in to share a report');
  return data.user.id;
}

export async function createHiringUpdateShare(
  input: CreateHiringUpdateShareInput,
): Promise<CreatedShare> {
  const client = requireClient();
  const userId = await currentUserId(client);

  const days = input.expiresInDays ?? DEFAULT_SHARE_EXPIRY_DAYS;
  if (!Number.isFinite(days) || days <= 0) throw new Error('Expiry must be a positive number of days');

  const token = generateShareToken();
  const expiresAt = new Date(Date.now() + days * DAY_MS);
  const payload = buildHiringUpdateSharePayload(input);

  const { data, error } = await client
    .from('report_shares')
    .insert({
      organization_id: input.organizationId,
      token,
      kind: HIRING_UPDATE_KIND,
      title: hiringUpdateShareTitle(input.pack, input.orgName),
      payload,
      created_by: userId,
      expires_at: expiresAt.toISOString(),
    })
    .select('id')
    .single();

  if (error) throw new Error(error.message || 'Could not create the link');

  return {
    id: (data as { id: string }).id,
    token,
    url: shareUrlFor(token),
    expiresAt,
  };
}

/** One row in report_shares, whatever the kind. Every share expires. */
async function insertShare(input: { organizationId: string; kind: string; title: string; payload: SharePayload; expiresInDays?: number }): Promise<CreatedShare> {
  const client = requireClient();
  const userId = await currentUserId(client);
  const days = input.expiresInDays ?? DEFAULT_SHARE_EXPIRY_DAYS;
  if (!Number.isFinite(days) || days <= 0) throw new Error('Expiry must be a positive number of days');
  const token = generateShareToken();
  const expiresAt = new Date(Date.now() + days * DAY_MS);
  const { data, error } = await client
    .from('report_shares')
    .insert({
      organization_id: input.organizationId,
      token,
      kind: input.kind,
      title: input.title,
      payload: input.payload,
      created_by: userId,
      expires_at: expiresAt.toISOString(),
    })
    .select('id')
    .single();
  if (error) throw new Error(error.message || 'Could not create the link');
  return { id: (data as { id: string }).id, token, url: shareUrlFor(token), expiresAt };
}

export async function createLeaderViewShare(input: CreateLeaderViewShareInput): Promise<CreatedShare> {
  const payload = buildLeaderViewSharePayload(input);
  const share = await insertShare({
    organizationId: input.organizationId,
    kind: LEADER_VIEW_KIND,
    title: leaderViewShareTitle(input.pack, input.orgName, payload.mode),
    payload,
    expiresInDays: input.expiresInDays,
  });
  // Warm a live link now, so its first reader finds the cache the scheduler
  // will keep fresh from here on. Fire and forget: the link exists either way.
  if (payload.mode === 'live' && typeof fetch === 'function') {
    try {
      const anonKey = process.env.REACT_APP_SUPABASE_ANON_KEY;
      void fetch(`${functionsBase()}/report-share?token=${encodeURIComponent(share.token)}`, { headers: anonKey ? { apikey: anonKey, Authorization: `Bearer ${anonKey}` } : {} }).catch(() => undefined);
    } catch { /* warming is best effort */ }
  }
  return share;
}

export interface CreatePipelineReviewShareInput {
  organizationId: string;
  orgName?: string | null;
  expiresInDays?: number;
  namesMasked?: boolean;
  asOf: Date;
  greenhouseHost?: string | null;
  columns: PipelineReviewColumn[];
  detail: boolean;
  groups: Array<{
    label: string;
    leaders: Array<{ name: string; title: string | null }>;
    missingLeaders?: number;
    titleTerms?: string[];
    roles: PipelineReviewRole[];
    pack: LeaderViewPack;
    openReqRows: LeaderViewPack['openReqRows'];
    people: Record<string, string>;
    weeks: PipelineReviewWeek[];
  }>;
}

/** The review as it is stored: each group a sanitized Leader payload plus its weekly counts. */
export function buildPipelineReviewSharePayload(input: Omit<CreatePipelineReviewShareInput, 'organizationId' | 'expiresInDays'>): PipelineReviewSharePayload {
  return sanitizePipelineReviewSharePayload({
    version: PIPELINE_REVIEW_PAYLOAD_VERSION,
    kind: PIPELINE_REVIEW_KIND,
    orgName: input.orgName ?? null,
    namesMasked: input.namesMasked === true,
    asOf: input.asOf.toISOString(),
    greenhouseHost: input.greenhouseHost ?? null,
    columns: input.columns,
    detail: input.detail,
    groups: input.groups.map(group => ({
      label: group.label,
      leaders: group.leaders,
      missingLeaders: group.missingLeaders ?? 0,
      titleTerms: (group.titleTerms ?? []).map(term => term.trim()).filter(Boolean),
      roles: group.roles,
      pack: JSON.parse(JSON.stringify(stripLeaderViewIds({ ...group.pack, openReqRows: group.openReqRows }))),
      openReqs: serializeOpenReqRows(group.openReqRows),
      people: group.people,
      weeks: JSON.parse(JSON.stringify(group.weeks)),
    })),
  }) as unknown as PipelineReviewSharePayload;
}

export async function createPipelineReviewShare(input: CreatePipelineReviewShareInput): Promise<CreatedShare> {
  const payload = buildPipelineReviewSharePayload(input);
  const title = `Funnel report — ${payload.scopeLabel}`;
  return insertShare({
    organizationId: input.organizationId,
    kind: PIPELINE_REVIEW_KIND,
    title: input.orgName ? `${title} · ${input.orgName}` : title,
    payload,
    expiresInDays: input.expiresInDays,
  });
}

/**
 * A read-only Hiring Blueprint for a hiring manager, who may not have a
 * PlatoVue login (owner, 2026-10-22). The summary is aggregates only; it is
 * rebuilt through the same allow-list the public function runs, so nothing
 * the function would drop is ever stored.
 */
export async function createBlueprintShare(input: { organizationId: string; orgName: string | null; summary: BlueprintSummary; expiresInDays?: number }): Promise<CreatedShare> {
  const payload = sanitizeBlueprintSummary(input.summary);
  const role = [payload.hires > 1 ? `${payload.hires} ×` : null, payload.role.function, payload.role.level].filter(Boolean).join(' ');
  return insertShare({
    organizationId: input.organizationId,
    kind: BLUEPRINT_KIND,
    title: `Hiring blueprint — ${role}${input.orgName ? ` · ${input.orgName}` : ''}`,
    payload,
    expiresInDays: input.expiresInDays,
  });
}

/**
 * ISO strings → Dates for a stored pipeline review week. A null count stays
 * unknown, and so does one the link never stored (an older link has no
 * entered counts): never 0.
 */
export function revivePipelineReviewWeeks(weeks: Array<SerializedDates<PipelineReviewWeek>>): PipelineReviewWeek[] {
  return (weeks ?? []).map(week => ({
    weekStart: new Date(week.weekStart),
    partial: week.partial === true,
    ...(Object.fromEntries(PIPELINE_REVIEW_COLUMNS.map(column => {
      const value = week[column.key];
      return [column.key, value === null || value === undefined ? null : Number(value) || 0];
    })) as Record<PipelineReviewColumn, number | null>),
  }));
}

/** What a stored review's screen columns count: a version 1 link counted stage entries. */
export function pipelineReviewInterviewMeasure(payload: Pick<PipelineReviewSharePayload, 'version'>): PipelineReviewInterviewMeasure {
  return payload.version === PIPELINE_REVIEW_PAYLOAD_VERSION ? 'held' : 'entered';
}

/** ISO strings → Dates for a stored Leader view. */
export function reviveLeaderViewPack(serialized: SerializedLeaderViewPack): LeaderViewPack {
  const date = (value: string): Date => new Date(value);
  return {
    ...serialized,
    generatedAt: date(serialized.generatedAt),
    asOf: date(serialized.asOf),
    windows: { ...serialized.windows, hiresStart: date(serialized.windows.hiresStart), ttfStart: date(serialized.windows.ttfStart) },
    // A stored pack never carries offer lines (stripLeaderViewIds drops them).
    roles: serialized.roles.map(({ offers: _offers, ...role }) => ({
      ...role,
      lastActivity: role.lastActivity ? { ...role.lastActivity, at: date(role.lastActivity.at) } : null,
      // Snapshots made before posting and feeder reqs existed carry neither.
      posted: role.posted
        ? { ...role.posted, careersSince: role.posted.careersSince ? date(role.posted.careersSince) : null }
        : { careers: null, careersSince: null, linkedin: 0, indeed: 0 },
      feederOf: role.feederOf ?? null,
      feederReqIds: role.feederReqIds ?? [],
      recentHires: role.recentHires ?? 0,
      lastHiredAt: role.lastHiredAt ? date(role.lastHiredAt) : null,
      acceptedAwaitingStart: role.acceptedAwaitingStart ?? 0,
    })),
    momentum: serialized.momentum.map(week => ({ ...week, weekStart: date(week.weekStart) })),
    // A shared link carries time in stage as counts only; the per-application dates never travel.
    pipeline: serialized.pipeline.map(({ waitEnteredAt: _dates, ...stage }) => stage),
    openReqRows: [],
    pipelineView: serialized.pipelineView ?? {},
    pipelineStages: serialized.pipelineStages ?? [],
    fills: (serialized.fills ?? []).map(fill => ({ ...fill, hiredAt: date(fill.hiredAt) })),
    offersOut: (serialized.offersOut ?? []).map(offer => ({ ...offer, extendedAt: date(offer.extendedAt) })),
    // A snapshot made before pending starts existed has none, and its tile stays away.
    // A calendar date, the same day in every timezone (startDayFromShared).
    pendingStarts: serialized.pendingStarts?.map(start => ({ ...start, startsOn: startDayFromShared(start.startsOn) })),
  };
}

interface ShareRow {
  id: string;
  title: string;
  token: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  view_count: number;
}

export async function listMyShares(
  kind: string = HIRING_UPDATE_KIND,
  organizationId?: string,
): Promise<ShareListItem[]> {
  const client = requireClient();
  const userId = await currentUserId(client);

  let query = client
    .from('report_shares')
    .select('id, title, token, created_at, expires_at, revoked_at, view_count')
    .eq('kind', kind)
    .eq('created_by', userId)
    .order('created_at', { ascending: false })
    .limit(25);
  if (organizationId) query = query.eq('organization_id', organizationId);

  const { data, error } = await query;
  if (error) throw new Error(error.message || 'Could not load your links');

  const now = Date.now();
  return ((data ?? []) as ShareRow[]).map((row) => {
    const expiresAt = new Date(row.expires_at);
    const revokedAt = row.revoked_at ? new Date(row.revoked_at) : null;
    return {
      id: row.id,
      title: row.title,
      url: shareUrlFor(row.token),
      createdAt: new Date(row.created_at),
      expiresAt,
      revokedAt,
      viewCount: row.view_count,
      isLive: revokedAt == null && expiresAt.getTime() > now,
    };
  });
}

/**
 * Revoking is the only update the client can make — the migration grants
 * UPDATE on `revoked_at` and nothing else, so a live link can never be
 * re-pointed at a different payload.
 */
export async function revokeShare(id: string): Promise<void> {
  const client = requireClient();
  const { error } = await client
    .from('report_shares')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error(error.message || 'Could not revoke the link');
}

// ===== READ (public page) =====

export interface SharedReport {
  title: string;
  kind: string;
  payload: SharePayload;
  orgName: string | null;
  createdAt: Date;
  expiresAt: Date;
  /** Present on a live Leader view link: today's rows for the scope, scrubbed. Shape: services/liveLeaderView.ts. */
  live?: unknown;
  /** The live rows served are older than the refresh cadence; a newer set is being built behind the response. */
  liveStale?: boolean;
  /** No live rows yet: the first build is running behind the response and the snapshot is what `payload` holds. */
  liveBuilding?: boolean;
  /** Rebuilds are paused for this workspace; the rows served are as old as their timestamp says. */
  livePaused?: boolean;
  /** The function could not load live rows; the stored snapshot is what `payload` holds. */
  liveError?: string | null;
}

/** Thrown when the link is unknown, revoked or expired — all one state. */
export class ShareUnavailableError extends Error {
  constructor(message = 'This link is no longer available.') {
    super(message);
    this.name = 'ShareUnavailableError';
  }
}

function functionsBase(): string {
  const url = process.env.REACT_APP_SUPABASE_URL;
  if (!url) throw new Error('REACT_APP_SUPABASE_URL is not configured');
  return `${url}/functions/v1`;
}

/** Fetch a share by token. No session, no Supabase client, no data store. */
export async function fetchSharedReport(token: string, signal?: AbortSignal): Promise<SharedReport> {
  const anonKey = process.env.REACT_APP_SUPABASE_ANON_KEY;
  const res = await fetch(`${functionsBase()}/report-share?token=${encodeURIComponent(token)}`, {
    method: 'GET',
    signal,
    headers: anonKey ? { apikey: anonKey, Authorization: `Bearer ${anonKey}` } : {},
  });

  if (res.status === 404) throw new ShareUnavailableError();
  if (!res.ok) throw new Error(`Could not load this report (HTTP ${res.status})`);

  const body = (await res.json()) as {
    title?: string;
    kind?: string;
    payload?: SharePayload;
    org_name?: string | null;
    created_at?: string;
    expires_at?: string;
    live?: unknown;
    live_stale?: boolean;
    live_building?: boolean;
    live_paused?: boolean;
    live_error?: string | null;
  };
  if (!body?.payload || !body.created_at || !body.expires_at) {
    throw new Error('This report could not be read');
  }

  return {
    title: body.title ?? 'Shared report',
    kind: body.kind ?? HIRING_UPDATE_KIND,
    payload: body.payload,
    orgName: body.org_name ?? null,
    createdAt: new Date(body.created_at),
    expiresAt: new Date(body.expires_at),
    live: body.live,
    liveStale: body.live_stale === true,
    liveBuilding: body.live_building === true,
    livePaused: body.live_paused === true,
    liveError: body.live_error ?? null,
  };
}
