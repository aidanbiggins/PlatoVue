/**
 * WorkloadExplainDrawerV2
 *
 * Drawer showing detailed workload breakdown for a recruiter.
 * Uses lifecycle model: Build/Run phases (shown as "filling pipelines" and
 * "moving candidates"), activity breakdown, bottlenecks.
 */

import React, { useState } from 'react';
import { Clock, AlertTriangle, ChevronDown, ChevronUp, Calculator } from 'lucide-react';
import { RecruiterWorkloadSummary, RecruiterScreenLoad, WorkloadConfidence, ProvenanceStep, getStatusLabel } from '../../../types/workloadTypes';
import { WORKLOAD_STATUS_TEXT, WORKLOAD_STATUS_TONE } from '../workloadStatusTone';
import { GlassDrawer, STAT_LABEL } from '../../common';
import { Badge } from '../../common/controls';
import { useRetainedOverlayValue } from '../../common/overlay/useRetainedOverlayValue';
import { LabelTitle, TinyLabel } from '../HeadingsV2';
import { EntityLink } from '../common/EntityLink';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../../components/ui/tooltip';
import type { EvidenceRef } from '../../../types/evidence';
import {
  CONFIDENCE_DOT,
  CONFIDENCE_SHORT_LABEL,
  toConfidenceKey,
  type ConfidenceKey,
} from '../confidenceTone';
import { fmtHours } from './RecruiterWorkloadTableV2';
import { estimatedScreensDetail } from '../../../services/lifecycleWorkloadService';

/**
 * Workload minus capacity in words: hours spare at or under capacity, hours
 * over above it. A signed "-25.9 hrs" in green read as a loss.
 */
export function gapText(gap: number): string {
  return gap > 0 ? `+${fmtHours(gap)}h over` : `${fmtHours(Math.abs(gap))}h spare`;
}

/** The model's phase names, in the words the Capacity page uses. */
const PHASE_LABEL: Record<string, string> = {
  Build: 'Filling pipelines',
  Run: 'Moving candidates',
  Mixed: 'Both',
};

/**
 * The model's provenance step labels, in the same words. Display only: the raw
 * label stays the key `OVERRIDABLE_STEPS` matches on.
 */
const STEP_LABEL: Record<string, string> = {
  'Build hours (base)': 'Filling pipelines (base hours)',
  'Run hours (base)': 'Moving candidates (base hours)',
};
const stepLabel = (label: string) => STEP_LABEL[label] ?? label;

/**
 * Why the screen hours are modelled, as one sentence: the model charges a
 * screen bundle (screen + review + scheduling minutes) for every candidate
 * the pipelines still need, times role complexity. The lead clause follows
 * the step's own recorded reason: no screens in the window, or no screen
 * data handed to the model at all. The sigma formula lives in the tooltip.
 */
export function assumedScreenLoadSentence(load: Pick<RecruiterScreenLoad, 'windowWeeks' | 'screenMinutes' | 'overheadMinutes' | 'steps'>): string {
  const bundle = load.screenMinutes + load.overheadMinutes;
  const weeks = load.windowWeeks;
  const modelled = `so this is modelled: ${bundle} minutes for each candidate the pipelines still need, times role complexity.`;
  if (load.steps[0]?.sourceDetail?.startsWith('No screen observations supplied')) {
    return `Screen data was not available, ${modelled}`;
  }
  return `No screens were recorded for anyone in the last ${weeks} full ${weeks === 1 ? 'week' : 'weeks'}, ${modelled}`;
}

/**
 * How much of the observed screen hours is estimated, as one sentence: the
 * screens with no booked length (recorded by scorecard, or booked with none)
 * are priced at an estimated length, not a measured one. The sentence names
 * where each price came from: a booked median (own, else the team's), or,
 * with no booked length anywhere, the figure actually used.
 */
export function estimatedScreenSentence(load: Pick<RecruiterScreenLoad, 'estimatedHoursPerWeek' | 'estimatedLengthScreens' | 'unknownLengthScreens' | 'bookedScreens' | 'unknownLengthPricedAt'>): string {
  const estimated = load.estimatedLengthScreens ?? 0;
  const unknown = load.unknownLengthScreens ?? 0;
  const notBooked = estimated + unknown;
  const held = (load.bookedScreens ?? 0) + notBooked;
  const est = fmtHours(load.estimatedHoursPerWeek ?? 0);
  return `${notBooked} of ${held} screens had no booked length, so ${est}h of these hours is estimated: ${estimatedScreensDetail(estimated, unknown, load.unknownLengthPricedAt)}.`;
}

