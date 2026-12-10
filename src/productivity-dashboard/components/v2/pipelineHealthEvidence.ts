/**
 * Evidence for the Pipeline health card.
 *
 * Each stage's median days opens the measured stays it was taken over, each
 * pass rate opens the candidates who entered the stage and those who reached
 * the next one, and median time to fill opens the hires behind it. The rows
 * are the ids pipelineBenchmarkService left beside each number, never a
 * second filter written here, so every list adds up to the card.
 */

import { useCallback, useMemo } from 'react';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useEvidence } from './evidence';
import { evidenceLookup, evidenceRowOf, evidenceRowsForIds, evidenceSection } from '../../services/evidenceRows';
import { timeToFillEvidence } from '../../services/outcomeEvidence';
import { groupStageEntries } from '../../services/enrichment/stageEntry';
import { CanonicalStage, type Candidate, type Event } from '../../types/entities';
import type { StageMappingConfig } from '../../types/config';
import type { EvidenceRequest, EvidenceRow } from '../../types/evidence';
import type { PipelineHealthSummary, StagePerformance } from '../../types/pipelineTypes';
import { DWELL_NOTE } from './bottlenecks/dwellEvidence';
import { formatDateRange } from './format';

const SUBTITLE = 'Pipeline health';

/** A result computed before the service kept its ids: say so rather than show an empty list. */
const IDS_NOT_KEPT = 'These rows were not kept with this result.';

/**
 * The stage a candidate reaches after passing each graded stage: the order
 * pipelineBenchmarkService grades conversions in (calculateStageConversions'
 * stageOrder), so "Reached next stage on" dates the same move the rate counts.
 */
const NEXT_STAGE: Partial<Record<CanonicalStage, CanonicalStage>> = {
  [CanonicalStage.SCREEN]: CanonicalStage.HM_SCREEN,
  [CanonicalStage.HM_SCREEN]: CanonicalStage.ONSITE,
  [CanonicalStage.ONSITE]: CanonicalStage.OFFER,
  [CanonicalStage.OFFER]: CanonicalStage.HIRED,
};

/**
 * When each candidate first entered `stage`: the offer date for Offer, the
 * hire date for Hired, else the first event with that destination stage (the
 * same rule the service's stage entries use). Null when the data holds no
 * dated entry, which the drawer prints as a dash, never as the applied date.
 * One pass over the events, on click, for these candidates only.
 */
export function stageEntryDates(
  candidateIds: Iterable<string>,
  stage: CanonicalStage,
  candidateById: Map<string, Candidate>,
  events: Event[],
  mapping: StageMappingConfig,
): (c: Candidate) => Date | null {
  const wanted = new Set(candidateIds);
  const theirEvents = events.filter(e => e.candidate_id != null && wanted.has(e.candidate_id));
  const entriesByCandidate = groupStageEntries(theirEvents, mapping);
  return (c: Candidate) => {
    if (stage === CanonicalStage.OFFER && c.offer_extended_at) return c.offer_extended_at;
    if (stage === CanonicalStage.HIRED && (c.hired_at || c.offer_accepted_at)) return c.hired_at ?? c.offer_accepted_at ?? null;
    const entry = entriesByCandidate.get(c.candidate_id)?.find(e => e.stage === stage);
    return entry?.at ?? null;
  };
}

export interface PipelineHealthEvidence {
  openDuration: (stage: StagePerformance) => void;
  openPassRate: (stage: StagePerformance) => void;
  openTTF: () => void;
}

