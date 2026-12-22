/**
 * What the PlatoVue MCP server and its pack builder run
 * (docs/mcp-server-plan-2026-10-08.md §5–§6): raw table rows in, the same
 * scrubbed AskFactPack the in-app assistant reads out, plus the deterministic
 * Ask intents over a cached pack and the deep links back into the app.
 *
 * Compiled by `npm run server:bundle` into server/assistant.bundle.mjs, which
 * api/mcp.mjs and api/mcp-build.mjs import. Nothing here touches the network;
 * the loader takes a supabase-js client from the caller.
 */

// Weeks run Monday to Sunday everywhere; this must load before any date-fns
// week helper (feedback: workers are their own bundle).
import '../weekStart';

import { endOfDay, startOfWeek, subDays } from 'date-fns';
import type { AskFactPack, IntentResponse, DeepLinkSpec } from '../productivity-dashboard/types/askTypes';
import type { DashboardConfig } from '../productivity-dashboard/types/config';
import type { MetricFilters } from '../productivity-dashboard/types/metrics';
import { buildAnonymizationMaps, checkFactPackForPII } from '../productivity-dashboard/services/askFactPackService';
import { attentionRolesFromRows } from '../productivity-dashboard/services/askAttentionRoles';

import { ALL_HANDLERS, handleDeterministicQuery, matchIntent } from '../productivity-dashboard/services/askIntentService';
import { getNavigationPath } from '../productivity-dashboard/routes/routes';
import type { TabType } from '../productivity-dashboard/routes/routes';
import { loadOrgRows, type LoadOrgRowsOptions, type LoadedOrgRows, type OrgRowsClient, type RawOrgRows } from './orgRowsLoader';
import { prepareOrgRows } from './prepareOrgRows';
import { filteredPack } from './mcpQueries';

/** The pack's own people anonymization, so the server can label ids the same way the pack does. */
export { buildAnonymizationMaps };
/** Ask follows member access: topics on pages the member cannot open are closed (as in the app). */
export { withMemberAccess } from '../productivity-dashboard/services/askAccess';
/** Juicebox outreach for the connector, from stored rows. */
export { outreachPackFromRows } from './outreachPackJob';
export type { OutreachPackInput } from './outreachPackJob';

/** Hiring Blueprint for get_blueprint and a hiring-plan question in `ask`: rows in, the page's own plan out. */
export { blueprintFromRows, blueprintFromQuestion, blueprintOptions } from './blueprintQuery';
export type { BlueprintQueryInput, BlueprintQueryResult, BlueprintAskResult } from './blueprintQuery';
export { isBlueprintQuestion } from '../productivity-dashboard/services/blueprint/blueprintQuestion';

export { loadOrgRows, prepareOrgRows };
/** The Command Center's action queue from rows (the metrics Worker runs the same steps): filteredPack puts it in every pack, so get_actions and Ask read it. */
export { actionQueueFromRows, actionQueueInputs, actionQueueFromInputs, actionsInScope } from './actionQueueFromRows';
export type { ActionQueueRows, ActionQueueInputs, ActionQueueInputOptions } from './actionQueueFromRows';
/** The Monday email's content per member (item 3): the weekly digest builder reads it from the bundle. */
export { weeklyDigestFor, digestWeekStart, checkWeeklyDigestForPII, streakWeeks, carryStreak, weekCleared, WEEKLY_DIGEST_VERSION } from './weeklyDigest';
export type { DigestMember, PriorDigest, WeeklyDigestContent, WeeklyDigestResult, WeeklyDigestOptions } from './weeklyDigest';
/** The Open Req odds' track record, for api/forecast-track-build.mjs. */
export { buildStoredOddsTrackRecord } from './forecastTrackJob';
export { orgTimezone } from './calendarDays';
export { scopeRows, filteredPack, funnelWeekly, funnelWindow, reqTable, funnelDefinitions, reqDefinitions, withTimezone, NO_DEPARTMENT } from './mcpQueries';
export { offersTable, dispositions, sourcePerformance, conversion, offerDefinitions, dispositionDefinitions, sourceDefinitions, conversionDefinitions, NO_REASON } from './mcpQueriesPhase2';
export type { OfferRow, OfferStatus, OfferStatusFilter, OffersOptions, Disposition, DispositionsResult, SourceGroupBy, SourceGroupRow, SourcePerformanceResult, SourceConversion, ConversionResult, ConversionStep } from './mcpQueriesPhase2';
export type { ScopeLike, QueryRows, FunnelWeekRow, FunnelGroup, FunnelWeeklyResult, FunnelWeeklyOptions, FunnelGroupBy, ReqRow, ReqTableOptions, ReqStatusFilter, ReqSort, ReqRisk } from './mcpQueries';
export type { LoadOrgRowsOptions, LoadedOrgRows, OrgRowsClient, RawOrgRows };
export { serializeSnapshot, deserializeSnapshot, loadSnapshot, loadSnapshotPay, writeSnapshot, SNAPSHOT_TABLES, PAY_TABLE } from './rowSnapshot';
export type { SerializedSnapshot, SnapshotHead, SnapshotChunk, SnapshotClient, LoadedSnapshot, SnapshotPay } from './rowSnapshot';
export { splitPay, payLookup } from './payRows';
export type { PayLine, PayLookup, ReqBand, OfferPay } from './payRows';

