/**
 * prepareOrgRows — the dashboard's ingest and data boundary, for a server.
 *
 * The browser takes an organization's raw table rows through these steps
 * before anything counts them (services/ingestPipeline.ts, then the
 * provider in hooks/useDashboardContext.tsx):
 *
 *   transformRawData              ISO strings to Dates, jsonb metadata to metadata_json
 *   runEnrichmentPipeline         attribution, hire classification, source normalization
 *   withoutRemovedApplications    applications deleted in the ATS leave with their events
 *   withoutUndoneOffers           a move into Offer, moved back with no offer ever sent, reaches no stage
 *   bookedKitsOf                  the kits ever booked, asked here (review queues still in), as the provider does
 *   withoutReviewQueues           requisitions the org marked as review queues leave with theirs
 *   applySourceFilter             the candidate-channel master filter (none by default)
 *
 * with the stored config merged over the defaults section by section
 * (liveConfig), so a stored null never blanks a section the app would fill.
 *
 * This is that sequence, in that order, as one function: the benchmark job
 * and the MCP pack builder both call it, so there is exactly one boundary on
 * the server to keep in step with the browser's. The browser path itself is
 * untouched; the parity harness (src/shared/__tests__/orgRowsParity.test.ts)
 * asserts the two agree.
 */

import type { DashboardConfig } from '../productivity-dashboard/types/config';
import type { Candidate, Event, Requisition, User } from '../productivity-dashboard/types/entities';
import { transformRawData } from '../productivity-dashboard/services/rowTransform';
import { withoutRemovedApplications } from '../productivity-dashboard/services/removedInAts';
import { withoutUndoneOffers } from '../productivity-dashboard/services/undoneOffers';
import { reviewQueueIds, withoutReviewQueues } from '../productivity-dashboard/services/requisitionPurpose';
import { applySourceFilter } from '../productivity-dashboard/services/sourceFilter';
import { bookedKitsOf } from '../productivity-dashboard/services/interviewCalendarService';
import { runEnrichmentPipeline } from '../productivity-dashboard/services/enrichment';
import { liveConfig } from '../productivity-dashboard/services/liveLeaderView';
import type { RawOrgRows } from './orgRowsLoader';

export interface PreparedOrgRows {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  config: DashboardConfig;
  /**
   * The interview kits ever booked (the never-booked rule's set), asked of the
   * rows before review queues leave, as the browser asks presentDataStore:
   * a kit booked only on a review queue is still booked. Absent on rows read
   * back from a stored snapshot; readers then ask the rows they have.
   */
  bookedKits?: ReadonlySet<string>;
}

export interface PrepareOptions {
  /** The source master filter's selected channels; none by default. */
  sources?: string[];
}

/** The provider's boundary over enriched rows: removed applications, undone offers, then review queues, then the source filter. */
export function applyDataBoundary<T extends { requisitions: Requisition[]; candidates: Candidate[]; events: Event[] }>(rows: T, config: DashboardConfig, sources?: string[]): T & { bookedKits: ReadonlySet<string> } {
  const present = withoutUndoneOffers(withoutRemovedApplications(rows));
  const bookedKits = bookedKitsOf(present.events);
  const hiring = withoutReviewQueues(present, reviewQueueIds(config));
  return { ...applySourceFilter(hiring, sources), bookedKits };
}

export function prepareOrgRows(raw: RawOrgRows, storedConfig: Partial<DashboardConfig> | null, options: PrepareOptions = {}): PreparedOrgRows {
  const config = liveConfig(storedConfig);
  const typed = transformRawData(raw.requisitions, raw.candidates, raw.events, raw.users);
  const enriched = runEnrichmentPipeline({ requisitions: typed.requisitions, candidates: typed.candidates, events: typed.events, users: typed.users });
  // Enrichment does not rewrite events (ingestPipeline keeps the transformed list).
  const bounded = applyDataBoundary({ requisitions: enriched.requisitions, candidates: enriched.candidates, events: typed.events }, config, options.sources);
  return { ...bounded, users: enriched.users, config };
}
