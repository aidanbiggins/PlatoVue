/**
 * The Command Center's action queue from one organization's rows, for the
 * browser and the server alike (item 3, slice 2). The metrics Worker runs
 * `actionQueueInputs` where it always ran these steps (the HM interview
 * digest, the HM fact tables, the pending HM actions and pace), so the main
 * thread's budget is unchanged; the server bundle runs `actionQueueFromRows`,
 * which adds the queue itself in server mode: no manual actions, and done
 * states passed in, never read from browser storage.
 *
 * Pure: no React, no network, no clock of its own (`asOf` is passed in). The
 * server calls it under `withTimezone` so day counts fall on the
 * organization's dates.
 *
 * Action titles, steps and reasons are fixed wording with counts; candidates
 * appear only as ids (application_id, candidate_ids), which the fact pack
 * never copies out.
 */

import type { Candidate, Event, Requisition, User } from '../productivity-dashboard/types/entities';
import type { DashboardConfig } from '../productivity-dashboard/types/config';
import type { ActionItem, ActionStatus } from '../productivity-dashboard/types/actionTypes';
import type { HMFactTables, HMInterviewDigest, HMPendingAction } from '../productivity-dashboard/types/hmTypes';
import { buildHMFactTables, hmInterviewDigestOf } from '../productivity-dashboard/services/hmFactTables';
import { hmInterviewSourceOf, sittingRulesOf, type HMInterviewSource } from '../productivity-dashboard/services/hmHeldInterviews';
import { calculatePendingActions } from '../productivity-dashboard/services/hmMetricsEngine';
import { DEFAULT_HM_RULES } from '../productivity-dashboard/config/hmRules';
import { measurePace, paceActions, type PaceReport } from '../productivity-dashboard/services/paceService';
import { generateUnifiedActionQueue } from '../productivity-dashboard/services/actionQueueService';
import { reqsInDimensionScope, reqsOwnedBySelected, type CommandCenterScopeFilters } from '../productivity-dashboard/services/commandCenterScope';

/** The rows the queue reads: prepareOrgRows' output, or the Worker's run rows. */
export interface ActionQueueRows {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  config: DashboardConfig;
  /** The kits ever booked (prepareOrgRows); absent, the rows' own events are asked. */
  bookedKits?: ReadonlySet<string>;
}

export interface ActionQueueInputOptions {
  /** The run's interview classification (the metrics Worker's interview context). Absent, the held rule over these rows. */
  classification?: HMInterviewSource | null;
  /** The kits ever booked, when the caller holds them apart from the rows (the Worker's context or store). */
  bookedKits?: ReadonlySet<string>;
}

/** What the queue is built from; the Worker also posts the digest, the tables' rollups and pace. */
export interface ActionQueueInputs {
  /** The HM interviews held, digested once; absent when digesting failed (the tables then classify for themselves). */
  hmInterviewDigest?: HMInterviewDigest;
  factTables: HMFactTables;
  pendingActions: HMPendingAction[];
  /** Who waits past pace; absent when measuring failed. */
  pace?: PaceReport;
}

/**
 * The heavy steps, as the metrics Worker has always run them: the HM
 * interview digest from the run's classification (the org's held rule beside
 * it), the HM fact tables, the pending HM actions and pace. A digest or pace
 * failure leaves that part out; the rest still comes back.
 */
export function actionQueueInputs(rows: ActionQueueRows, asOf: Date, options: ActionQueueInputOptions = {}): ActionQueueInputs {
  const { requisitions, candidates, events, users, config } = rows;
  const classification = options.classification ?? null;
  const rules = sittingRulesOf(config, options.bookedKits ?? rows.bookedKits);

  let hmInterviewDigest: HMInterviewDigest | undefined;
  try {
    hmInterviewDigest = hmInterviewDigestOf(hmInterviewSourceOf(classification, events, candidates, asOf, rules));
  } catch (err) {
    console.error('[Action queue] HM interview digest failed:', err instanceof Error ? err.message : err);
  }

  const factTables = buildHMFactTables(
    requisitions, candidates, events, users, config.stageMapping, asOf,
    events, events,
    { digest: hmInterviewDigest, classification, rules }
  );
  const pendingActions = calculatePendingActions(factTables, users, DEFAULT_HM_RULES);

  let pace: PaceReport | undefined;
  try {
    pace = measurePace({ requisitions, candidates, events, config, now: asOf });
  } catch (err) {
    console.error('[Action queue] pace failed:', err instanceof Error ? err.message : err);
  }

  return { ...(hmInterviewDigest ? { hmInterviewDigest } : {}), factTables, pendingActions, ...(pace ? { pace } : {}) };
}

/**
 * The unified queue from its inputs in server mode, composed as the Command
 * Center composes it (useCommandCenterData): HM actions, then pace actions for
 * people no HM action already covers, deduplicated and sorted. No manual
 * actions; `states` (action id to status) replaces the browser's stored states.
 */
export function actionQueueFromInputs(
  inputs: Pick<ActionQueueInputs, 'pendingActions' | 'pace'>,
  rows: Pick<ActionQueueRows, 'requisitions' | 'users'>,
  asOf: Date,
  states: Readonly<Record<string, ActionStatus>> = {}
): ActionItem[] {
  const covered = new Set(inputs.pendingActions.map(a => a.candidateId).filter((id): id is string => !!id));
  return generateUnifiedActionQueue({
    hmActions: inputs.pendingActions,
    explanations: new Map(),
    requisitions: rows.requisitions,
    users: rows.users,
    datasetId: 'server',
    includeManualActions: false,
    paceActions: paceActions(inputs.pace, rows.requisitions, rows.users, covered),
    states,
    now: asOf,
  });
}

/** The organization's whole action queue from its prepared rows, at one clock. */
export function actionQueueFromRows(
  prepared: ActionQueueRows,
  asOf: Date,
  states?: Readonly<Record<string, ActionStatus>>
): ActionItem[] {
  return actionQueueFromInputs(actionQueueInputs(prepared, asOf), prepared, asOf, states);
}

/**
 * The actions on requisitions inside the filters, as the Command Center cuts
 * them: every dimension filter, then the recruiter filter on the req's owner.
 * An action with no req stays. Date ranges do not apply (the queue is today's).
 */
export function actionsInScope(actions: ActionItem[], requisitions: Requisition[], filters: CommandCenterScopeFilters): ActionItem[] {
  const inScope = new Set(reqsOwnedBySelected(reqsInDimensionScope(requisitions, filters), filters.recruiterIds).map(r => r.req_id));
  return actions.filter(a => !a.req_id || inScope.has(a.req_id));
}
