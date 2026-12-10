// Scorecards on candidates in play, by the stage they are in now: the votes
// the Open Req build already holds per application (journey.votes: each
// reviewer's latest yes or no at each interview stage so far; strong yes is a
// yes, definitely not a no, no decision is not a vote; roleInterviewsService
// voteOf folds them the same way). Nothing here reads the store: it walks the
// rows a page already scoped and the build's own per-role evidence.
//
// The rows are read as the phone brief reads them (services/phoneBriefService):
// review queues and paused roles are left out, and only applications still in
// play (stage.current) count. journey.votes carries no stage of its own, so the
// grouping is the stage the application is in now, never the stage a card was
// filed at.

import { CanonicalStage, type Candidate } from '../../../types/entities';
import type { DashboardConfig } from '../../../types/config';
import type { OpenReqRow } from '../../../services/openReqStatusService';
import type { ReqPipelineEvidence } from '../../../services/openReqPipelineEvidence';
import { PIPELINE_STAGES, type PipelineStage } from '../../../services/openReqStageVisibility';
import { isReviewQueue } from '../../../services/requisitionPurpose';

/** The interview stages a candidate can stand at with scorecards filed, in pipeline order. */
export const SCORECARD_STAGES: readonly PipelineStage[] = [
  CanonicalStage.SCREEN,
  CanonicalStage.HM_SCREEN,
  CanonicalStage.ONSITE,
  CanonicalStage.FINAL,
  CanonicalStage.OFFER,
];

const STAGE_LABEL = new Map<PipelineStage, string>(PIPELINE_STAGES.map(stage => [stage.key, stage.label]));

/** One application behind a figure: its yes and no cards, and when it entered the stage it is in (null when unknown). */
export interface ScorecardApplication {
  candidate: Candidate;
  yes: number;
  no: number;
  enteredAt: Date | null;
}

export interface StageVotes {
  stage: PipelineStage;
  label: string;
  /** Recorded yes cards on the applications at this stage now. */
  yes: number;
  /** Recorded no cards on them. */
  no: number;
  /** The applications with at least one yes or no card: the rows behind the figure. */
  applications: ScorecardApplication[];
}

/** yes ÷ (yes + no); null when no card says either. */
export function yesShare(votes: Pick<StageVotes, 'yes' | 'no'>): number | null {
  const cards = votes.yes + votes.no;
  return cards > 0 ? votes.yes / cards : null;
}

/** Votes on the applications in play on these roles, one entry per scorecard stage, in pipeline order. */
export function votesByCurrentStage(
  rows: readonly OpenReqRow[],
  evidenceFor: (row: OpenReqRow) => ReqPipelineEvidence,
  config: DashboardConfig,
): StageVotes[] {
  const byStage = new Map<PipelineStage, StageVotes>(SCORECARD_STAGES.map(stage => [stage, {
    stage, label: STAGE_LABEL.get(stage) ?? String(stage), yes: 0, no: 0, applications: [],
  }]));
  for (const row of rows) {
    if (isReviewQueue(row.req.req_id, config) || row.condition === 'Paused') continue;
    for (const stage of evidenceFor(row).stages) {
      const entry = byStage.get(stage.key);
      if (!entry) continue;
      for (const journey of stage.current) {
        const yes = journey.votes?.yes ?? 0;
        const no = journey.votes?.no ?? 0;
        if (yes + no === 0) continue;
        entry.yes += yes;
        entry.no += no;
        entry.applications.push({ candidate: journey.candidate, yes, no, enteredAt: journey.stageEnteredAt ?? null });
      }
    }
  }
  return SCORECARD_STAGES.map(stage => byStage.get(stage)!);
}