/** Section header — one look for every block inside the overlay family. */
const SECTION_HEADER = 'mb-3 pb-2 border-b border-border/50';

/** A name in the drawer that opens its page: the drawer closes first. A name that is not a link leaves the drawer open. */
function LeaveWith({ onLeave, className, children }: { onLeave: () => void; className?: string; children: React.ReactNode }) {
  return <span className={className} onClickCapture={(e) => { if (e.target instanceof Element && e.target.closest('button')) onLeave(); }}>{children}</span>;
}
/** `STAT_LABEL` is margin-free; this family sets its own spacing. */
const STAT_LABEL_ROW = `${STAT_LABEL} mb-1`;

/**
 * Confidence chip content. Colour and label come from the one confidence scale
 * (`components/v2/confidenceTone`); only the "why" copy is local to this
 * drawer, because it names this screen's own factors.
 */
const CONFIDENCE_DESC: Record<ConfidenceKey, string> = {
  HIGH: 'Strong data for all factors',
  MED: '1 factor defaulted or guessed',
  LOW: '2 factors defaulted or guessed',
  INSUFFICIENT: '3+ factors defaulted — treat with caution',
};

function confidenceBadge(value: WorkloadConfidence | string | null | undefined) {
  const key = toConfidenceKey(value);
  return { dot: CONFIDENCE_DOT[key], label: CONFIDENCE_SHORT_LABEL[key], desc: CONFIDENCE_DESC[key] };
}

interface WorkloadExplainDrawerV2Props {
  isOpen: boolean;
  onClose: () => void;
  recruiterSummary: RecruiterWorkloadSummary | null;
  privacyMode?: 'normal' | 'anonymized';
  /** Opens the screens behind the screen load in the shared evidence drawer. */
  onOpenScreens?: (screens: EvidenceRef[], windowWeeks: number) => void;
}

