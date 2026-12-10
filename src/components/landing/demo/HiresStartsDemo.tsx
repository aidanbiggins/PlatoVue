/**
 * Hires and starts, as the Command Center draws them: HiresTrendV2 over the
 * last 90 days and StartsPanelV2 under it. The headline and each bar open
 * the hires behind them, split by start date as the Command Center splits
 * them, each with one plain line on top.
 */
import React, { useMemo, useState } from 'react';
import { HiresTrendV2 } from '../../../productivity-dashboard/components/v2/HiresTrendV2';
import { StartsPanelV2 } from '../../../productivity-dashboard/components/v2/StartsPanelV2';
import { useEvidence } from '../../../productivity-dashboard/components/v2/evidence/EvidenceProvider';
import { evidenceLookup, evidenceRowsForIds, evidenceSection } from '../../../productivity-dashboard/services/evidenceRows';
import { startDayOf } from '../../../productivity-dashboard/services/startDay';
import type { HiresPeriod, HiresPeriodBucket } from '../../../productivity-dashboard/services/hiresTrendService';
import type { Candidate } from '../../../productivity-dashboard/types/entities';
import type { EvidenceSectionSpec } from '../../../productivity-dashboard/types/evidence';
import { LandingDemoProvider, useDemoModel } from './LandingDemoProvider';
import type { DemoModel } from './demoModel';

const fmtDay = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** A set of hires split by start date, as the Command Center's Hires drawers split them. */
function hiredSections(hiredIds: string[], byId: Map<string, Candidate>, lookup: ReturnType<typeof evidenceLookup>, accepted: boolean, awaitingIds: string[] | null): { sections: EvidenceSectionSpec[]; summary: string } {
  const hiredHeader = accepted ? 'Marked hired' : 'Hired on';
  if (awaitingIds === null) {
    return { sections: hiredIds.length ? [evidenceSection('hired', 'Hired', evidenceRowsForIds(hiredIds, byId, lookup, c => c.hired_at ?? null), hiredHeader, 'hire')] : [], summary: '' };
  }
  const awaiting = new Set(awaitingIds);
  const later = hiredIds.filter(id => awaiting.has(id));
  const noStart = hiredIds.filter(id => !awaiting.has(id) && !startDayOf(byId.get(id)?.planned_start_at));
  const started = hiredIds.filter(id => !awaiting.has(id) && !!startDayOf(byId.get(id)?.planned_start_at));
  const byStart = (key: string, label: string, ids: string[]): EvidenceSectionSpec => ({
    ...evidenceSection(key, label, evidenceRowsForIds(ids, byId, lookup, c => startDayOf(c.planned_start_at)).map(row => {
      const hiredAt = byId.get(row.candidateId)?.hired_at ?? null;
      return { ...row, measure: { value: hiredAt ? hiredAt.getTime() : null, text: hiredAt ? fmtDay(hiredAt) : 'N/A' } };
    }), 'Starts on', 'hire'),
    measureHeader: hiredHeader,
  });
  const parts = [
    started.length ? `${started.length.toLocaleString()} started` : null,
    later.length ? `${later.length.toLocaleString()} starting later` : null,
    noStart.length ? `${noStart.length.toLocaleString()} with no start date recorded` : null,
  ].filter(Boolean);
  return {
    sections: [
      ...(started.length ? [byStart('started', 'Started', started)] : []),
      ...(later.length ? [byStart('starting-later', 'Starting later', later)] : []),
      ...(noStart.length ? [evidenceSection('no-start', 'No start date recorded', evidenceRowsForIds(noStart, byId, lookup, c => c.hired_at ?? null), hiredHeader, 'hire')] : []),
    ],
    summary: parts.length > 1 ? `: ${parts.join(', ')}` : '',
  };
}

function HiresAndStarts({ model }: { model: DemoModel }) {
  const { openEvidence } = useEvidence();
  const [period, setPeriod] = useState<HiresPeriod | undefined>(undefined);
  const { outcomes, starts, dateRange } = model.hires(period);
  const { store } = model;
  const lookup = useMemo(() => evidenceLookup(store.requisitions, store.users), [store]);
  const byId = useMemo(() => new Map(store.candidates.map(c => [c.candidate_id, c])), [store]);
  const accepted = outcomes.basis === 'accepted';

  const onTotalClick = () => {
    const hired = hiredSections(outcomes.hiredIds, byId, lookup, accepted, outcomes.awaitingStart?.ids ?? null);
    openEvidence({
      title: `Hires · ${fmtDay(outcomes.range.startDate)} – ${fmtDay(outcomes.range.endDate)}`,
      description: `${outcomes.total.toLocaleString()} hired${hired.summary}.`,
      sections: hired.sections,
    });
  };

  // The accepted offers whose start date is still ahead: the same people as the starts ahead.
  const onAwaitingClick = () => {
    const ids = outcomes.awaitingStart?.ids ?? [];
    openEvidence({
      title: `Accepted, awaiting start · ${ids.length.toLocaleString()}`,
      description: `${ids.length.toLocaleString()} hired in this range with a start date still ahead.`,
      sections: [{
        ...evidenceSection('awaiting', 'Starting later', evidenceRowsForIds(ids, byId, lookup, c => startDayOf(c.planned_start_at)).map(row => {
          const hiredAt = byId.get(row.candidateId)?.hired_at ?? null;
          return { ...row, measure: { value: hiredAt ? hiredAt.getTime() : null, text: hiredAt ? fmtDay(hiredAt) : 'N/A' } };
        }), 'Starts on', 'hire'),
        measureHeader: accepted ? 'Marked hired' : 'Hired on',
      }],
    });
  };

  const onPeriodClick = (bucket: HiresPeriodBucket) => {
    const hired = hiredSections(bucket.hiredIds, byId, lookup, accepted, outcomes.awaitingStart?.ids ?? null);
    openEvidence({
      title: `Hires · ${bucket.rangeLabel}`,
      description: `${bucket.hires.toLocaleString()} hired${hired.summary}${bucket.pendingOffers > 0 ? `, and ${bucket.pendingOffers} pending ${bucket.pendingOffers === 1 ? 'offer' : 'offers'} expected to land here` : ''}.`,
      sections: [
        ...hired.sections,
        ...(bucket.pendingOfferIds.length ? [evidenceSection('pending', 'Pending offers expected here (not yet hires)', evidenceRowsForIds(bucket.pendingOfferIds, byId, lookup, c => c.offer_extended_at ?? null), 'Offer extended on')] : []),
      ],
    });
  };

  return (
    <div className="space-y-5 md:space-y-8">
      <HiresTrendV2
        outcomes={outcomes}
        requestedPeriod={outcomes.requestedPeriod}
        onPeriodChange={setPeriod}
        historyStatus="ready"
        onPeriodClick={onPeriodClick}
        onTotalClick={onTotalClick}
        onAwaitingClick={onAwaitingClick}
      />
      <StartsPanelV2
        starts={starts}
        candidates={store.candidates}
        requisitions={store.requisitions}
        users={store.users}
        basis={outcomes.basis}
        dateRange={dateRange}
        historyStatus="ready"
      />
    </div>
  );
}

export default function HiresStartsDemo() {
  const model = useDemoModel();
  return <LandingDemoProvider model={model}><HiresAndStarts model={model} /></LandingDemoProvider>;
}
