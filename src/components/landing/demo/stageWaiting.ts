/**
 * "View full stage details" on the landing: the people in a stage now, when
 * each arrived there and how long they have waited, longest first. The
 * Open req status rows and the role page open the same rows.
 */
import { evidenceRowOf, evidenceSection, type EvidenceLookup } from '../../../productivity-dashboard/services/evidenceRows';
import type { ApplicationJourney, StageEvidence } from '../../../productivity-dashboard/services/openReqPipelineEvidence';
import type { EvidenceRequest, EvidenceSectionSpec } from '../../../productivity-dashboard/types/evidence';

/** One section of the people waiting in a stage, with the days each has waited. */
export function waitingSection(key: string, label: string, journeys: ApplicationJourney[], lookup: EvidenceLookup): EvidenceSectionSpec {
  return {
    ...evidenceSection(key, label, journeys.map(journey => ({
      ...evidenceRowOf(journey.candidate, lookup, { at: journey.stageEnteredAt, stage: label }),
      measure: { value: journey.ageDays, text: journey.ageDays === null ? 'N/A' : `${journey.ageDays}d` },
    })), 'In stage since'),
    measureHeader: 'Days waiting',
  };
}

/** The drawer for one stage of one role. */
export function stageWaitingRequest(stage: StageEvidence, roleTitle: string, lookup: EvidenceLookup): EvidenceRequest {
  return {
    title: `${stage.label} · ${stage.current.length.toLocaleString()} waiting`,
    subtitle: roleTitle,
    description: `Applications in ${stage.label} for ${roleTitle} now, longest wait first.`,
    sections: [waitingSection(String(stage.key), stage.label, stage.current, lookup)],
  };
}