function formatIdAsName(id: string): string {
  return id
    .split('_')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

export function WorkloadExplainDrawerV2(props: WorkloadExplainDrawerV2Props) {
  const retained = useRetainedOverlayValue(props.isOpen && props.recruiterSummary ? props : null);
  return retained ? <WorkloadExplainContent {...retained} key={retained.recruiterSummary?.recruiterId} isOpen={props.isOpen} onClose={props.onClose} /> : null;
}

function WorkloadExplainContent({
  isOpen,
  onClose,
  recruiterSummary,
  privacyMode = 'normal',
  onOpenScreens,
}: WorkloadExplainDrawerV2Props) {
  const [expandedReqs, setExpandedReqs] = useState<Set<string>>(new Set());

  if (!recruiterSummary) return null;

  const {
    recruiterName,
    reqCount,
    totalCandidates,
    buildHours,
    runHours,
    totalHours,
    capacityHours,
    utilization,
    status,
    confidence,
    activityBreakdown,
    bottlenecks,
    reqBreakdowns,
    screenLoad,
  } = recruiterSummary;

  const toggleReqExpand = (reqId: string) => {
    setExpandedReqs(prev => {
      const next = new Set(prev);
      if (next.has(reqId)) next.delete(reqId);
      else next.add(reqId);
      return next;
    });
  };

  const confBadge = confidenceBadge(confidence);

  const sourceLabel = (source: ProvenanceStep['source']) => {
    if (source === 'config') return { text: 'config', cls: 'bg-info/20 text-info' };
    if (source === 'overridden') return { text: 'override', cls: 'bg-warning/20 text-warning' };
    if (source === 'observed') return { text: 'observed', cls: 'bg-success/20 text-success' };
    return { text: 'inferred', cls: 'bg-muted text-muted-foreground' };
  };

  const displayName = privacyMode === 'anonymized'
    ? 'Recruiter'
    : (recruiterName.includes('_') && !recruiterName.includes(' '))
      ? formatIdAsName(recruiterName)
      : recruiterName;

  // Rounded before its sign is read, so a 0.04 hr gap never prints "+0.0"
  // in red (and -0 never prints as "-0.0").
  const gap = Math.round((totalHours - capacityHours) * 10) / 10 || 0;
  // No hours means no split: the bar stays an empty track, never an invented 50/50.
  const buildPct = totalHours > 0 ? Math.round((buildHours / totalHours) * 100) : null;

  return (
    <GlassDrawer
      open={isOpen}
      title={displayName}
      subtitle="Recruiter"
      description={<>{reqCount} reqs · {totalCandidates} candidates · <LeaveWith onLeave={onClose}><EntityLink kind="recruiter" id={recruiterSummary.recruiterId} from="Capacity">Recruiter page</EntityLink></LeaveWith></>}
      onClose={onClose}
      size="md"
    >
      <div className="space-y-6">
        {/* Status + Utilization */}
        <div className="p-3 rounded-lg bg-muted/30 border border-border/50">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Badge tone={WORKLOAD_STATUS_TONE[status] ?? 'neutral'}>
                {getStatusLabel(status)}
              </Badge>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs cursor-default ${confBadge.dot === 'bg-success' ? 'bg-success/10 text-success' : confBadge.dot === 'bg-info' ? 'bg-info/10 text-info' : confBadge.dot === 'bg-warning' ? 'bg-warning/10 text-warning' : 'bg-muted text-muted-foreground'}`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${confBadge.dot}`} />
                    {confBadge.label}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="bottom" className="max-w-[220px]">
                  <p className="text-xs">{confBadge.desc}</p>
                </TooltipContent>
              </Tooltip>
            </div>
            <div className="text-right">
              <div className={STAT_LABEL_ROW}>Utilization</div>
              <span className={`text-2xl tabular-nums font-bold ${WORKLOAD_STATUS_TEXT[status] ?? 'text-foreground'}`}>
                {Math.round(utilization * 100)}%
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Workload</span>
              <span className="tabular-nums text-foreground">{fmtHours(totalHours)} h/wk</span>
            </div>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Capacity</span>
              <span className="tabular-nums text-foreground">{capacityHours} h/wk</span>
            </div>
            <div className="flex justify-between text-sm font-medium">
              <span className={gap > 0 ? 'text-destructive' : 'text-success'}>Gap</span>
              <span className={`tabular-nums ${gap > 0 ? 'text-destructive' : 'text-success'}`}>
                {gapText(gap)}
              </span>
            </div>
          </div>
        </div>

        {/* Build vs Run Phase — the same two series, words and colours as the
            team bar on the Capacity page. The phases are not statuses, so they
            share one hue at two strengths. */}
        <div>
          <LabelTitle className={`${SECTION_HEADER} flex items-center gap-2`}>
            <Clock className="w-5 h-5" />
            Where the hours go
          </LabelTitle>
          <div className="p-3 rounded-lg bg-muted/30 border border-border/50 space-y-3">
            {/* Phase bar */}
            <div className="flex h-2 rounded-full overflow-hidden bg-muted" aria-hidden="true">
              {buildPct !== null && (
                <>
                  <div className="bg-info" style={{ width: `${buildPct}%` }} />
                  <div className="bg-info/40" style={{ width: `${100 - buildPct}%` }} />
                </>
              )}
            </div>

            {/* Build phase */}
            <div className="flex items-start gap-3">
              <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-sm bg-info" aria-hidden="true" />
              <div className="flex-1">
                <div className="flex justify-between gap-3">
                  <span className="text-sm font-medium text-foreground">Filling pipelines</span>
                  <span className="tabular-nums text-sm text-foreground">
                    {fmtHours(buildHours)}h
                    {buildPct !== null && <span className="text-muted-foreground"> · {buildPct}%</span>}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  Sourcing, resume review, recruiter screens
                </p>
              </div>
            </div>

            {/* Run phase */}
            <div className="flex items-start gap-3">
              <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-sm bg-info/40" aria-hidden="true" />
              <div className="flex-1">
                <div className="flex justify-between gap-3">
                  <span className="text-sm font-medium text-foreground">Moving candidates</span>
                  <span className="tabular-nums text-sm text-foreground">
                    {fmtHours(runHours)}h
                    {buildPct !== null && <span className="text-muted-foreground"> · {100 - buildPct}%</span>}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-1">
                  Scheduling, coordination, debriefs, offers
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Screen load: measured where the ATS recorded screens, assumed otherwise */}
        {screenLoad && (
          <div>
            <LabelTitle className={SECTION_HEADER}>Screen load</LabelTitle>
            <div className="p-3 rounded-lg bg-muted/30 border border-border/50 space-y-2" data-testid="screen-load">
              <div className="flex items-center justify-between gap-3 text-sm">
                <span className="text-muted-foreground">
                  {screenLoad.source === 'observed'
                    ? `${screenLoad.screensPerWeek} screens/wk × ${screenLoad.screenMinutes + screenLoad.overheadMinutes} min`
                    : 'Modelled screen hours'}
                </span>
                {/* The arithmetic rides in the tooltip; the sentence below is the explanation. */}
                <span
                  className="tabular-nums text-foreground"
                  title={screenLoad.source === 'assumed' ? screenLoad.steps[0]?.formula : undefined}
                  data-testid="screen-load-hours"
                >
                  {fmtHours(screenLoad.hoursPerWeek)}h
                  {(screenLoad.estimatedHoursPerWeek ?? 0) > 0 && (
                    <span className="text-muted-foreground">, {fmtHours(screenLoad.estimatedHoursPerWeek ?? 0)}h estimated</span>
                  )}
                </span>
              </div>
              {screenLoad.source === 'observed' && (screenLoad.estimatedHoursPerWeek ?? 0) > 0 && (
                <p className="text-xs text-muted-foreground" data-testid="screen-load-estimated">
                  {estimatedScreenSentence(screenLoad)}
                </p>
              )}
              {screenLoad.source === 'observed' && onOpenScreens && (screenLoad.screens?.length ?? 0) > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenScreens(screenLoad.screens ?? [], screenLoad.windowWeeks)}
                  className="text-xs text-primary hover:underline min-h-[44px] md:min-h-0"
                  aria-label={`See the ${screenLoad.screens?.length} screens held in the last ${screenLoad.windowWeeks} full weeks`}
                >
                  See the {screenLoad.screens?.length} {screenLoad.screens?.length === 1 ? 'screen' : 'screens'} held
                </button>
              )}
              {screenLoad.source === 'assumed' && (
                <p className="text-sm text-foreground" data-testid="screen-load-assumed-reason">
                  {assumedScreenLoadSentence(screenLoad)}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className={`px-1.5 py-0.5 rounded ${sourceLabel(screenLoad.source === 'observed' ? 'observed' : 'config').cls}`}>
                  {screenLoad.source}
                </span>
                {screenLoad.source === 'observed' && screenLoad.headroomScreens !== null && (
                  <span className="text-muted-foreground">
                    Room for {screenLoad.headroomScreens} more {screenLoad.headroomScreens === 1 ? 'screen' : 'screens'} this week
                  </span>
                )}
              </div>
              {screenLoad.source === 'assumed' ? (
                <p className="text-xs text-muted-foreground pt-2 border-t border-border/50">
                  Minutes per screen are the capacity model&apos;s defaults ({screenLoad.screenMinutes} min screen
                  + {screenLoad.overheadMinutes} min review and scheduling).
                </p>
              ) : (
                <ul className="space-y-2 pt-2 border-t border-border/50">
                  {screenLoad.steps.map((step, i) => {
                    const sl = sourceLabel(step.source);
                    return (
                      <li key={i} className="text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-foreground">{stepLabel(step.label)}</span>
                          <span className=" text-foreground tabular-nums">{step.value}</span>
                        </div>
                        <div className="tabular-nums text-muted-foreground break-words">{step.formula}</div>
                        {step.sourceDetail && (
                          <div className="text-muted-foreground">
                            {step.sourceDetail}{' '}
                            <span className={`px-1 rounded ${sl.cls}`}>{sl.text}</span>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}

        {/* Activity Breakdown */}
        <div>
          <LabelTitle className={SECTION_HEADER}>Activity breakdown</LabelTitle>
          <div className="p-3 rounded-lg bg-muted/30 border border-border/50 space-y-2">
            {Object.entries(activityBreakdown).map(([activity, hours]) => (
              <div key={activity} className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground capitalize">{activity}</span>
                <span className="tabular-nums text-foreground">
                  {fmtHours(hours)}h
                  {activity === 'screens' && screenLoad?.source === 'observed' && (screenLoad.estimatedHoursPerWeek ?? 0) > 0 && (
                    <span className="text-muted-foreground">, {fmtHours(screenLoad.estimatedHoursPerWeek ?? 0)}h estimated</span>
                  )}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Bottlenecks */}
        {bottlenecks.length > 0 && (
          <div>
            <LabelTitle className={`${SECTION_HEADER} flex items-center gap-2`}>
              <AlertTriangle className="w-5 h-5 text-warning" />
              Bottlenecks
            </LabelTitle>
            <div className="space-y-2">
              {bottlenecks.map((bottleneck, idx) => (
                <div key={idx} className="p-3 rounded-lg bg-muted/30 border border-border/50">
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-foreground">{bottleneck.description}</span>
                    <span className="tabular-nums text-xs text-warning">+{Math.round(bottleneck.impactHours)}h</span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {bottleneck.reqIds.length} req{bottleneck.reqIds.length !== 1 ? 's' : ''} affected
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Req-by-Req Breakdown */}
        <div>
          <LabelTitle className={`${SECTION_HEADER} flex items-center gap-2`}>
            <Calculator className="w-5 h-5" />
            Requisitions ({reqBreakdowns.length})
          </LabelTitle>
          <div className="space-y-2 max-h-[400px] overflow-y-auto">
            {reqBreakdowns.map((req) => {
              const isExpanded = expandedReqs.has(req.reqId);
              const reqConf = confidenceBadge(req.provenance.confidence);
              return (
                <div key={req.reqId} className="rounded-lg bg-muted/30 border border-border/50 overflow-hidden">
                  {/* Req header — clickable to expand; its title opens the role
                      page. The header's button covers it and the title sits above. */}
                  <div className="relative w-full min-h-[44px] text-left p-3 hover:bg-muted/50 transition-colors">
                  <button
                    type="button"
                    onClick={() => toggleReqExpand(req.reqId)}
                    aria-expanded={isExpanded}
                    aria-label={`${req.reqTitle}: ${isExpanded ? 'hide' : 'show'} the calculation`}
                    className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
                  />
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm font-medium text-foreground truncate flex-1 mr-2">
                        <LeaveWith onLeave={onClose} className="pointer-events-none relative [&_button]:pointer-events-auto">
                          <EntityLink kind="role" id={req.reqId} from="Capacity"><span className="min-w-0 truncate">{req.reqTitle}</span></EntityLink>
                        </LeaveWith>
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        {/* The phase is where the req's hours go, not a status: one neutral chip. */}
                        <span className="text-xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                          {PHASE_LABEL[req.phase] ?? req.phase}
                        </span>
                        {isExpanded ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
                      </div>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-muted-foreground">
                      <span>{req.currentPipelineCount} candidates</span>
                      <span className="tabular-nums">{fmtHours(req.totalHours)}h</span>
                      {req.complexityMultiplier > 1.5 && (
                        <span className="text-warning">x{req.complexityMultiplier} complexity</span>
                      )}
                      <span className="ml-auto inline-flex items-center gap-1">
                        <span className={`w-1.5 h-1.5 rounded-full ${reqConf.dot}`} />
                        {reqConf.label}
                      </span>
                    </div>
                  </div>

                  {/* Expanded provenance */}
                  {isExpanded && (
                    <div className="border-t border-border/50 px-3 py-2 bg-muted/20 space-y-1.5">
                      <TinyLabel className="mb-2">Calculation trace</TinyLabel>
                      {req.provenance.steps.map((step, i) => {
                        const src = sourceLabel(step.source);
                        return (
                          <div key={i} className="flex items-start gap-2 text-xs">
                            <span className={`shrink-0 px-1.5 py-0.5 rounded text-micro font-medium ${src.cls}`}>
                              {src.text}
                            </span>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-baseline justify-between gap-2">
                                <span className="text-sm text-foreground font-medium truncate">{stepLabel(step.label)}</span>
                                <span className="shrink-0 text-foreground tabular-nums">{step.value}</span>
                              </div>
                              <p className="text-muted-foreground truncate" title={step.formula}>{step.formula}</p>
                              {step.sourceDetail && (
                                <p className="text-muted-foreground truncate" title={step.sourceDetail}>{step.sourceDetail}</p>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {req.provenance.confidenceReasons.length > 0 && (
                        <div className="pt-1.5 border-t border-border/30">
                          <p className="text-micro text-muted-foreground mb-1">Confidence notes:</p>
                          {req.provenance.confidenceReasons.map((reason, i) => (
                            <p key={i} className="text-micro text-muted-foreground">- {reason}</p>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

      </div>
    </GlassDrawer>
  );
}

export default WorkloadExplainDrawerV2;