// The shared filters every MCP tool accepts (docs/mcp-filters-plan-2026-10-09.md §3).
export { resolveScope, scopeDeepLinkParams, scopeHasDimensionFilters, anonLabelsFrom, zonedDayBounds, zonedDateString, defaultDateRange, closestMatches } from './mcpScope';
export type { ScopeInput, ScopeContext, ScopeResult, ResolvedScope, FilterEcho } from './mcpScope';
// Phase 3: saved views, leader links and the filters inside an ask question.
export { buildLeaderShareInsert, validateViewName, cleanScopeInput, viewsFrom, viewsPatch, viewDeletePatch, mergeViewIntoInput, parseAskScope, TIME_PHRASE_RULES } from './mcpPhase3';
export type { LeaderShareInsertOptions, LeaderShareInsertRow, LeaderShareInsertResult, LeaderShareExpiryDays, SavedView, ParsedAskScope, ParsedPerson, ParseAskContext } from './mcpPhase3';
export { buildLeaderViewSharePayload, generateShareToken, leaderViewShareTitle, liveShareAllowed, SHARE_EXPIRY_DAYS, DEFAULT_SHARE_EXPIRY_DAYS, LEADER_VIEW_KIND } from './leaderSharePayload';
export type { LeaderShareScope, LeaderViewSharePayload, LeaderShareMode } from './leaderSharePayload';

/** The pack scopes the builder keeps per organization: the app's default window and a year. */
export const PACK_SCOPES = ['last_90d', 'last_365d'] as const;
export type PackScope = (typeof PACK_SCOPES)[number];
export const BUILDER_VERSION = 'assistant-pack/2';

/** The Monday the app's week helpers agree on; a bundle test asserts it (feedback: workers are their own bundle). */
export function mondayOf(date: Date): Date {
  return startOfWeek(date);
}

/** The app's own default range: N days back to the end of today (useDashboardContext defaultFilters). */
export function scopeDateRange(scope: PackScope, now: Date): MetricFilters['dateRange'] {
  const days = scope === 'last_365d' ? 365 : 90;
  return { startDate: subDays(now, days), endDate: endOfDay(now) };
}

export interface BuildPackInput {
  raw: RawOrgRows;
  storedConfig: Partial<DashboardConfig> | null;
  orgId: string;
  orgName: string;
  scope: PackScope;
  /** One clock for the whole pack, stored beside it as `as_of`. */
  now: Date;
}

export interface BuiltPack {
  pack: AskFactPack;
  violations: string[];
  bytes: number;
}

/**
 * The browser path in one call: boundary rules (removed applications, review
 * queues, config merge, enrichment), then the pack over the scope's date
 * range with the HM friction and data-health inputs the Ask page passes,
 * and the open roles needing attention as the phone's Today lists them
 * (the Open Req build the browser's worker runs, at the pack's clock).
 * The PII gate result comes back with the pack; the builder refuses to store
 * a pack with violations.
 */
export function buildAssistantPack(input: BuildPackInput): BuiltPack {
  const prepared = prepareOrgRows(input.raw, input.storedConfig);
  const dateRange = scopeDateRange(input.scope, input.now);
  // One path for every pack: the company-wide pack is the filtered pack with
  // no dimension filters (src/shared/mcpQueries.ts).
  const { pack } = filteredPack(prepared, {
    filters: { dateRange, useWeighted: false, normalizeByLoad: false },
    reqIds: null,
    hiringManagerIds: [],
    recruiterIds: [],
    showPeopleNames: false,
    timezone: 'UTC',
  }, { orgId: input.orgId, orgName: input.orgName, now: input.now, dateRangePreset: input.scope === 'last_365d' ? '365' : '90' });
  // Measured 2026-12-21 (Jest, Node): 42 ms on the example company, 1.8 s on
  // the 5,000-role / 100,000-application perf fixture, per scope.
  const withAttention: AskFactPack = { ...pack, attention_roles: attentionRolesFromRows(prepared, input.now) };
  // The gate runs again over the whole pack: the attention roles carry req titles too.
  return { pack: withAttention, violations: checkFactPackForPII(withAttention), bytes: JSON.stringify(withAttention).length };
}

/** A question the outreach answer takes (Juicebox outreach, by person or by company). */
export function isOutreachQuestion(question: string): boolean {
  return matchIntent(question, ALL_HANDLERS)?.intent_id === 'outreach_summary';
}

/** The deterministic Ask answer over a cached pack, with the pack's own clock. */
export function answerFromPack(question: string, pack: AskFactPack, asOf: Date): IntentResponse {
  return handleDeterministicQuery(question, pack, asOf);
}

/**
 * A deep link spec as an absolute app URL. The intent service writes
 * dateStart/dateEnd/recruiterIds; the address bar reads start/end/recruiters
 * (utils/urlState.ts), so the names are translated here.
 */
export function deepLinkHref(spec: DeepLinkSpec, appOrigin: string): string {
  const path = getNavigationPath(spec.tab as TabType, spec.params);
  const url = new URL(path, appOrigin);
  const rename: Record<string, string> = { dateStart: 'start', dateEnd: 'end', recruiterIds: 'recruiters', dateRangePreset: 'preset' };
  for (const [key, value] of Object.entries(spec.params ?? {})) {
    if (!value) continue;
    if (key === 'recruiterId' || key === 'recruiter_id' || key === 'id') continue; // nested into the path above
    const name = rename[key] ?? key;
    if (name === 'start' || name === 'end') url.searchParams.set(name, value.slice(0, 10));
    else url.searchParams.set(name, value);
  }
  return url.toString();
}
