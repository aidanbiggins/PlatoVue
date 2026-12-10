/**
 * The Command Center's answer, first on the page (owner decision 2026-10-22):
 * the page asks "is hiring on pace?" (its help drawer opens with the
 * question), and this says it, with the runway's
 * own sentence, the two sides of it (openings, and hires due), how far past
 * forecasts were off, and what needs attention now. Hires so far lead the
 * panel right below, so they are not said twice. Every figure opens its rows or the panel that
 * holds them; nothing here is computed anew.
 */

import React from 'react';
import { ArrowRight } from 'lucide-react';
import { Button } from '../common/controls';
import { PlanVerdict, type PlanStatus } from './plan/PlanVerdict';
import { VerdictFigure } from './plan/VerdictFigure';
import { runwayVerdict, whole, wholeHiresDue } from './runwayVerdict';
import { PRIORITY_MEANING } from './ActionsPanelSection';
import { NA } from './format';
import type { HiringRunway } from '../../services/hiringRunwayService';
import type { RunwayHorizonRecord } from '../../services/runwayTrackRecord';

interface Props {
  runway: HiringRunway | null;
  /** How past forecasts at this horizon did; null for a filtered view or before enough history. */
  record: RunwayHorizonRecord | null;
  onOpenOpenings: () => void;
  onOpenRunway: () => void;
  /**
   * False when the data holds no interviews: the runway's screening pace and
   * yield cannot be measured, so the answer shows the open demand alone.
   */
  forecastable?: boolean;
  attention: {
    live: number;
    stale: number;
    criticalBottlenecks: number;
    onSeeLive: () => void;
    onSeeStale: () => void;
    onSeeBottlenecks: () => void;
    /** Offers waiting on the candidate (the Pending offers tile's count), and those past their expiry. First: each is the next hire if it is closed. */
    offers?: { count: number; lapsed: number; onSee: () => void; onSeeLapsed: () => void };
  };
}

const STATUS: Record<string, PlanStatus> = { success: 'on-track', destructive: 'off-track', neutral: 'unknown' };

// Every sub keeps two lines, so a horizon that turns "71% of the openings"
// into "enough for all 198 openings" never makes the box grow under the picker.
const TwoLines = ({ children }: { children: React.ReactNode }) => <span className="block min-h-8">{children}</span>;

