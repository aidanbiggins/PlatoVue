/**
 * The pure half of a Leader View share: the token, the title, the live-scope
 * rule and the stored payload. Moved out of services/reportShareService.ts
 * (which keeps re-exporting all of it) so the MCP server can build the same
 * row on Node without importing the browser's Supabase client.
 *
 * What leaves the tenant is unchanged: `sanitizeLeaderSharePayload`
 * (shared/reportSharePolicy) is the boundary — candidate ids never travel,
 * person names are pseudonymised when `namesMasked` is true.
 */
import { stripLeaderViewIds, type LeaderViewPack } from '../productivity-dashboard/services/leaderViewService';
import { serializeOpenReqRows, type SharedOpenReqRow } from '../productivity-dashboard/services/sharedOpenReqs';
import { startDayKey } from '../productivity-dashboard/services/startDay';
import type { MetricFilters } from '../productivity-dashboard/types/metrics';
import { sanitizeLeaderSharePayload } from './reportSharePolicy';

/** The Leader view: a leader's open roles, pipeline, time to fill and recruiter coverage. */
export const LEADER_VIEW_KIND = 'leader-view';

/** Payload schema version. Bump when the shape changes incompatibly. */
export const SHARE_PAYLOAD_VERSION = 1;

/** Expiry choices offered in the UI. Every link expires; there is no "never". */
export const SHARE_EXPIRY_DAYS = [7, 30, 90] as const;
export const DEFAULT_SHARE_EXPIRY_DAYS = 30;

/** 32 random bytes, as the migration's comment says. */
export const SHARE_TOKEN_BYTES = 32;

/** The same shape with every `Date` replaced by its ISO string. */
export type SerializedDates<T> =
  T extends Date ? string :
  T extends (infer U)[] ? SerializedDates<U>[] :
  T extends object ? { [K in keyof T]: SerializedDates<T[K]> } :
  T;

export type SerializedLeaderViewPack = SerializedDates<LeaderViewPack>;

export type LeaderShareMode = 'snapshot' | 'live';

/** Who a live link is about: the share function loads rows for exactly this scope on every open. */
export interface LeaderShareScope {
  /** Org-structure node of the leader; null when the scope is a set of hiring managers. */
  rootId: string | null;
  depth: 'own' | 'direct' | 'all';
  hiringManagerIds?: string[] | null;
  /** The master dimension filters in force when the link was made (business unit, level…). */
  filters?: Partial<Pick<MetricFilters, 'businessUnits' | 'costCenters' | 'functions' | 'jobFamilies' | 'levels' | 'regions' | 'locationTypes' | 'recruiterIds' | 'sources'>> | null;
}

export interface LeaderViewSharePayload {
  version: typeof SHARE_PAYLOAD_VERSION;
  kind: typeof LEADER_VIEW_KIND;
  orgName: string | null;
  scopeLabel: string | null;
  namesMasked: boolean;
  /** Snapshot (default): the stored pack is the report. Live: the function loads today's rows for `scope` on every open; the stored pack is the fallback. */
  mode?: LeaderShareMode;
  scope?: LeaderShareScope | null;
  /** Every candidate id stripped; names already masked by the caller when privacy mode is on. */
  pack: SerializedLeaderViewPack;
  /** The Open Req Status rows behind the snapshot, scrubbed (services/sharedOpenReqs). A live link computes them instead. */
  openReqs?: SharedOpenReqRow[];
  /** Names for the people the Open Req Status rows reference (recruiters, hiring managers), as they were shown to the sender. */
  people?: Record<string, string>;
}

/** What the payload builder needs; the writer adds the organization and the expiry. */
export interface LeaderViewSharePayloadInput {
  pack: LeaderViewPack;
  orgName?: string | null;
  /** True when the pack's person names are already pseudonyms (privacy mode). */
  namesMasked?: boolean;
  mode?: LeaderShareMode;
  /** Required for a live link. */
  scope?: LeaderShareScope | null;
  /** Names for the ids the Open Req Status rows carry, masked already when privacy mode is on. Stored with a snapshot. */
  people?: Record<string, string>;
}

