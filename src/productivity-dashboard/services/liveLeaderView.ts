/**
 * liveLeaderView — a live Leader view link, computed on the reader's side.
 *
 * The `report-share` function hands the public page the rows behind the
 * leader's scope (scrubbed: no candidate names, positional application and
 * event keys). This turns them into the same pack the app builds, with the
 * same service, so the numbers on the live page are the numbers the app
 * showed at the saved cache timestamp, not necessarily the time of opening.
 *
 * Differences from the app, stated on the page: the rates marked "Exp", the
 * coverage tint and the stale counts are trained on this leader's own
 * requisitions rather than the whole workspace, because a link carries only
 * that scope's rows. Settled counts and settled pass-through rates match.
 */

import { subDays } from 'date-fns';
import { DEFAULT_CONFIG, type DashboardConfig } from '../types/config';
import type { MetricFilters } from '../types/metrics';
import type { OrgStructurePayload } from '../types/orgStructure';
import { transformRawData } from './rowTransform';
import { applySourceFilter } from './sourceFilter';
import { withoutUndoneOffers } from './undoneOffers';
import { reviewQueueIds, withoutReviewQueues } from './requisitionPurpose';
import { buildLeaderView, stripLeaderViewIds, LEADER_TTF_WINDOW_DAYS, type LeaderViewPack } from './leaderViewService';
import type { LeaderShareScope } from './reportShareService';

/** What the share function returns under `live`. Rows are raw table rows, dates as ISO strings. */
export interface LiveLeaderData {
  asOf: string;
  windowMonths: number;
  requisitions: Record<string, unknown>[];
  candidates: Record<string, unknown>[];
  events: Record<string, unknown>[];
  users: Record<string, unknown>[];
  structure: OrgStructurePayload | null;
  config: Partial<DashboardConfig> | null;
  scope: LeaderShareScope;
}

/**
 * The workspace's saved config over the defaults, section by section. A
 * shallow spread would let a stored `null` blank out a whole section (the
 * pipeline benchmarks behind every pass-through colour, say) where the app
 * substitutes its default, so each section falls back on its own.
 */
export function liveConfig(stored: Partial<DashboardConfig> | null): DashboardConfig {
  const saved = (stored ?? {}) as Record<string, unknown>;
  const config = { ...DEFAULT_CONFIG } as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(saved)) {
    if (value === null || value === undefined) continue;
    const fallback = (DEFAULT_CONFIG as unknown as Record<string, unknown>)[key];
    config[key] = fallback && typeof fallback === 'object' && !Array.isArray(fallback) && typeof value === 'object' && !Array.isArray(value)
      ? { ...(fallback as object), ...(value as object) }
      : value;
  }
  const merged = config as unknown as DashboardConfig;
  if (!merged.stageMapping || !Array.isArray(merged.stageMapping.mappings)) merged.stageMapping = DEFAULT_CONFIG.stageMapping;
  return merged;
}

export function buildLiveLeaderPack(live: LiveLeaderData): LeaderViewPack {
  const asOf = new Date(live.asOf);
  const config = liveConfig(live.config);
  // Review queues leave the rows first, as they do at the app's data
  // boundary: their requisition, applications and events count nowhere. A move
  // into Offer that was undone (withoutUndoneOffers) reaches no stage, as there.
  const raw = withoutReviewQueues(withoutUndoneOffers(transformRawData(live.requisitions, live.candidates, live.events, live.users)), reviewQueueIds(config));
  const { requisitions, users } = raw;
  // The app hands its screens enriched, source-filtered rows. The share
  // function did the source normalization where the ATS labels are: each
  // row arrives with `normalized_source_category` (the yield model
  // partitions candidates by channel) and `source_board`, and no label to
  // read again. What runs here is the source master filter the link carries
  // — it is applied at the app's data boundary, so a link made with it on
  // must not quietly show every channel.
  const filtered = applySourceFilter({ candidates: raw.candidates, events: raw.events }, live.scope.filters?.sources ?? undefined);
  const candidates = filtered.candidates;
  const events = filtered.events;
  const scope = live.scope;
  const filters: MetricFilters = {
    dateRange: { startDate: subDays(asOf, LEADER_TTF_WINDOW_DAYS), endDate: asOf },
    ...(scope.filters ?? {}),
    // Already applied to the rows above, the way the app applies it.
    sources: undefined,
    hiringManagerIds: scope.rootId ? undefined : scope.hiringManagerIds ?? undefined,
    useWeighted: false,
    normalizeByLoad: false,
  };
  const pack = buildLeaderView({
    requisitions,
    candidates,
    events,
    users,
    config,
    filters,
    structure: live.structure,
    rootId: scope.rootId,
    depth: scope.depth,
    asOf,
  });
  // The rows already hold positional keys, never people, so the Open Req
  // Status view on the shared page can keep them.
  return { ...stripLeaderViewIds(pack), openReqRows: pack.openReqRows, pipelineView: pack.pipelineView, pipelineStages: pack.pipelineStages };
}

/** Names for the ids the rows reference, from the scrubbed user rows. */
export function livePeople(live: LiveLeaderData): Record<string, string> {
  const people: Record<string, string> = {};
  for (const user of live.users) if (typeof user.user_id === 'string' && typeof user.name === 'string') people[user.user_id] = user.name;
  return people;
}
