/**
 * Accepting a rebalance move writes the work into the action queue, under the
 * dataset id the queue reads. Reject or Defer after an Accept dismisses it.
 */
import {
  buildRebalanceActions,
  createRebalanceActions,
  dismissRebalanceActions,
  rebalanceActionIds,
} from '../rebalanceActionService';
import { generateUnifiedActionQueue, getOpenActions, loadActionStates, saveActionState } from '../actionQueueService';
import type { RebalanceRecommendation } from '../../types/capacityTypes';

const DS = 'dataset_1700000000000';
const HM = { id: 'hm-9', name: 'Hana Moore' };

const rec: RebalanceRecommendation = {
  reqId: 'req-1',
  reqTitle: 'Senior Backend Engineer',
  fromRecruiterId: 'rec-a',
  fromRecruiterName: 'Alice Chen',
  fromUtilization: 1.3,
  toRecruiterId: 'rec-b',
  toRecruiterName: 'Bob Kim',
  toUtilization: 0.6,
  rationale: 'Alice is over capacity; Bob has room',
  fitScoreImprovement: null,
  demandImpact: 6,
  rank: 1,
};

/** The queue as the Command Center builds it for this dataset id. */
const queue = (datasetId = DS) =>
  generateUnifiedActionQueue({ hmActions: [], explanations: new Map(), requisitions: [], users: [], datasetId });

beforeEach(() => localStorage.clear());

describe('rebalance actions on Accept', () => {
  it('builds a TA Ops reassignment and an HM notification for the move', () => {
    const [reassign, notify] = buildRebalanceActions(rec, HM, new Date('2026-10-19T12:00:00Z'));
    expect(reassign).toMatchObject({
      owner_type: 'TA_OPS',
      action_type: 'REASSIGN_REQ',
      req_id: 'req-1',
      status: 'OPEN',
      title: 'Move Senior Backend Engineer from Alice Chen to Bob Kim',
    });
    expect(notify).toMatchObject({
      owner_type: 'HIRING_MANAGER',
      owner_id: 'hm-9',
      owner_name: 'Hana Moore',
      action_type: 'NOTIFY_HM_REASSIGN',
      req_id: 'req-1',
      status: 'OPEN',
    });
    expect(notify.title).toContain('Bob Kim');
    expect(reassign.action_id).not.toBe(notify.action_id);
    // P1: due in 3 days, the queue's rule for every P1 (dueInDaysForPriority).
    expect(reassign.due_date.toISOString()).toBe('2026-10-22T12:00:00.000Z');
  });

  it('puts both items in the unified queue under the same dataset id', () => {
    createRebalanceActions(DS, rec, HM);
    const open = getOpenActions(queue());
    expect(open.map(a => a.action_type).sort()).toEqual(['NOTIFY_HM_REASSIGN', 'REASSIGN_REQ']);
    // Another dataset's queue is untouched.
    expect(queue('dataset_other')).toEqual([]);
  });

  it('accepting twice creates nothing new', () => {
    createRebalanceActions(DS, rec, HM);
    createRebalanceActions(DS, rec, HM);
    expect(queue()).toHaveLength(2);
  });

  it('notifies nobody when the req has no hiring manager', () => {
    createRebalanceActions(DS, rec, null);
    expect(queue().map(a => a.action_type)).toEqual(['REASSIGN_REQ']);
  });

  it('carries no candidate data', () => {
    const json = JSON.stringify(buildRebalanceActions(rec, HM));
    expect(json).not.toMatch(/candidate_id|application_id|email/i);
  });
});

describe('Reject or Defer after an Accept', () => {
  it('dismisses the open items without deleting them', () => {
    createRebalanceActions(DS, rec, HM);
    dismissRebalanceActions(DS, rec, HM.id);
    const all = queue();
    expect(all).toHaveLength(2);
    expect(all.every(a => a.status === 'DISMISSED')).toBe(true);
    expect(getOpenActions(all)).toEqual([]);
  });

  it('leaves finished items finished', () => {
    createRebalanceActions(DS, rec, HM);
    const ids = rebalanceActionIds(rec.reqId, HM.id);
    saveActionState(DS, ids.reassign, 'DONE');
    dismissRebalanceActions(DS, rec, HM.id);
    const byType = Object.fromEntries(queue().map(a => [a.action_type, a.status]));
    expect(byType).toEqual({ REASSIGN_REQ: 'DONE', NOTIFY_HM_REASSIGN: 'DISMISSED' });
  });

  it('writes nothing when no Accept came first', () => {
    dismissRebalanceActions(DS, rec, HM.id);
    expect(loadActionStates(DS)).toBeNull();
    expect(queue()).toEqual([]);
  });

  it('accepting again after a Reject opens the items again, once', () => {
    createRebalanceActions(DS, rec, HM);
    dismissRebalanceActions(DS, rec, HM.id);
    createRebalanceActions(DS, rec, HM);
    const all = queue();
    expect(all).toHaveLength(2);
    expect(all.every(a => a.status === 'OPEN')).toBe(true);
  });

  it('a different move of the same req replaces the stale item rather than keeping the old names', () => {
    createRebalanceActions(DS, rec, HM);
    createRebalanceActions(DS, { ...rec, toRecruiterId: 'rec-c', toRecruiterName: 'Cy Park' }, HM);
    const reassign = queue().find(a => a.action_type === 'REASSIGN_REQ')!;
    expect(reassign.title).toContain('Cy Park');
    expect(queue()).toHaveLength(2);
  });

  it('rejecting a different move of the same req leaves the accepted move\'s items open', () => {
    createRebalanceActions(DS, rec, HM);
    dismissRebalanceActions(DS, { ...rec, toRecruiterId: 'rec-c', toRecruiterName: 'Cy Park' }, HM.id);
    expect(queue().every(a => a.status === 'OPEN')).toBe(true);
  });
});