/** Fills `out` with random bytes. Defaults to WebCrypto, present on Node 20+ and in every browser. */
export type RandomSource = (out: Uint8Array) => void;

const webCryptoRandom: RandomSource = (out) => {
  const c = (globalThis as { crypto?: { getRandomValues?: (array: Uint8Array) => unknown } }).crypto;
  if (!c?.getRandomValues) throw new Error('No cryptographic random source is available');
  c.getRandomValues(out);
};

/** base64url of `bytes` random bytes. No padding, URL-safe, no '+' or '/'. */
export function generateShareToken(bytes: number = SHARE_TOKEN_BYTES, random: RandomSource = webCryptoRandom): string {
  const buf = new Uint8Array(bytes);
  random(buf);
  let binary = '';
  for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i]);
  const base64 = typeof btoa === 'function'
    ? btoa(binary)
    : (globalThis as { Buffer?: { from(s: string, enc: string): { toString(enc: string): string } } }).Buffer!.from(binary, 'binary').toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function leaderViewShareTitle(pack: LeaderViewPack, orgName?: string | null, mode: LeaderShareMode = 'snapshot'): string {
  const who = pack.scope.leaderName ? `Leader view — ${pack.scope.leaderName}` : `Leader view — ${pack.scope.label}`;
  const titled = mode === 'live' ? `${who} (live)` : who;
  return orgName ? `${titled} · ${orgName}` : titled;
}

/** A live link needs a scope the function can load: a leader, or chosen hiring managers. */
export function liveShareAllowed(scope: LeaderShareScope | null | undefined): boolean {
  return !!scope && (!!scope.rootId || (scope.hiringManagerIds?.length ?? 0) > 0);
}

/**
 * Start days travel as calendar dates ("2026-12-21"), not instants: an
 * instant at the sender's local noon reads as another day in a viewer's
 * timezone far enough away (Tokyo to Los Angeles).
 */
function withStartDays(serialized: SerializedLeaderViewPack, pack: LeaderViewPack): SerializedLeaderViewPack {
  if (!serialized.pendingStarts || !pack.pendingStarts) return serialized;
  const days = pack.pendingStarts.map(start => startDayKey(start.startsOn));
  return { ...serialized, pendingStarts: serialized.pendingStarts.map((start, index) => ({ ...start, startsOn: days[index] ?? start.startsOn })) };
}

/** The Leader view as it is stored: no candidate or requisition ids, Dates → ISO strings (start days → calendar dates). */
export function buildLeaderViewSharePayload(input: LeaderViewSharePayloadInput): LeaderViewSharePayload {
  const mode: LeaderShareMode = input.mode === 'live' ? 'live' : 'snapshot';
  if (mode === 'live' && !liveShareAllowed(input.scope)) throw new Error('A live link needs a leader or a set of hiring managers; share the whole workspace as a snapshot.');
  return sanitizeLeaderSharePayload({
    version: SHARE_PAYLOAD_VERSION,
    kind: LEADER_VIEW_KIND,
    orgName: input.orgName ?? null,
    scopeLabel: input.pack.scope.label,
    namesMasked: input.namesMasked === true,
    mode,
    scope: mode === 'live' ? { rootId: input.scope!.rootId, depth: input.scope!.depth, hiringManagerIds: input.scope!.hiringManagerIds ?? null, filters: input.scope!.filters ?? null } : null,
    pack: withStartDays(JSON.parse(JSON.stringify(stripLeaderViewIds(input.pack))) as SerializedLeaderViewPack, input.pack),
    // Stored for both kinds: a live link falls back to these rows whenever
    // today's cannot be built, so the Open Req Status view never disappears.
    openReqs: serializeOpenReqRows(input.pack.openReqRows),
    people: input.people ?? {},
  }) as unknown as LeaderViewSharePayload;
}
