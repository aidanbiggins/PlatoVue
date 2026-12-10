import React from 'react';
import { Settings2 } from 'lucide-react';
import { HEALTH_SCORE_HELP } from '../../help/pageHelp/shared';
import { OVERVIEW_PANEL_HELP } from '../../help/pageHelp/commandCenter';
import { TinyLabel } from './HeadingsV2';
import { SectionHeaderV2 } from './SectionHeaderV2';
import { NA, formatTarget } from './format';
import { Badge, InfoTip, type ControlTone } from '../common/controls';
import type {
  PipelineHealthSummary,
  StagePerformance,
  PerformanceStatus,
} from '../../types/pipelineTypes';
import { CanonicalStage } from '../../types/entities';
import { INLINE_EVIDENCE_BUTTON } from './bottlenecks/dwellEvidence';
import { usePipelineHealthEvidence } from './pipelineHealthEvidence';
import { TARGET_STATE_DOT, TARGET_STATE_LABEL, TARGET_STATE_MEANING, slowerThanTargetLine, targetStateOf, type TargetState } from './targetVocabulary';

/**
 * A value that opens its rows: the inline evidence button, with a negative
 * margin that takes its 44px hit area back out of the layout, so the card
 * rows keep their height (text-sm is 20px tall, text-3xl 36px). A button's
 * UA font reset drops the inherited tabular figures, so it sets them again.
 */
// On a phone a value like "3d" is 26px wide, so the tap landed on "· target
// 3d" beside it and nothing opened: below md the button is at least 44px
// wide, its text kept at the right edge so the row reads as before.
const VALUE_BUTTON = `${INLINE_EVIDENCE_BUTTON} -my-3 tabular-nums max-md:min-w-[44px] max-md:justify-end`;
// Below md the value's hit area also stretches across its whole row, 44px
// tall ("Median days 3d · target 3d"), so a thumb on the label or the target
// opens the same rows. Pairs with a `relative` row; desktop is unchanged.
const ROW_STRETCH = "max-md:after:absolute max-md:after:inset-x-0 max-md:after:-inset-y-3 max-md:after:content-['']";
const HEADLINE_VALUE_BUTTON = `${INLINE_EVIDENCE_BUTTON} -my-1 tabular-nums`;

// ===== Status color maps =====

const STATUS_TEXT: Record<PerformanceStatus, string> = {
  ahead: 'text-success',
  'on-track': 'text-info',
  behind: 'text-warning',
  critical: 'text-destructive',
  'no-data': 'text-muted-foreground',
};

const STATUS_BAR: Record<PerformanceStatus, string> = {
  ahead: 'bg-success',
  'on-track': 'bg-info',
  behind: 'bg-warning',
  critical: 'bg-destructive',
  'no-data': 'bg-muted-foreground/30',
};

const STATUS_TONE: Record<PerformanceStatus, ControlTone> = {
  ahead: 'success',
  'on-track': 'info',
  behind: 'warning',
  critical: 'destructive',
  'no-data': 'neutral',
};

const STATUS_LABEL: Record<PerformanceStatus, string> = {
  ahead: 'Ahead',
  'on-track': 'On track',
  behind: 'Behind',
  critical: 'Critical',
  'no-data': 'No data',
};

/**
 * What each colour on a stage card means, in the words the Command Center
 * funnel uses for the same four states of a rate (targetVocabulary.ts).
 */
const STATUS_LEGEND: ReadonlyArray<{ status: PerformanceStatus; state: TargetState }> = (['ahead', 'on-track', 'behind', 'critical'] as const).map(status => ({
  status,
  state: targetStateOf(status) as TargetState,
}));


/** Stages whose median days, as the card prints them, run over the target printed beside them. */
function stagesOverTimeTarget(stages: StagePerformance[]): { measured: number; over: number; withinTolerance: number } {
  const measured = stages.filter(s => s.actualMedianDays !== null);
  const over = measured.filter(s => s.actualMedianDays! > s.targetDays);
  return {
    measured: measured.length,
    over: over.length,
    // Over the target but still graded On track (blue): counted in `over`,
    // and said so, or "2 of 4 over" with one amber card reads as a mistake.
    withinTolerance: over.filter(s => s.durationStatus === 'on-track').length,
  };
}