export function CommandCenterAnswer({ runway, record, onOpenOpenings, onOpenRunway, attention, forecastable = true }: Props) {
  const verdict = runway ? runwayVerdict(runway) : null;
  const p = runway?.projection ?? null;
  const H = p?.horizonWeeks ?? null;
  const short = p && p.expectedHires !== null && p.gap !== null && p.gap > 0;
  const pace = runway?.supply.screensPerWeek ?? null;
  // What closes the gap, when the runway can say: the screens a week it takes.
  const need = short && p.requiredScreensPerWeek !== null && p.additionalScreensPerWeek !== null ? p : null;

  // What needs attention now, in one line of links: urgent means live (owner decision 2026-10-22).
  const offers = attention.offers;
  const attentionLinks = [
    offers && offers.count > 0 && (
      <Button key="offers" variant="link" size="md" className="px-0" onClick={offers.onSee} title="Offers extended and waiting on the candidate: the next hires, if they are closed">
        {offers.count} {offers.count === 1 ? 'offer' : 'offers'} out<ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Button>
    ),
    offers && offers.lapsed > 0 && (
      <Button key="lapsed" variant="link" size="md" className="px-0 text-destructive" onClick={offers.onSeeLapsed} title="Past the offer's expiry with no decision recorded: chase it or close it in the ATS">
        {offers.lapsed} {offers.lapsed === 1 ? 'offer' : 'offers'} lapsed<ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Button>
    ),
    attention.live > 0 && (
      <Button key="live" variant="link" size="md" className="px-0" onClick={attention.onSeeLive} title={PRIORITY_MEANING.P0}>
        {attention.live} urgent {attention.live === 1 ? 'action' : 'actions'}<ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Button>
    ),
    attention.stale > 0 && (
      <Button key="stale" variant="link" size="md" className="px-0 text-muted-foreground" onClick={attention.onSeeStale} title="Urgent once, now a month overdue: clean up or close">
        {attention.stale} stale<ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Button>
    ),
    attention.criticalBottlenecks > 0 && (
      <Button key="bn" variant="link" size="md" className="px-0" onClick={attention.onSeeBottlenecks}>
        {attention.criticalBottlenecks} critical {attention.criticalBottlenecks === 1 ? 'bottleneck' : 'bottlenecks'}<ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Button>
    ),
  ].filter(Boolean);

  const attentionLine = (
    <span className="flex min-h-[44px] flex-wrap items-center gap-x-5">
      <span className="text-muted-foreground">Needs attention now:</span>
      {attentionLinks.length > 0 ? attentionLinks : <span className="text-muted-foreground">nothing urgent</span>}
    </span>
  );

  if (!forecastable) {
    const openings = runway?.demand.openings ?? null;
    const reqs = runway?.demand.openReqs ?? null;
    return (
      <PlanVerdict
        className="mb-4 md:mb-6"
        status="unknown"
        statusLabel="Open demand"
        // Said once: the openings open their rows from the sentence itself.
        headline={openings !== null && reqs !== null ? (
          <>
            <Button variant="link" size="md" className="h-auto px-0 align-baseline text-base font-semibold md:text-lg" onClick={onOpenOpenings}>
              {openings.toLocaleString()} openings
            </Button>
            {` to fill on ${reqs.toLocaleString()} open reqs.`}
          </>
        ) : 'Measuring the openings…'}
        detail={attentionLine}
      />
    );
  }

  return (
    <PlanVerdict
      className="mb-4 md:mb-6"
      status={verdict ? STATUS[verdict.tone] : 'unknown'}
      statusLabel={verdict ? verdict.label : 'Working it out'}
      headline={verdict ? verdict.headline : 'Measuring the pipeline against the openings…'}
      // Always one line, so the box keeps its height while the queue arrives.
      detail={attentionLine}
      // The headline carries due, openings and the gap; the figures add what
      // it does not say (the reqs, the coverage, the screens a week that close
      // it, and how far past forecasts were off), so nothing is said twice.
      // Four always, whatever the horizon, so the box never changes shape.
      figures={(
        <div className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4 lg:gap-x-8">
          <VerdictFigure label="Openings to fill" value={p ? p.demand.toLocaleString() : NA} sub={<TwoLines>{runway ? `on ${runway.demand.openReqs.toLocaleString()} open reqs` : 'Measuring…'}</TwoLines>} onClick={onOpenOpenings} />
          <VerdictFigure
            label={H ? `Due inside ${H} weeks` : 'Due'}
            value={p && p.expectedHires !== null ? wholeHiresDue(p.expectedHires) : NA}
            sub={<TwoLines>{p ? (p.expectedHires === null ? 'Cannot be projected from this data' : short ? `${Math.round((p.coverage ?? 0) * 100)}% of the openings` : `enough for all ${p.demand.toLocaleString()} openings`) : 'Measuring…'}</TwoLines>}
            tone={short ? 'destructive' : p && p.expectedHires !== null ? 'success' : undefined}
            onClick={onOpenRunway}
          />
          {need ? (
            <VerdictFigure
              label="Screens a week to close it"
              value={whole(Math.ceil(need.requiredScreensPerWeek!))}
              sub={<TwoLines>{`${whole(Math.ceil(need.additionalScreensPerWeek!))} more than today${need.headroomScreensPerWeek !== null ? ` · room for ${whole(need.headroomScreensPerWeek)}` : ''}`}</TwoLines>}
              tone={need.fitsInHeadroom === false ? 'warning' : undefined}
              onClick={onOpenRunway}
            />
          ) : (
            <VerdictFigure
              label="Screening pace"
              value={pace === null ? NA : whole(pace)}
              sub={<TwoLines>{runway?.supply.available ? `a week, last ${runway.supply.windowWeeks} full weeks` : 'No held screens recorded'}</TwoLines>}
              onClick={onOpenRunway}
            />
          )}
          <VerdictFigure
            label="Past forecasts off by"
            value={record ? `±${Math.round(record.typicalMiss)}` : NA}
            sub={<TwoLines>{record && H ? `over ${record.n} past ${record.n === 1 ? 'forecast' : 'forecasts'}${Math.round(record.bias) !== 0 ? ` · usually ${Math.abs(Math.round(record.bias))} ${record.bias > 0 ? 'over' : 'under'} what landed` : ''}` : 'No track record for this view yet'}</TwoLines>}
            onClick={onOpenRunway}
          />
        </div>
      )}
    />
  );
}
