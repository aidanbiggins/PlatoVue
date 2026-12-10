// Scorecards by the stage candidates are in now: the build's own per-application
// votes, summed over the roles given, read the way the phone brief reads them.

import { CanonicalStage, type Candidate, type Requisition } from '../../../../types/entities';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { OpenReqRow } from '../../../../services/openReqStatusService';
import type { ApplicationJourney, ReqPipelineEvidence, StageEvidence } from '../../../../services/openReqPipelineEvidence';
import { SCORECARD_STAGES, votesByCurrentStage, yesShare } from '../scorecardVotes';

const journey = (id: string, votes?: { yes: number; no: number }, enteredAt: Date | null = null): ApplicationJourney => ({
  candidate: { candidate_id: id, req_id: 'R' } as Candidate,
  votes,
  stageEnteredAt: enteredAt,
} as unknown as ApplicationJourney);

const row = (reqId: string, condition: OpenReqRow['condition'] = 'No detected issues'): OpenReqRow => ({
  req: { req_id: reqId } as Requisition,
  condition,
} as unknown as OpenReqRow);

const stage = (key: StageEvidence['key'], current: ApplicationJourney[]): StageEvidence => ({ key, label: String(key), current } as unknown as StageEvidence);

describe('votesByCurrentStage', () => {
  it('sums the yes and no cards of applications in play, by the stage they are in now', () => {
    const entered = new Date('2026-10-20T00:00:00Z');
    const evidence = new Map<string, ReqPipelineEvidence>([
      ['R1', { stages: [
        stage(CanonicalStage.HM_SCREEN, [journey('a', { yes: 2, no: 1 }, entered), journey('b', { yes: 0, no: 0 }), journey('c')]),
        stage(CanonicalStage.ONSITE, [journey('d', { yes: 3, no: 0 })]),
        stage('Other', [journey('e', { yes: 5, no: 0 })]),
      ] } as ReqPipelineEvidence],
      ['R2', { stages: [stage(CanonicalStage.HM_SCREEN, [journey('f', { yes: 0, no: 2 })])] } as ReqPipelineEvidence],
    ]);
    const result = votesByCurrentStage([row('R1'), row('R2')], r => evidence.get(r.req.req_id)!, DEFAULT_CONFIG);

    expect(result.map(v => v.stage)).toEqual([...SCORECARD_STAGES]);
    const hm = result.find(v => v.stage === CanonicalStage.HM_SCREEN)!;
    expect(hm).toMatchObject({ label: 'HM screen', yes: 2, no: 3 });
    // Only applications with a yes or no card are behind the figure.
    expect(hm.applications.map(a => a.candidate.candidate_id)).toEqual(['a', 'f']);
    expect(hm.applications[0]).toMatchObject({ yes: 2, no: 1, enteredAt: entered });
    expect(yesShare(hm)).toBeCloseTo(0.4);
    expect(result.find(v => v.stage === CanonicalStage.ONSITE)).toMatchObject({ yes: 3, no: 0 });
    // Unmapped stages are not an interview stage.
    expect(result.reduce((sum, v) => sum + v.yes, 0)).toBe(5);
  });

  it('leaves out paused roles and review queues, as the brief does', () => {
    const config = { ...DEFAULT_CONFIG, requisitionPurposes: { RQ: 'review_queue' } } as unknown as typeof DEFAULT_CONFIG;
    const evidenceFor = () => ({ stages: [stage(CanonicalStage.ONSITE, [journey('x', { yes: 1, no: 0 })])] } as ReqPipelineEvidence);
    const paused = votesByCurrentStage([row('P', 'Paused'), row('RQ')], evidenceFor, config);
    expect(paused.every(v => v.yes + v.no === 0)).toBe(true);
    const live = votesByCurrentStage([row('L')], evidenceFor, config);
    expect(live.find(v => v.stage === CanonicalStage.ONSITE)!.yes).toBe(1);
  });

  it('has no share when no card says yes or no', () => {
    expect(yesShare({ yes: 0, no: 0 })).toBeNull();
    expect(yesShare({ yes: 3, no: 1 })).toBe(0.75);
  });
});
