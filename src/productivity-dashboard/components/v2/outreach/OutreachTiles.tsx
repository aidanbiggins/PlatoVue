/**
 * OutreachTiles — the four outreach counts over the summary's weeks, each
 * opening the Juicebox weekly rows it adds up from:
 *
 *   Put into outreach               the weeks (UTC), and the same number of weeks before when all were read
 *   Replied                         so far, as a rate, and how many are still in sequences
 *   Positive replies                plus those in scheduling
 *   By agents, no one approving     as a share of outreach
 *
 * Tiles show counts; rates sit in the subtitles, so a drawer's total always
 * equals its tile. Unknown (no week synced) shows the dash, never 0. No
 * accent colours: the numbers carry no verdict.
 */
import React from 'react';
import { OUTREACH_TILE_HELP } from '../kpiTileHelp';
import { KPICardV2 } from '../KPICardV2';
import { MobileKpiGrid } from '../MobileKpiGrid';
import { NA, formatPct } from '../format';
import { useEvidence } from '../evidence';
import { outreachEvidence } from '../../../services/evidenceRows';
import { OUTREACH_LABELS, OUTREACH_MEASURE_PHRASE, weeksSpanLabel } from '../../../services/outreachService';
import type { OutreachEnrolledBy, OutreachMeasure, OutreachSummary } from '../../../types/outreach';

const NOT_SYNCED = 'No week in this range is synced from Juicebox yet';

const share = (part: number, whole: number) => (whole > 0 ? formatPct((part / whole) * 100) : NA);

export interface OutreachTilesProps {
  summary: OutreachSummary;
  className?: string;
}

export function OutreachTiles({ summary, className }: OutreachTilesProps) {
  const { openEvidence } = useEvidence();
  const { totals, prior } = summary;
  const open = (measure: OutreachMeasure, title: string, enrolledBy?: OutreachEnrolledBy) => (
    totals ? () => openEvidence(outreachEvidence(summary, { measure, enrolledBy, title })) : undefined
  );
  // The span of the weeks that were read from Juicebox: a week never synced is
  // not part of what the number counts, so the subtitle does not name it.
  const period = weeksSpanLabel(summary.weeks.filter(week => week.counts).map(week => week.weekStart));
  const weeks = summary.weeks.length;

  return (
    <MobileKpiGrid className={className} desktopCols="md:grid-cols-4">
      <KPICardV2
        label={OUTREACH_LABELS.contacted}
        helpText={OUTREACH_TILE_HELP.contacted}
        value={totals ? totals.contacted : NA}
        accent="muted"
        subtitle={period ? period.charAt(0).toUpperCase() + period.slice(1) : undefined}
        priorValue={totals && prior ? prior.contacted.toLocaleString() : undefined}
        priorLabel={`the ${weeks} ${weeks === 1 ? 'week' : 'weeks'} before`}
        onClick={open('contacted', OUTREACH_LABELS.contacted)}
        noEvidence={NOT_SYNCED}
      />
      <KPICardV2
        label={OUTREACH_LABELS.replied}
        helpText={OUTREACH_TILE_HELP.replied}
        value={totals ? totals.replied : NA}
        accent="muted"
        subtitle={totals ? `${share(totals.replied, totals.contacted)} so far · ${totals.stillRunning.toLocaleString()} still in sequences` : undefined}
        onClick={open('replied', OUTREACH_LABELS.replied)}
        noEvidence={NOT_SYNCED}
      />
      <KPICardV2
        label={OUTREACH_LABELS.interested}
        helpText={OUTREACH_TILE_HELP.interested}
        value={totals ? totals.interested : NA}
        accent="muted"
        subtitle={totals ? `${share(totals.interested, totals.contacted)} of ${OUTREACH_MEASURE_PHRASE.contacted} · plus ${totals.scheduling.toLocaleString()} scheduling` : undefined}
        onClick={open('interested', OUTREACH_LABELS.interested)}
        noEvidence={NOT_SYNCED}
      />
      <KPICardV2
        label={OUTREACH_LABELS.agentAuto}
        helpText={OUTREACH_TILE_HELP.agentAuto}
        value={totals ? totals.byEnrolledBy.agent_auto : NA}
        accent="muted"
        subtitle={totals ? `${share(totals.byEnrolledBy.agent_auto, totals.contacted)} of outreach` : undefined}
        onClick={open('contacted', OUTREACH_LABELS.agentAuto, 'agent_auto')}
        noEvidence={NOT_SYNCED}
      />
    </MobileKpiGrid>
  );
}

export default OutreachTiles;