/**
 * The card's three readings in one line ("Score 96 · On track · 2 of 4 stages
 * slower than target (1 near target)"), for the folded section on a phone. Unknowns stay
 * unknown: no score reads "No score", no measured stage reads nothing.
 */
export function pipelineHealthSummaryLine(summary: PipelineHealthSummary): string {
  const parts = [
    summary.healthScore === null ? 'No score' : `Score ${summary.healthScore} · ${STATUS_LABEL[summary.overallStatus]}`,
  ];
  const { measured, over, withinTolerance } = stagesOverTimeTarget(summary.stagePerformance);
  if (measured > 0) parts.push(slowerThanTargetLine(measured, over, withinTolerance));
  return parts.join(' · ');
}

/**
 * Where the score's points went, in one line ("Pass rates on target · lost
 * 24 pts to stage durations"), so a verdict like "On track" never hides a
 * signal that is far off. Null when nothing was lost.
 */
export function scoreLossLine(summary: PipelineHealthSummary): string | null {
  const loss = summary.scoreLoss;
  if (!loss || summary.healthScore === null) return null;
  const stages = summary.stagePerformance;
  const signals: Array<{ name: string; lost: number; graded: boolean }> = [
    { name: 'stage durations', lost: loss.durations, graded: stages.some(s => s.durationStatus !== 'no-data') },
    { name: 'pass rates', lost: loss.passRates, graded: stages.some(s => s.passRateStatus !== 'no-data') },
    { name: 'time to fill', lost: loss.ttf, graded: summary.ttfStatus !== 'no-data' },
  ];
  const lost = signals
    .map(sig => ({ ...sig, pts: Math.round(sig.lost) }))
    .filter(sig => sig.pts > 0)
    .sort((a, b) => b.pts - a.pts);
  if (lost.length === 0) return null;
  const onTarget = signals.filter(sig => sig.graded && sig.lost === 0).map(sig => sig.name);
  const parts: string[] = [];
  if (onTarget.length > 0) {
    const names = onTarget.join(' and ');
    parts.push(`${names.charAt(0).toUpperCase()}${names.slice(1)} on target`);
  }
  const lostText = `lost ${lost.map((sig, i) => `${sig.pts}${i === 0 ? ' pts' : ''} to ${sig.name}`).join(', ')}`;
  parts.push(parts.length === 0 ? `${lostText.charAt(0).toUpperCase()}${lostText.slice(1)}` : lostText);
  return parts.join(' · ');
}

// Risk rank for sorting stages — worst first
const STATUS_RISK_RANK: Record<PerformanceStatus, number> = {
  critical: 0,
  behind: 1,
  'on-track': 2,
  ahead: 3,
  // Ungraded stages carry no risk signal — sort them last.
  'no-data': 4,
};

// ===== MiniBar =====

function MiniBar({
  fillPct,
  targetPct,
  status,
  pendingPct = 0,
  title,
}: {
  fillPct: number;
  targetPct: number;
  status: PerformanceStatus;
  /** A dimmed segment after the fill: the share still waiting for an answer. */
  pendingPct?: number;
  title?: string;
}) {
  const fill = Math.min(Math.max(fillPct, 0), 100);
  const pending = Math.min(Math.max(pendingPct, 0), 100 - fill);
  return (
    <div className="relative h-1.5 rounded-full bg-muted overflow-hidden" title={title}>
      <div
        className={`absolute inset-y-0 left-0 rounded-full transition-[width] duration-700 ease-out ${STATUS_BAR[status]}`}
        style={{ width: `${fill}%` }}
      />
      {pending > 0 && (
        <div
          className="absolute inset-y-0 rounded-r-full bg-muted-foreground/30 transition-[width] duration-700 ease-out"
          style={{ left: `${fill}%`, width: `${pending}%` }}
          aria-hidden="true"
        />
      )}
      <div
        className="absolute inset-y-0 w-0.5 bg-foreground/40"
        style={{ left: `${Math.min(Math.max(targetPct, 0), 100)}%` }}
      />
    </div>
  );
}

// ===== StageCard =====

