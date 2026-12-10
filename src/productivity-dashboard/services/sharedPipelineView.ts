/**
 * sharedPipelineView — the coloured pipeline cells, as numbers a link can carry.
 *
 * The Open Req Status table colours each stage by its own signal (stale, or a
 * stage gap: pipelineStageSignal), badges the role's coverage health, and
 * prints the pass-through rate under each stage (actual against the SLA
 * target, else the historical estimate) with the next-stage yield. All of that comes
 * from `ReqPipelineEvidence`, which holds candidate journeys — people. This
 * reduces it to the numbers and labels the cells actually draw, so a
 * login-free link shows the same picture without carrying anybody.
 *
 * Computed once where the evidence lives: in the app when a snapshot is
 * stored, and on the reader's side for a live link, from the same builder.
 */

import type { OpenReqRow } from './openReqStatusService';
import { stageVolumeSentence } from './openReqPipelineExplain';
import { pipelineStageSignal, pipelineTransitionOutlook, pipelineTransitionRate, type ReqPipelineEvidence } from './openReqPipelineEvidence';
import { openReqPipelineHealth, pipelineNotAssessed, type PipelineHealth } from './openReqPipelineHealth';

export type PipelineTone = PipelineHealth['tone'];

/** One stage box and the pass-through line under it. */
export interface SharedStageCell {
  key: string;
  label: string;
  /** Applications in the stage now, and everyone who ever reached it ("—" for unmapped). */
  current: number;
  everLabel: string;
  stale: number;
  scheduled: number;
  /** Colour of the box: the stage's own volume health, as in the app (pipelineStageSignal). */
  tone: PipelineTone;
  /** A later stage alone is enough: this stage is done building pipeline. */
  covered: boolean;
  /** The first empty stage with under one person expected from the stage before. */
  gap: boolean;
  /** Why the box has its colour, in one sentence (stageVolumeSentence); null when it says nothing about volume. */
  note: string | null;
  /** Pass-through rate to the next stage: the printed rate, whether it is an estimate, and how it reads against the SLA. */
  ptr: { label: string; expected: boolean; tone: PipelineTone; comparison: string; destination: string } | null;
  /** Candidates expected to reach the next stage from the ones here now. */
  yieldLabel: string | null;
}

/** Everything the shared table draws for one requisition's pipeline. */
export interface SharedPipelineCells {
  stages: SharedStageCell[];
  health: PipelineHealth;
  /** Applications in stages the workspace hides, shown as a footnote. */
  unmapped: number;
}

export type SharedPipelineView = Record<string, SharedPipelineCells>;

/**
 * Reduce each row's evidence to its cells. `evidenceFor` is the function
 * `buildOpenReqPipelineEvidence` returns; rows outside it are skipped rather
 * than guessed.
 */
export function buildSharedPipelineView(
  rows: OpenReqRow[],
  evidenceFor: (row: OpenReqRow) => ReqPipelineEvidence,
  isReviewQueue: (reqId: string) => boolean = () => false,
): SharedPipelineView {
  const view: SharedPipelineView = {};
  for (const row of rows) {
    let evidence: ReqPipelineEvidence;
    try {
      evidence = evidenceFor(row);
    } catch {
      continue;
    }
    if (!evidence) continue;
    const health = isReviewQueue(row.req.req_id)
      ? { tone: 'neutral' as const, label: 'Talent pool', detail: 'A review queue, not a hiring role.' }
      : openReqPipelineHealth(evidence.projection, row.remaining, row.condition === 'Paused');
    const visible = evidence.stages.filter(stage => !evidence.visibleStageKeys || evidence.visibleStageKeys.includes(stage.key));
    const hidden = evidence.visibleStageKeys && !evidence.visibleStageKeys.includes('Other')
      ? evidence.stages.find(stage => stage.key === 'Other')
      : undefined;
    // Paused roles and roles with nothing to fill get no gaps (pipelineStageSignal).
    const assessGaps = !pipelineNotAssessed(row.remaining, row.condition === 'Paused');
    view[row.req.req_id] = {
      health,
      unmapped: hidden?.current.length ?? 0,
      stages: visible.map((stage, index) => {
        const outlook = pipelineTransitionOutlook(stage);
        const rate = pipelineTransitionRate(stage);
        return {
          key: stage.key,
          label: stage.label,
          current: stage.current.length,
          everLabel: stage.key === 'Other' ? '—' : stage.ever.length.toLocaleString(),
          stale: stage.stale.length,
          scheduled: stage.scheduled,
          // The app colours each box by its stage's volume health, covered once a later stage alone is enough.
          ...(() => {
            const signal = pipelineStageSignal(visible, index, assessGaps);
            return { tone: signal.tone, covered: !!signal.covered, gap: !!signal.gap, note: stageVolumeSentence(stage, signal) };
          })(),
          ptr: stage.transition
            ? { label: rate.label, expected: rate.expected, tone: outlook.tone, comparison: outlook.comparison, destination: stage.transition.destination }
            : null,
          yieldLabel: stage.transition && stage.current.length > 0 ? (outlook.expected === null ? '—' : `≈${outlook.label}`) : null,
        };
      }),
    };
  }
  return view;
}