export function usePipelineHealthEvidence(summary: PipelineHealthSummary | null): PipelineHealthEvidence {
  const { state } = useDashboard();
  const { requisitions, candidates, users, events, config } = state.dataStore;
  const { openEvidence } = useEvidence();
  const lookup = useMemo(() => evidenceLookup(requisitions ?? [], users ?? []), [requisitions, users]);
  const candidateById = useMemo(
    () => new Map((candidates ?? []).map((c) => [c.candidate_id, c])),
    [candidates]
  );

  const openDuration = useCallback((stage: StagePerformance) => {
    const median = stage.actualMedianDays;
    const title = `${stage.stageName} · median days`;
    const description = `Each measured stay in ${stage.stageName}: days from entering the stage to entering the next one. The card shows the median, ${median === null ? '—' : `${median.toFixed(0)}d`}, against a ${stage.targetDays}d target. Stays of 180 days or longer are not measured.`;
    if (!stage.durationStays) {
      openEvidence({ title, subtitle: SUBTITLE, description, sections: [], note: IDS_NOT_KEPT });
      return;
    }
    const rows: EvidenceRow[] = [];
    for (const stay of stage.durationStays) {
      const c = candidateById.get(stay.candidateId);
      if (!c) continue;
      rows.push({
        ...evidenceRowOf(c, lookup, { at: stay.enteredAt, stage: stage.stage }),
        measure: { value: stay.days, text: `${stay.days}d` },
      });
    }
    openEvidence({
      title,
      subtitle: SUBTITLE,
      description,
      sections: [{ ...evidenceSection('stays', `Stays in ${stage.stageName}`, rows, 'Entered on'), measureHeader: 'Days in stage' }],
      note: DWELL_NOTE,
    });
  }, [candidateById, lookup, openEvidence]);

  const openPassRate = useCallback((stage: StagePerformance) => {
    const isOffer = stage.stage === CanonicalStage.OFFER;
    const title = `${stage.stageName} · pass rate`;
    const description = isOffer
      ? `Accepted offers divided by decided offers (accepted + declined), the Offer accept rate rule. A hire counts as accepted; a candidate who withdrew after the offer went out counts as declined. Offers still waiting for an answer, and offers closed with no candidate decision, sit outside the rate.`
      : `The share of candidates who entered ${stage.stageName} and have since reached the next stage. Candidates who were rejected, withdrew or are still in the stage count against it.`;
    if (!stage.enteredIds || !stage.passedIds) {
      openEvidence({ title, subtitle: SUBTITLE, description, sections: [], note: IDS_NOT_KEPT });
      return;
    }
    // Dated by the move the rate is about: entering this stage, and entering
    // the next one. The applied date said nothing about offer timing.
    const enteredAt = stageEntryDates(stage.enteredIds, stage.stage, candidateById, events ?? [], config.stageMapping);
    const next = NEXT_STAGE[stage.stage];
    const passedAt = next
      ? stageEntryDates(stage.passedIds, next, candidateById, events ?? [], config.stageMapping)
      : () => null;
    if (isOffer) {
      const offerDate = (c: Candidate) => c.offer_extended_at ?? null;
      const offerSections = [
        evidenceSection('accepted', 'Accepted', evidenceRowsForIds(stage.passedIds, candidateById, lookup, offerDate), 'Offer extended on'),
        evidenceSection('declined', 'Declined', evidenceRowsForIds(stage.declinedOfferIds ?? [], candidateById, lookup, offerDate), 'Offer extended on'),
      ];
      if ((stage.pendingOfferIds?.length ?? 0) > 0) {
        offerSections.push(evidenceSection('pending', 'Pending, not in the rate', evidenceRowsForIds(stage.pendingOfferIds ?? [], candidateById, lookup, offerDate), 'Offer extended on'));
      }
      if ((stage.closedOfferIds?.length ?? 0) > 0) {
        offerSections.push(evidenceSection('closed', 'Closed, no decision, not in the rate', evidenceRowsForIds(stage.closedOfferIds ?? [], candidateById, lookup, offerDate), 'Offer extended on'));
      }
      openEvidence({ title, subtitle: SUBTITLE, description, sections: offerSections });
      return;
    }
    const sections = [
      evidenceSection('entered', `Entered ${stage.stageName}`, evidenceRowsForIds(stage.enteredIds, candidateById, lookup, enteredAt), `Entered ${stage.stageName} on`),
      evidenceSection('passed', 'Reached the next stage', evidenceRowsForIds(stage.passedIds, candidateById, lookup, passedAt), 'Reached next stage on'),
    ];
    openEvidence({ title, subtitle: SUBTITLE, description, sections });
  }, [candidateById, lookup, openEvidence, events, config.stageMapping]);

  const openTTF = useCallback(() => {
    if (!summary) return;
    const title = 'Median time to fill';
    if (!summary.ttfMeasuredIds) {
      openEvidence({ title, subtitle: SUBTITLE, sections: [], note: IDS_NOT_KEPT });
      return;
    }
    const request: EvidenceRequest = timeToFillEvidence({
      hireIds: [],
      offerIds: [],
      acceptedOfferIds: [],
      declinedOfferIds: [],
      timeToFillMeasuredIds: summary.ttfMeasuredIds,
      timeToFillExcludedIds: summary.ttfNotMeasurableIds ?? [],
    }, {
      candidateById,
      lookup,
      rangeLabel: formatDateRange(summary.periodStart, summary.periodEnd),
      scope: 'the current filters',
      subtitle: SUBTITLE,
    }, title);
    openEvidence(request);
  }, [summary, candidateById, lookup, openEvidence]);

  return useMemo(() => ({ openDuration, openPassRate, openTTF }), [openDuration, openPassRate, openTTF]);
}