function StageCard({
  stage,
  onOpenDuration,
  onOpenPassRate,
}: {
  stage: StagePerformance;
  onOpenDuration: (stage: StagePerformance) => void;
  onOpenPassRate: (stage: StagePerformance) => void;
}) {
  // The service reports null (and a 'no-data' status) when a stage has no
  // observations in the window — most stages on Greenhouse-backed data, since
  // /applications only gives us the "applied" event. Render "—" rather than a
  // number, so the card never reads "we're hitting every target perfectly".
  const medianDays = stage.actualMedianDays;
  const passRate = stage.actualPassRate;
  const hasDurationData = medianDays !== null;
  const hasPassRateData = passRate !== null;

  const durationFill = medianDays !== null && stage.maxDays > 0
    ? Math.min((medianDays / stage.maxDays) * 100, 100)
    : 0;
  const durationTarget = stage.maxDays > 0 ? (stage.targetDays / stage.maxDays) * 100 : 0;
  const passRateTarget = stage.targetPassRate * 100;
  // Offer: the bar is every offer out in the window — accepted, then a dimmed
  // share still waiting for an answer, then the rest. The rate printed beside
  // it counts answered offers only, so it can read higher than the fill.
  const pendingCount = stage.candidatesPending ?? 0;
  const offerBar = pendingCount > 0 && stage.candidatesEntered > 0;
  const passRateFill = offerBar
    ? (stage.candidatesPassed / stage.candidatesEntered) * 100
    : passRate !== null ? passRate * 100 : 0;
  const pendingPct = offerBar ? (pendingCount / stage.candidatesEntered) * 100 : 0;
  const declinedCount = stage.candidatesDeclined ?? 0;
  const closedCount = stage.candidatesClosed ?? 0;
  const decidedCount = stage.candidatesDecided ?? 0;
  const passBarTitle = offerBar
    ? `${stage.candidatesPassed} accepted · ${declinedCount} declined · ${pendingCount} pending${closedCount > 0 ? ` · ${closedCount} closed, no decision` : ''}, of ${stage.candidatesEntered} offers`
    : undefined;

  const worstStatus = STATUS_RISK_RANK[stage.durationStatus] < STATUS_RISK_RANK[stage.passRateStatus]
    ? stage.durationStatus
    : stage.passRateStatus;
  const dotClass = hasDurationData || hasPassRateData ? STATUS_BAR[worstStatus] : 'bg-muted-foreground/30';

  return (
    <div className="rounded-lg border border-border/60 bg-muted/20 p-3 space-y-3">
      {/* Stage name + status dot */}
      <div className="flex items-center gap-2">
        <div className={`w-2 h-2 rounded-full flex-shrink-0 ${dotClass}`} aria-hidden="true" />
        <span className="text-sm font-medium text-foreground">{stage.stageName}</span>
      </div>

      {/* Duration */}
      <div>
        <div className="relative flex items-baseline justify-between gap-2 mb-1">
          <span className="text-xs text-muted-foreground">Median days</span>
          <span className="tabular-nums whitespace-nowrap">
            {medianDays !== null ? (
              <button
                type="button"
                onClick={() => onOpenDuration(stage)}
                className={`${VALUE_BUTTON} ${ROW_STRETCH} text-sm font-medium ${STATUS_TEXT[stage.durationStatus]}`}
                aria-label={`${stage.stageName} median ${medianDays.toFixed(0)} days against a ${stage.targetDays} day target. Open the stays`}
              >
                {medianDays.toFixed(0)}d
              </button>
            ) : (
              <span className="text-sm text-muted-foreground" title="No stage-transition events ingested yet">{NA}</span>
            )}
            <span className="text-xs text-muted-foreground"> · {formatTarget('≤', stage.targetDays, 'd')}</span>
          </span>
        </div>
        <MiniBar fillPct={durationFill} targetPct={durationTarget} status={stage.durationStatus} />
      </div>

      {/* Pass Rate */}
      <div>
        <div className="relative flex items-baseline justify-between gap-2 mb-1">
          {/* The offer stage counts answered offers only, so it is named
              where it is read: beside it, the Recruiter page counts an offer
              still out as not hired yet and reads lower. */}
          {stage.stage === CanonicalStage.OFFER ? (
            <span
              className="text-xs text-muted-foreground"
              title="Accepted divided by decided offers (accepted + declined), the same rule as the Offer accept rate tile, so it is not named the tile's name: it reads every offer on the reqs in view, not only the offers extended in the selected period, so the two can differ for that reason alone. Offers still out and offers closed with no candidate decision are not in the rate."
            >
              Accepted of decided offers
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">Pass rate</span>
          )}
          <span className="tabular-nums whitespace-nowrap">
            {passRate !== null ? (
              <button
                type="button"
                onClick={() => onOpenPassRate(stage)}
                className={`${VALUE_BUTTON} ${ROW_STRETCH} text-sm font-medium ${STATUS_TEXT[stage.passRateStatus]}`}
                aria-label={`${stage.stageName} pass rate ${(passRate * 100).toFixed(0)}% against a ${(stage.targetPassRate * 100).toFixed(0)}% target. Open the candidates`}
              >
                {(passRate * 100).toFixed(0)}%
              </button>
            ) : (
              <span className="text-sm text-muted-foreground" title="No candidates have entered this stage in window">{NA}</span>
            )}
            <span className="text-xs text-muted-foreground"> · {formatTarget('≥', (stage.targetPassRate * 100).toFixed(0), '%')}</span>
          </span>
        </div>
        <MiniBar fillPct={passRateFill} targetPct={passRateTarget} status={stage.passRateStatus} pendingPct={pendingPct} title={passBarTitle} />
        {stage.stage === CanonicalStage.OFFER && stage.actualPassRate !== null && (
          // The denominator, in words: the offers with an answer, out of every
          // offer made, and the ones still waiting outside it.
          <div className="mt-1.5 text-xs text-muted-foreground" title="The rate counts decided offers (accepted + declined). Offers out with no answer yet are the dimmed segment of the bar; offers closed with no candidate decision are in neither half.">
            {stage.candidatesPassed.toLocaleString()} accepted of {decidedCount.toLocaleString()} decided
            {pendingCount > 0 && ` · ${pendingCount.toLocaleString()} pending`}
            {closedCount > 0 && ` · ${closedCount.toLocaleString()} closed, no decision`}
          </div>
        )}
        {stage.stage === CanonicalStage.OFFER && stage.actualPassRate === null && pendingCount > 0 && (
          <div className="mt-1.5 text-xs text-muted-foreground" title="Offers out with no answer yet. The dimmed segment; not counted in the rate.">
            {pendingCount} pending · not in the rate{closedCount > 0 ? ` · ${closedCount} closed, no decision` : ''}
          </div>
        )}
      </div>
    </div>
  );
}

