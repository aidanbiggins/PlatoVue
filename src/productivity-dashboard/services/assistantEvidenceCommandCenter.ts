/**
 * The Command Center pack's evidence: its scoreboard rows (on_track.kpis[])
 * open what the Health tiles open, the overview's outcome ids through the same
 * drawer builders (outcomeEvidence). Every other figure on this pack says it
 * has no rows of its own.
 */

import type { OutcomeIds } from '../types/metrics';
import { pathSegments, readPath, withValueSuffix, type AssistantEvidence, type EvidenceResolution } from './assistantEvidence';
import { acceptRateEvidence, offersEvidence, timeToFillEvidence, type OutcomeEvidenceContext } from './outcomeEvidence';

export interface CommandCenterEvidenceInput {
  /** The page pack's `data` (key paths are relative to it). */
  data: unknown;
  /** The ids the overview left beside its outcome numbers (the ones the Health tiles open). */
  outcomeIds: OutcomeIds | undefined;
  ctx: OutcomeEvidenceContext;
}

const NO_ROWS = 'This Command Center figure is a target, a status or a score, not a count of people. The tile on the page opens the rows where there are some.';
const GAP = 'This is the gap between open seats and the pipeline that can fill them. It is a comparison of two counts, not a list of people.';
const NOT_LOADED = 'The rows behind the overview numbers are not loaded. Reload the page to open them.';

const none = (reason: string): EvidenceResolution => ({ kind: 'none', reason });

export function createCommandCenterEvidence(input: CommandCenterEvidenceInput): AssistantEvidence {
  const { data, outcomeIds, ctx } = input;
  const forValue = (rawPath: string): EvidenceResolution => {
    const segments = pathSegments(withValueSuffix(data, rawPath));
    const isKpiField = segments[0] === 'on_track' && segments[1] === 'kpis' && /^\d+$/.test(segments[2] ?? '') && segments.length === 4;
    if (!isKpiField) return none(NO_ROWS);
    const field = segments[3];
    if (field !== 'value' && field !== 'n' && field !== 'numerator' && field !== 'denominator') return none(NO_ROWS);
    const id = readPath(data, `on_track.kpis.${segments[2]}.id`);
    if (!outcomeIds) return none(NOT_LOADED);
    switch (id) {
      case 'median_ttf':
        return { kind: 'rows', open: () => ({ kind: 'opened', request: timeToFillEvidence(outcomeIds, ctx, 'Median time to fill (TTF)'), count: outcomeIds.timeToFillMeasuredIds.length }) };
      case 'accept_rate':
        return { kind: 'rows', open: () => ({ kind: 'opened', request: acceptRateEvidence(outcomeIds, ctx), count: outcomeIds.acceptedOfferIds.length + outcomeIds.declinedOfferIds.length }) };
      case 'offers':
        return { kind: 'rows', open: () => ({ kind: 'opened', request: offersEvidence(outcomeIds, ctx, 'Offers made'), count: outcomeIds.offerIds.length }) };
      default:
        return none(GAP);
    }
  };
  return { forValue, forRow: () => none(NO_ROWS) };
}
