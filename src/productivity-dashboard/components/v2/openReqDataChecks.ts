/**
 * A role's data checks: the signals about the data rather than the hiring
 * (unmapped stages, unknown stage ages, partial movement history), each with
 * its count and, where the role's pipeline lists exactly those applications,
 * its rows. One rule for Pipeline's Data checks section and the Overview
 * footer's "N data checks" drawer, so the two never disagree.
 */
import type { OpenReqRow } from '../../services/openReqStatusService';
import { isOperationalSignal } from '../../services/openReqStatusService';
import { openReqStageLabel } from '../../services/openReqScan';
import { evidenceRowOf, evidenceSection, type EvidenceLookup } from '../../services/evidenceRows';
import type { ApplicationJourney, ReqPipelineEvidence } from '../../services/openReqPipelineEvidence';
import type { EvidenceSectionSpec } from '../../types/evidence';

export type RoleDataSignal = OpenReqRow['signals'][number];

export interface RoleDataCheck {
  signal: RoleDataSignal;
  /** The check's count; null when it counts nothing. */
  count: number | null;
  /** "3 applications"; null without a count. */
  countText: string | null;
  /** The applications it counts, when the role's pipeline lists exactly them (`opens`). */
  rows: ApplicationJourney[] | null;
  /** The count opens its rows: they are listed and add up to it. */
  opens: boolean;
}

const counted = (count: number) => `${count.toLocaleString()} ${count === 1 ? 'application' : 'applications'}`;

/** The applications a check is about, where a list on screen holds exactly them. */
function listedRows(id: string, evidence: ReqPipelineEvidence | undefined): ApplicationJourney[] | null {
  if (!evidence) return null;
  if (id === 'stage-unmapped') return evidence.stages.find(stage => stage.key === 'Other')?.current ?? null;
  if (id === 'stage-age-missing') return evidence.stages.flatMap(stage => stage.current.filter(journey => journey.ageDays === null));
  // Every current application: the integration keeps no full transition log for any of them.
  if (id === 'movement-history-partial') return [...new Map(evidence.stages.flatMap(stage => stage.current).map(journey => [journey.candidate.candidate_id, journey] as const)).values()];
  return null;
}

/** Every data check on the role, in the signals' own order. */
export function roleDataChecks(selected: Pick<OpenReqRow, 'signals'>, evidence: ReqPipelineEvidence | undefined): RoleDataCheck[] {
  return selected.signals.filter(signal => !isOperationalSignal(signal)).map(signal => {
    // Stage-movement coverage has no count of its own: it is about every current application, so it counts the ones listed.
    const listed = signal.id === 'movement-history-partial' && signal.count === null ? listedRows(signal.id, evidence) : null;
    const count = signal.count ?? (listed?.length ? listed.length : null);
    const rows = count !== null ? listed ?? listedRows(signal.id, evidence) : null;
    const opens = !!rows && count !== null && rows.length === count && rows.length > 0;
    return { signal, count, countText: count !== null ? counted(count) : null, rows: opens ? rows : null, opens };
  });
}

/** A check's rows as an evidence section: when each application was first seen in its stage. Only for a check that opens. */
export function dataCheckSection(check: RoleDataCheck, lookup: EvidenceLookup): EvidenceSectionSpec {
  return evidenceSection(check.signal.id, check.signal.title, (check.rows ?? []).map(journey => evidenceRowOf(journey.candidate, lookup, {
    at: journey.reached.get(journey.current)?.first ?? null,
    stage: openReqStageLabel(journey.candidate.current_stage),
  })), 'First seen in stage', 'source');
}