// ===== PipelineHealthCardV2 =====

export function PipelineHealthCardV2({
  healthSummary,
  onConfigureClick,
}: {
  healthSummary: PipelineHealthSummary | null;
  onConfigureClick: () => void;
}) {
  const { openDuration, openPassRate, openTTF } = usePipelineHealthEvidence(healthSummary);

  if (!healthSummary) {
    return (
      <div className="glass-panel p-4 h-full">
        <SectionHeaderV2 title="Pipeline health" help={OVERVIEW_PANEL_HELP.pipelineHealth} />
        <div className="text-center py-8 text-muted-foreground text-sm">
          Insufficient data
        </div>
      </div>
    );
  }

  // Pipeline order, so the cards read as the funnel they describe. The
  // status colour flags the stage that needs attention; reordering by risk
  // made "Offer, Onsite, Screen, HM Screen" look like a mistake.
  const sortedStages = healthSummary.stagePerformance;
  // Counted from the stage cards below: a stage whose median days, as the
  // card prints it, is over the target the card prints beside it.
  const { measured: stagesMeasured, over: stagesOverTime, withinTolerance: stagesWithinTolerance } = stagesOverTimeTarget(sortedStages);
  const scoreLoss = scoreLossLine(healthSummary);
  // Whole days, as the Overview tile and the Command Center print the same
  // median: a half-day median of whole-day stays is not information.
  const medianTTF = healthSummary.actualMedianTTF === null ? null : Math.round(healthSummary.actualMedianTTF);

  return (
    <div className="glass-panel p-4">
      <SectionHeaderV2
        title="Pipeline health"
        help={OVERVIEW_PANEL_HELP.pipelineHealth}
        actions={
          <button
            type="button"
            onClick={onConfigureClick}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg hover:bg-muted/50 text-muted-foreground hover:text-foreground transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 outline-none"
            aria-label="Configure pipeline targets"
          >
            <Settings2 className="w-4 h-4" />
          </button>
        }
      />

      {/* Three readings, each named: the score and its verdict, time to fill
          against its target, and how many stages run over their time target.
          Any of them can be unknown: a score with nothing graded behind it, a
          fill time with no hire the ATS gave a start for, stages with no
          measured duration. Each renders the dash, and the verdict reads
          "No data" rather than inheriting "ahead" from an absent number. */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3 sm:gap-0 sm:divide-x sm:divide-border/50">
        <div className="sm:pr-6">
          <div className="flex h-7 items-center gap-0.5">
            <TinyLabel>Health score</TinyLabel>
            <InfoTip content={<p className="text-xs">{HEALTH_SCORE_HELP}</p>} label="How the health score is worked out" />
          </div>
          <div className="mt-1 flex items-center gap-2">
            <span className="tabular-nums text-3xl font-semibold tracking-tight text-foreground">
              {healthSummary.healthScore === null ? NA : healthSummary.healthScore}
            </span>
            <Badge tone={STATUS_TONE[healthSummary.overallStatus]}>
              {STATUS_LABEL[healthSummary.overallStatus]}
            </Badge>
          </div>
          {scoreLoss && (
            <p
              className="mt-1 text-xs text-muted-foreground"
              data-no-evidence="Points the score lost, worked out from the time to fill and stage cards on this card"
            >
              {scoreLoss}
            </p>
          )}
        </div>
        <div className="sm:px-6">
          <div className="flex h-7 items-center"><TinyLabel>Median time to fill</TinyLabel></div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            {medianTTF === null ? (
              <span
                className="text-3xl font-semibold text-muted-foreground"
                title="No hire in this window has a requisition open date from the ATS"
              >
                {NA}
              </span>
            ) : (
              <button
                type="button"
                onClick={openTTF}
                className={`${HEADLINE_VALUE_BUTTON} text-3xl font-semibold tracking-tight ${STATUS_TEXT[healthSummary.ttfStatus]}`}
                aria-label={`Median time to fill ${medianTTF} days against a ${healthSummary.targetTTF} day target. Open the hires`}
              >
                {medianTTF}d
              </button>
            )}
            <span className="text-sm text-muted-foreground">{formatTarget('≤', healthSummary.targetTTF, 'd')}</span>
          </div>
        </div>
        <div className="sm:pl-6">
          <div className="flex h-7 items-center"><TinyLabel>Stages slower than target</TinyLabel></div>
          <div className="mt-1 flex items-baseline gap-2 tabular-nums">
            {stagesMeasured === 0 ? (
              <span className="text-3xl font-semibold text-muted-foreground" title="No stage has a measured duration in this window">{NA}</span>
            ) : (
              <>
                <span
                  className="text-3xl font-semibold tracking-tight text-foreground"
                  title="Counted from the stage cards below: a stage whose median days run over its target."
                  data-no-evidence="A count of the stage cards below, not of candidates"
                >
                  {stagesOverTime}
                </span>
                <span className="text-sm text-muted-foreground">of {stagesMeasured} measured</span>
              </>
            )}
          </div>
          {stagesWithinTolerance > 0 && (
            <p className="mt-1 text-xs text-muted-foreground">
              incl. {stagesWithinTolerance} near target
            </p>
          )}
        </div>
      </div>

      {/* Divider */}
      <div className="border-t border-border/50 mt-3 pt-3">
        <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <TinyLabel>Stage performance</TinyLabel>
          {/* The four colours, named as the Command Center funnel names them,
              so one state reads the same on both. */}
          <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-label="Stage status colours">
            {STATUS_LEGEND.map(item => (
              <li key={item.status} className="flex items-center gap-1" title={TARGET_STATE_MEANING[item.state]}>
                <span className={`h-2 w-2 shrink-0 rounded-full ${TARGET_STATE_DOT[item.state]}`} aria-hidden="true" />
                <span>{TARGET_STATE_LABEL[item.state]}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {sortedStages.map(stage => (
            <StageCard key={stage.stage} stage={stage} onOpenDuration={openDuration} onOpenPassRate={openPassRate} />
          ))}
        </div>
      </div>
    </div>
  );
}
