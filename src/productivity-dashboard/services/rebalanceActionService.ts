/**
 * Rebalance Action Service
 *
 * Accepting a rebalance move on Capacity is two records: the decision (see
 * rebalanceDecisionService) and the work it asks for, which has to appear in
 * the Unified Action Queue or nobody does it. This is the second half.
 *
 * Accept writes two ActionItems into the manual-actions store the queue reads
 * (`generateUnifiedActionQueue` loads `platovue_manual_actions_<datasetId>`):
 *   - REASSIGN_REQ        owner TA Ops   move req X from recruiter A to B
 *   - NOTIFY_HM_REASSIGN  owner the HM   tell them who their new recruiter is
 * The ids are deterministic (`generateActionId`), so accepting twice creates
 * nothing new. Reject or Defer after an Accept dismisses what is still open
 * (it is not deleted, so the queue keeps the history); finished items stay done.
 *
 * `datasetId` must be the id the queue is built under (useCommandCenterData).
 */

import type { ActionItem } from '../types/actionTypes';
import { generateActionId } from '../types/actionTypes';
import type { RebalanceRecommendation } from '../types/capacityTypes';
import {
  dueInDaysForPriority,
  loadActionStates,
  loadManualActions,
  removeManualAction,
  saveActionState,
  saveManualActions,
} from './actionQueueService';

/** Both items are P1, so they are due when the queue's rule says a P1 is (dueInDaysForPriority). */
const REBALANCE_ACTION_DUE_DAYS = dueInDaysForPriority('P1');

const TA_OPS_OWNER_ID = 'ta_ops_team';

/** The hiring manager of the req being moved; null when the req names none. */
export interface RebalanceActionHM {
  id: string;
  name: string;
}

export function rebalanceActionIds(reqId: string, hmId: string | null): { reassign: string; notify: string | null } {
  return {
    reassign: generateActionId('TA_OPS', TA_OPS_OWNER_ID, reqId, 'REASSIGN_REQ'),
    notify: hmId ? generateActionId('HIRING_MANAGER', hmId, reqId, 'NOTIFY_HM_REASSIGN') : null,
  };
}

/** The action items for one accepted move. No HM on the req means nobody to notify, so one item. */
export function buildRebalanceActions(
  rec: RebalanceRecommendation,
  hm: RebalanceActionHM | null,
  now: Date = new Date()
): ActionItem[] {
  const due_date = new Date(now.getTime() + REBALANCE_ACTION_DUE_DAYS * 86_400_000);
  const ids = rebalanceActionIds(rec.reqId, hm?.id ?? null);
  const evidence = {
    kpi_key: 'capacity.utilization',
    explain_provider_key: 'capacity_rebalancer',
    short_reason: rec.rationale,
  };

  const actions: ActionItem[] = [{
    action_id: ids.reassign,
    owner_type: 'TA_OPS',
    owner_id: TA_OPS_OWNER_ID,
    owner_name: 'TA Ops',
    req_id: rec.reqId,
    req_title: rec.reqTitle,
    action_type: 'REASSIGN_REQ',
    title: `Move ${rec.reqTitle} from ${rec.fromRecruiterName} to ${rec.toRecruiterName}`,
    priority: 'P1',
    due_in_days: REBALANCE_ACTION_DUE_DAYS,
    due_date,
    evidence,
    recommended_steps: [
      'Change the recruiter on the req in your ATS',
      `Brief ${rec.toRecruiterName} on the pipeline and open candidates`,
      `Ask ${rec.fromRecruiterName} to hand over notes`,
    ],
    created_at: now,
    status: 'OPEN',
  }];

  if (hm && ids.notify) {
    actions.push({
      action_id: ids.notify,
      owner_type: 'HIRING_MANAGER',
      owner_id: hm.id,
      owner_name: hm.name,
      req_id: rec.reqId,
      req_title: rec.reqTitle,
      action_type: 'NOTIFY_HM_REASSIGN',
      title: `New recruiter on ${rec.reqTitle}: ${rec.toRecruiterName} takes over from ${rec.fromRecruiterName}`,
      priority: 'P1',
      due_in_days: REBALANCE_ACTION_DUE_DAYS,
      due_date,
      evidence,
      recommended_steps: [
        `Meet ${rec.toRecruiterName} to go over the role and what you are looking for`,
        'Tell them who on your team interviews and how fast you can give feedback',
      ],
      created_at: now,
      status: 'OPEN',
    });
  }

  return actions;
}

/**
 * Accept: write the items into the queue's manual-actions store. Existing
 * items are kept as they are (same ids); an item the queue shows as dismissed
 * (a prior Reject or Defer) opens again, and a finished one stays finished.
 */
export function createRebalanceActions(
  datasetId: string,
  rec: RebalanceRecommendation,
  hm: RebalanceActionHM | null,
  now: Date = new Date()
): ActionItem[] {
  const actions = buildRebalanceActions(rec, hm, now);
  const states = loadActionStates(datasetId)?.actions ?? {};
  const written = new Map(loadManualActions(datasetId).map(a => [a.action_id, a]));
  for (const action of actions) {
    const status = states[action.action_id]?.status;
    // An unfinished item for a different move of the same req (other recruiter) is replaced, not kept stale.
    const previous = written.get(action.action_id);
    if (status !== 'DONE' && previous && previous.title !== action.title) {
      removeManualAction(datasetId, action.action_id);
    }
  }
  saveManualActions(datasetId, actions);
  for (const action of actions) {
    if (states[action.action_id]?.status === 'DISMISSED') saveActionState(datasetId, action.action_id, 'OPEN');
  }
  return actions;
}

/**
 * Reject or Defer: dismiss the items an earlier Accept created for this same
 * move (same req, same from and to recruiters), if they are still open.
 * Rejecting a different move of the req (say A to C after A to B was accepted)
 * leaves the accepted work alone. Nothing is created, and nothing that was
 * never written is touched.
 */
export function dismissRebalanceActions(
  datasetId: string,
  rec: RebalanceRecommendation,
  hmId: string | null
): void {
  const ids = rebalanceActionIds(rec.reqId, hmId);
  const written = new Map(loadManualActions(datasetId).map(a => [a.action_id, a]));
  const states = loadActionStates(datasetId)?.actions ?? {};
  const forThisMove = buildRebalanceActions(rec, hmId ? { id: hmId, name: '' } : null);
  for (const id of [ids.reassign, ids.notify]) {
    if (!id) continue;
    const stored = written.get(id);
    // Same action id and same title: the title names the recruiters, so it is the same move.
    if (!stored || stored.title !== forThisMove.find(a => a.action_id === id)?.title) continue;
    if (states[id]?.status === 'DONE' || states[id]?.status === 'DISMISSED') continue;
    saveActionState(datasetId, id, 'DISMISSED');
  }
}
