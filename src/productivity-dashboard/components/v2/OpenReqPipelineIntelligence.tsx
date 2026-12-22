import React, { useCallback, useId, useMemo, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import type { ApplicationJourney, PipelineMetric, PipelineStage, ReqPipelineEvidence, StageEvidence, StageSignal } from '../../services/openReqPipelineEvidence';
import { PIPELINE_DETAIL_METRICS, PIPELINE_STAGES, journeyOutcome, pipelineStageSignal, pipelineTransitionOutlook, pipelineTransitionRate, stageMetricApplications, stageMetricValue } from '../../services/openReqPipelineEvidence';
import { gapExplanation, stageVolumeSentence, staleExplanation, transitionExplanation, upcomingInterviewExplanation } from '../../services/openReqPipelineExplain';
import type { Event } from '../../types/entities';
import type { SittingRuleOptions } from '../../services/interviewCalendarService';
import { Badge, Button, HelpPopoverButton, Segmented } from '../common/controls';
import { ROLE_PANEL_HELP } from '../../help/pageHelp';
import type { PipelineHealth } from '../../services/openReqPipelineHealth';
import { getNormalizedSource } from '../../services/enrichment/selectors';
import { useDashboard } from '../../hooks/dashboardContextObject';
import { useCompactPresentation } from '../../contexts/CompactPresentationContext';
import { evidenceLookup, evidenceRowOf, evidenceSection } from '../../services/evidenceRows';
import type { EvidenceLookup } from '../../services/evidenceRows';
import type { EvidenceSectionSpec, InterviewRoundFacts, JourneyOutcome } from '../../types/evidence';
import { applicationKey, interviewRoundsByApplication } from './openReqInterviewRounds';
import { useEvidence } from './evidence';
import { PanelTitle } from './HeadingsV2';
import { SourceMixBars } from './SourceMixBars';
import { useIsMobile } from '../../hooks/useIsMobile';
import { OddsTrackRecord } from './OddsTrackRecord';
import { PipelineApplicationsTable } from './PipelineApplicationsTable';
import { scrollParentOf, scrollToTopWithin } from './common/scrollWithin';

/** A stage a later stage already covers: done building pipeline here. */
const coveredShading = 'bg-success/5 text-success ring-1 ring-inset ring-success/20';

const healthShading = {
  success: 'bg-success/15 text-success ring-1 ring-inset ring-success/30',
  warning: 'bg-warning/15 text-warning ring-1 ring-inset ring-warning/30',
  danger: 'bg-destructive/15 text-destructive ring-1 ring-inset ring-destructive/30',
  neutral: 'bg-muted/50 text-foreground',
};

export const pipelineMetricDescription: Record<PipelineMetric, string> = {
  current: 'Each box shows the applications in a stage now and how many ever reached it. A box is the volume health of its own stage: green when the people in it alone are at least 80% likely to fill the remaining openings at historical rates, orange at 50–79%, red below 50%; once a later stage alone looks like enough, the stages before it show a check (covered, if rates hold). An empty box is grey, except the first gap: the first empty stage with fewer than 1 person expected from the stage before (red). Grey when rates are unknown, or the role is paused or has nothing to fill. Stale chips count individual applications. The role’s coverage is the badge under the row. The line under a box is the pass-through rate to the next stage, coloured against your target where one is set; Exp marks a rate taken from other roles’ history. ≈ is how many of the people in the stage now are expected to reach the next one, adjusted for source and feedback where supported. Every mark opens its applications.',
  stale: 'Verified stage age exceeds the historical median × your workspace threshold. Future booked interviews are excluded. — means the stage-entry date is not verified yet, so staleness cannot be judged, not that activity is missing; + means at least this many.',
  recent: 'Unique applications first observed or explicitly re-entering a stage in the last 7 days. Repeat interviews do not inflate this count. With incomplete history, first observation may be later than the actual entry.',
  ever: 'Unique applications ever observed in each stage in the loaded history, including people who progressed or left. Missing history is not reconstructed.',
  conversion: 'Observed progression beyond each stage among resolved outcomes; still-waiting people are excluded. Expected rates use other requisitions’ history. Skipped stages count as progression, not as visits to the skipped stage.',
};

/**
 * The key to the Current cells, drawn with the cells' own marks so a reader
 * matches a sample to a cell instead of decoding abbreviations.
 */
export function PipelineLegend({ className = '', brief = false, strip = false }: { className?: string; brief?: boolean;
  /** The key to a phone card's strip: a box is the stage now, a dot marks stale, and the rest is under Pipeline details. */
  strip?: boolean }) {
  // The landing's example draws no ≈ figure and no rate from other roles, so its key leaves them out.
  const compact = useCompactPresentation();
  const item = 'flex items-center gap-2';
  const sample = 'shrink-0 text-xs tabular-nums';
  if (strip) {
    // Every sample in one column, so the words start at one edge.
    const swatch = 'inline-flex w-7 shrink-0 items-center justify-center';
    return <div className={`space-y-3 ${className}`}>
      <ul aria-label="How to read the pipeline boxes" className="flex flex-col items-start gap-y-2 text-xs text-muted-foreground">
        <li className={item}><span aria-hidden="true" className={swatch}><span className={`${sample} rounded-md bg-muted/50 px-1.5 py-0.5 font-semibold text-foreground`}>3</span></span>in the stage now</li>
        <li className={item}><span aria-hidden="true" className={swatch}><span className={`h-3 w-3 rounded-sm ${healthShading.success}`} /></span>green: the people in it alone are at least 80% likely to fill the role</li>
        <li className={item}><span aria-hidden="true" className={swatch}><span className={`inline-flex h-3 w-3 items-center justify-center rounded-sm ${coveredShading}`}><Check className="h-2.5 w-2.5" /></span></span>check: a later stage alone is already enough (covered)</li>
        <li className={item}><span aria-hidden="true" className={`${swatch} gap-0.5`}><span className={`h-3 w-3 rounded-sm ${healthShading.warning}`} /><span className={`h-3 w-3 rounded-sm ${healthShading.danger}`} /></span>orange 50–79% likely, red under 50%</li>
        <li className={item}><span aria-hidden="true" className={swatch}><span className={`${sample} rounded-md px-1.5 py-0.5 font-semibold ${healthShading.danger}`}>0</span></span>a red 0 is a gap: the first empty stage, with under 1 person expected from the stage before</li>
        <li className={item}><span aria-hidden="true" className={swatch}><span className={`h-3 w-3 rounded-sm ${healthShading.neutral} ring-1 ring-inset ring-border`} /></span>grey: not judged (rates unknown, or the role is paused or has nothing to fill)</li>
        <li className={item}><span aria-hidden="true" className={swatch}><span className="h-2 w-2 rounded-full bg-warning" /></span>someone in the stage has waited longer than usual (stale)</li>
      </ul>
      <p className="text-xs leading-relaxed text-muted-foreground">The role’s coverage is the badge above the boxes. Details shows how many ever reached each stage, the rate to the next one and the expected arrivals.</p>
    </div>;
  }
  // The page's always-on key: three plain items. The rest is in "How to read this view".
  if (brief) return <ul aria-label="How to read the pipeline cells" className={`flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground ${className}`}>
    <li className={item}><span aria-hidden="true" className={`${sample} rounded-md bg-muted/50 px-2 py-0.5 font-semibold text-foreground`}>3<span className="font-normal text-muted-foreground">/10</span></span>in stage now / ever reached</li>
    <li className={item}><span aria-hidden="true" className={`h-3 w-3 shrink-0 rounded-sm ${healthShading.success}`} />green = enough if rates hold</li>
    <li className={item}><span aria-hidden="true" className={`h-3 w-3 shrink-0 rounded-sm ${healthShading.danger}`} />red gap = nobody coming</li>
  </ul>;
  return <ul aria-label="How to read the pipeline cells" className={`flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground ${className}`}>
    <li className={item}><span aria-hidden="true" className={`${sample} rounded-md bg-muted/50 px-2 py-0.5 font-semibold text-foreground`}>3<span className="font-normal text-muted-foreground">/10</span></span>now / ever reached</li>
    <li className={item}><span aria-hidden="true" className={`${sample} inline-flex items-center gap-0.5`}><span className="h-px w-2.5 bg-current opacity-40" />33%<span className="h-px w-2.5 bg-current opacity-40" />›</span>moved to the next stage, coloured against target</li>
    {!compact && <li className={item}><span aria-hidden="true" className="shrink-0 text-xs font-medium tabular-nums text-foreground">≈2</span>expected at the next stage</li>}
    {!compact && <li className={item}><span aria-hidden="true" className={sample}>Exp</span>rate from other roles</li>}
    <li className={item}><span aria-hidden="true" className="flex shrink-0 gap-0.5">{[healthShading.success, healthShading.warning, healthShading.danger, healthShading.neutral].map(shade => <span key={shade} className={`h-3 w-3 rounded-sm ${shade}`} />)}</span>box = its stage's volume: green enough on its own if rates hold · orange/red short · check: covered by a later stage · red gap: first empty stage with under 1 expected · grey not judged</li>
    <li className={item}>role coverage is the badge under the row</li>
  </ul>;
}

/** A count with its noun, singular for one: "1 accepted offer", "3 accepted offers". */
const counted = (count: number, one: string, many: string) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

/**
 * The stage the Pipeline tab opens on when none was asked for: the first
 * stage on screen that has applications in it now, else Review.
 */
export function defaultPipelineStage(evidence: ReqPipelineEvidence): PipelineStage {
  const visible = evidence.stages.filter(stage => !evidence.visibleStageKeys || evidence.visibleStageKeys.includes(stage.key));
  return visible.find(stage => stage.current.length > 0)?.key ?? PIPELINE_STAGES[0].key;
}

/** A cohort, worded for a drawer title exactly as the metric switch words it. */
type StageCohort = Exclude<PipelineMetric, 'conversion'>;
const STAGE_COHORT_TITLE: Record<StageCohort, string> = {
  current: 'current',
  ever: 'ever reached',
  stale: 'stale',
  recent: 'added in 7 days',
};

/** The same cohort as one sentence, so the drawer says what the rows are. */
const STAGE_COHORT_SENTENCE: Record<StageCohort, (label: string) => string> = {
  current: label => `Applications currently in ${label}`,
  ever: label => `Applications ever recorded in ${label}`,
  stale: label => `Applications in ${label} with verified stale wait times`,
  recent: label => `Applications added to ${label} in the last 7 days`,
};

/**
 * The store behind the evidence rows — requisition, recruiter, hiring manager.
 * One hook so a screen rendering many cells indexes it once, and so tests have
 * a single place to mock the dashboard.
 */
function useOpenReqEvidenceLookup(): { lookup: EvidenceLookup; events: readonly Event[]; sittingRules: SittingRuleOptions } {
  // The store that keeps review queues: Open Req Status opens their rows too.
  const { state, storeWithReviewQueues, bookedKits } = useDashboard();
  const { requisitions, users, events } = storeWithReviewQueues ?? state.dataStore;
  const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  // The org's switch for interviews recorded by scorecard alone; unset means on.
  const countScorecardOnly = state.dataStore?.config?.countScorecardOnlyInterviews ?? true;
  const timezone = state.dataStore?.config?.timezone;
  const interviewSteps = state.dataStore?.config?.interviewSteps;
  const sittingRules = useMemo<SittingRuleOptions>(() => ({ countScorecardOnly, timezone, interviewSteps, bookedKits }), [countScorecardOnly, timezone, interviewSteps, bookedKits]);
  return { lookup, events: events ?? NO_EVENTS, sittingRules };
}
const NO_EVENTS: Event[] = [];

/**
 * One section per recorded source, biggest first. Every application in the
 * cohort lands in exactly one section, so the section counts add up to the
 * number on the cell. `getNormalizedSource` answers 'Unknown' rather than
 * guessing a channel. With `rounds` (read once for the whole drawer, so every
 * section shows the same columns) each row carries how its interviews went.
 * Everyone who ever reached the stage also carries what became of them.
 */
function stageSourceSections(stage: StageEvidence, cohort: StageCohort, lookup: EvidenceLookup, rounds: Map<string, InterviewRoundFacts[]> | null = null) {
  const bySource = new Map<string, ApplicationJourney[]>();
  for (const journey of stageMetricApplications(stage, cohort)) {
    const channel = getNormalizedSource(journey.candidate);
    const bucket = bySource.get(channel);
    if (bucket) bucket.push(journey); else bySource.set(channel, [journey]);
  }
  return [...bySource]
    .sort((first, second) => second[1].length - first[1].length || first[0].localeCompare(second[0]))
    .map(([name, journeys]) => evidenceSection(name, name, journeys.map(journey => ({
      ...evidenceRowOf(journey.candidate, lookup, {
        at: journey.reached.get(stage.key)?.first ?? null,
        stage: stage.label,
      }),
      ...(rounds ? { interviewRounds: rounds.get(applicationKey(journey.candidate)) ?? [] } : {}),
      ...(cohort === 'ever' ? { journeyOutcome: journeyOutcome(journey, stage.key) } : {}),
    })), 'Entered', rounds ? 'stageScorecards' : 'source'));
}

/** What became of the people who reached a stage, in the order the drawer's line names them. */
const OUTCOME_GROUPS: { kinds: JourneyOutcome['kind'][]; words: string | ((stage: string) => string); tone: string }[] = [
  { kinds: ['hired'], words: 'hired', tone: 'text-success' },
  { kinds: ['declined'], words: 'declined the offer', tone: 'text-warning' },
  { kinds: ['withdrew'], words: 'withdrew', tone: 'text-warning' },
  { kinds: ['rejected'], words: 'rejected', tone: 'text-destructive' },
  { kinds: ['transferred'], words: 'moved to another role', tone: 'text-foreground' },
  { kinds: ['here'], words: stage => `still at ${stage}`, tone: 'text-foreground' },
  { kinds: ['moved'], words: 'still in process in another stage', tone: 'text-foreground' },
  { kinds: ['closed'], words: 'closed with no outcome recorded', tone: 'text-muted-foreground' },
];

/** "Of 2 who reached Offer: 1 declined the offer · 1 rejected · none hired". */
function OutcomeTally({ stage, journeys }: { stage: StageEvidence; journeys: ApplicationJourney[] }) {
  const counts = new Map<JourneyOutcome['kind'], number>();
  for (const journey of journeys) { const kind = journeyOutcome(journey, stage.key).kind; counts.set(kind, (counts.get(kind) ?? 0) + 1); }
  const groups = OUTCOME_GROUPS.map(group => ({ ...group, words: typeof group.words === 'function' ? group.words(stage.label) : group.words, count: group.kinds.reduce((sum, kind) => sum + (counts.get(kind) ?? 0), 0) })).filter(group => group.count > 0);
  const hired = counts.get('hired') ?? 0;
  return <p data-outcome-tally className="text-sm text-foreground">
    <span className="font-medium">Of {journeys.length.toLocaleString()} who reached {stage.label}:</span>{' '}
    {groups.map((group, index) => <React.Fragment key={group.words}>{index > 0 && ' · '}<span className={group.tone}>{group.count.toLocaleString()} {group.words}</span></React.Fragment>)}
    {hired === 0 && <>{' · '}<span className="text-muted-foreground">none hired</span></>}
  </p>;
}

/** Badge tone for a whole-role coverage tone. Neutral coverage gets no badge. */
export const HEALTH_BADGE = { success: 'success', warning: 'warning', danger: 'destructive' } as const;

/**
 * The role's coverage badge, as the cells draw it under their row, for a page
 * that shows it in the panel header instead (pass `coverageShown` to the cells
 * so they keep it for screen readers only). Nothing for neutral coverage or a
 * role without a coverage verdict, as under the cells.
 */
export function PipelineCoverageBadge({ health }: { health?: PipelineHealth }) {
  if (!health || health.tone === 'neutral') return null;
  return <span title={health.detail}><Badge tone={HEALTH_BADGE[health.tone]}>Role coverage · {health.label}</Badge></span>;
}

let oneDecimal: Intl.NumberFormat | undefined;
/**
 * The ≈ figure at one decimal for a role's labelled cells ("≈7.5"): display
 * only, the outlook keeps its own label. A figure under 1 never rounds up to 1,
 * and a small one never reads as 0.
 */
function roundedOutlookLabel(outlook: { expected: number | null; label: string }) {
  const { expected } = outlook;
  if (expected === null) return outlook.label;
  if (expected > 0 && expected < 0.05) return '<0.1';
  if (expected < 1 && expected >= 0.95) return '<1';
  return (oneDecimal ??= new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })).format(expected);
}

/** "≈1.8", but a bound ("<1") is already a figure, so it reads "<1" without the ≈. */
function approx(shown: string) {
  return shown.startsWith('<') ? shown : `≈${shown}`;
}

/**
 * The line under a box: the pass-through rate to the next stage, then the
 * next-stage yield. `expRow` and `yieldRow` say whether any stage in the row
 * draws that line, so every column keeps the same rows and the numbers line up
 * across the role; a row where no stage has one draws none.
 */
function PipelineTransition({ stage, expRow, yieldRow, compact = false, everyWidth = false, inline = false, labelled = false, onExplain }: { stage: StageEvidence; expRow: boolean; yieldRow: boolean;
  /** The landing's example: this role's own rates only (no estimate from other roles), no hover text, and no line on a phone unless `everyWidth`. */
  compact?: boolean;
  /** Draw the compact line on a phone too: a role page's cells, which carry their stage names (`labelled`). */
  everyWidth?: boolean;
  /** A phone's stage list: the same button as one line of words ("43% to HM screen · ≈1.33 expected") beside the box. */
  inline?: boolean;
  /** A role's own cells (PipelineCells `labelled`): "other roles" in words, and the ≈ figure at one decimal. */
  labelled?: boolean; onExplain: () => void }) {
  const transition = stage.transition;
  if (!transition) return null;
  const rate = pipelineTransitionRate(stage);
  const outlook = pipelineTransitionOutlook(stage);
  // No rate at all: the connector stays, faint, with nothing written on it.
  const measured = rate.label !== '—' && !(compact && rate.expected);
  const showYield = !compact;
  const color = { success: 'text-success', warning: 'text-warning', danger: 'text-destructive', neutral: 'text-muted-foreground' }[outlook.tone];
  const hasYield = showYield && stage.current.length > 0 && outlook.expected !== null;
  const shownYield = labelled ? roundedOutlookLabel(outlook) : outlook.label;
  const unavailable = stage.current.length > 0 && !hasYield ? <span className="sr-only">Estimate unavailable from {stage.label} to {transition.destination}.</span> : null;
  const label = compact ? `${stage.label} to ${transition.destination}: ${measured ? `${rate.label} moved on` : 'no rate on this role yet'}. See who` : `${stage.label} to ${transition.destination}: ${measured ? `${rate.label}${rate.expected ? ' expected from other roles’ history' : ' observed'}. ${outlook.comparison}` : 'no pass-through rate yet'}${hasYield ? `. About ${outlook.label} expected to reach ${transition.destination}` : ''}. How this is worked out`;
  const title = compact ? undefined : measured ? `${stage.label} → ${transition.destination}: ${rate.label}${rate.expected ? ' expected' : ' observed'}. ${outlook.comparison}. A skipped stage counts as progress.` : `${stage.label} → ${transition.destination}: no pass-through rate yet. A skipped stage counts as progress.`;
  // Two parts: the rate to the next stage (with "other roles" where it is
  // their history, the wide grid's Exp), then the ≈ figure, which stays whole
  // and starts its own line when the two do not fit.
  if (inline) return <button type="button" onClick={onExplain} aria-label={label} title={title} className="relative -my-3.5 inline-flex min-w-0 flex-wrap items-center gap-x-3 rounded py-3.5 text-left text-xs leading-4 tabular-nums hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
    <span className="min-w-0"><span data-ptr-health={outlook.tone} className={measured ? `font-medium ${color}` : 'text-muted-foreground'}>{measured ? rate.label : 'No rate yet'}</span><span className="text-muted-foreground"> to {transition.destination === 'Accepted' ? 'an accepted offer' : transition.destination}</span>{measured && rate.expected && <span className="whitespace-nowrap text-muted-foreground"> (other roles)</span>}</span>
    {hasYield && <span className="whitespace-nowrap text-muted-foreground"><span className="text-xs font-medium text-foreground">{approx(shownYield)}</span> expected</span>}
  </button>;
  // The whole line is one button: it opens how the rate, its colour and the ≈
  // figure were worked out, with the applications behind each count.
  return <button type="button" onClick={onExplain} aria-label={label} className={`mt-2 ${compact && !everyWidth ? 'hidden sm:block' : 'block'} min-h-11 w-full min-w-0 rounded text-xs tabular-nums hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50`}>
    <span data-ptr-health={outlook.tone} title={title} className={`block ${measured ? color : 'text-muted-foreground'}`}>
      <span className="flex items-center gap-0.5">
        <span aria-hidden="true" className={`h-px min-w-0 flex-1 bg-current ${measured ? 'opacity-40' : 'opacity-20'}`} />
        {measured && <><span className="shrink-0 whitespace-nowrap">{rate.label}</span><span aria-hidden="true" className="h-px min-w-0 flex-1 bg-current opacity-40" /></>}
        <span aria-hidden="true" className={measured ? undefined : 'opacity-40'}>›</span>
      </span>
      {!compact && <span className="sr-only">{measured ? `${outlook.comparison}.` : 'No pass-through rate yet.'}</span>}
      {expRow && <span className="block h-4 whitespace-nowrap text-muted-foreground">{rate.expected ? labelled ? 'other roles' : 'Exp' : '\u00a0'}</span>}
    </span>
    {hasYield
      ? <span data-next-stage-yield title={`${outlook.label} expected to reach ${transition.destination} from ${counted(stage.current.length, 'current candidate', 'current candidates')}. ${transition.projection ? `${transition.projection.sourceModeled} source-matched; ${transition.projection.feedbackModeled} feedback-matched; ${transition.projection.modeled}/${transition.projection.total} modeled. Uses individual historical estimates, not the actual pass-through rate above.` : 'Current count × unrounded pass-through rate.'} Excludes future sourcing and candidates already further along.`} className="block h-4 text-xs font-medium text-foreground"><span aria-hidden="true">{approx(shownYield)}</span><span className="sr-only">Approximately {outlook.label} candidates expected from {stage.label} to {transition.destination}.</span></span>
      : yieldRow ? <span className="block h-4">{unavailable}</span> : unavailable}
    <span className="sr-only">to {transition.destination}</span>
  </button>;
}

/**
 * A mark's rows as the landing's example shows them: who, when, which role,
 * stage and source, with the section's own figure; the method line on each
 * row (its "Why") stays in the app.
 */
function plainSection(section: EvidenceSectionSpec): EvidenceSectionSpec {
  return { ...section, shape: 'source', rows: section.rows.map(row => ({ ...row, reason: null, ...(section.measureHeader ? {} : { measure: undefined }) })) };
}

/**
 * Current applications in a stage whose stage-entry date is not verified yet.
 * Staleness is a waiting time, so an unverified entry date cannot be judged —
 * that, and not an empty stage, is what the stale cell's dash means.
 */
const unverifiedTiming = (stage: StageEvidence) => Math.max(0, stage.current.length - stage.assessed);

/**
 * `labelled` keeps each stage's name under its cell at every width: the Open
 * Req Status table names the stages in its header on wide screens, a drawer
 * or role page has no header to lean on.
 */
export function PipelineCells({ evidence, metric, onSelect, health, roleTitle, labelled = false, assessGaps = true, variant = 'full', coverageShown = false, selectedStage }: { evidence: ReqPipelineEvidence; metric: PipelineMetric; onSelect: (stage: PipelineStage) => void; health?: PipelineHealth; roleTitle?: string; labelled?: boolean;
  /** False for a role the pipeline is not assessed for (pipelineNotAssessed: paused, nothing to fill): no stage gaps. */
  assessGaps?: boolean;
  /**
   * `strip`: a phone card's one row of boxes, each the same button as the
   * full cell; the rates and marks are the full cells' (a phone draws those
   * as one stage per row). The card shows the role's coverage beside its
   * counts, so the strip keeps it for screen readers only.
   */
  variant?: 'full' | 'strip';
  /** The coverage badge is already on screen (a phone card's counts line; a role's labelled cells, in the panel header): keep it for screen readers only. */
  coverageShown?: boolean;
  /**
   * The boxes pick a stage (the role detail's Pipeline section): a box calls
   * `onSelect` in place of opening its drawer, says whether it is the one
   * picked (aria-pressed), and the picked one is outlined. null: none picked
   * (a stage the row does not draw). Absent, as everywhere else: a box opens
   * its applications in the shared drawer.
   */
  selectedStage?: PipelineStage | null }) {
  const healthId = useId();
  // On the public landing: the boxes, the rates between them, the stale and
  // gap marks and the role's coverage; the estimates and their method stay in the app.
  const compact = useCompactPresentation();
  // A phone (below 768) lists the full cells one stage per row: the box, its
  // name, the line to the next stage and the marks, in words that fit. The
  // landing's example keeps its grid (and its own 640).
  const phone = useIsMobile(compact ? 640 : undefined);
  const picking = selectedStage !== undefined;
  // The picked box: an outline round it and its name in full weight, so it reads without colour.
  const pickedRing = (stage: StageEvidence) => picking && stage.key === selectedStage ? ' ring-2 ring-primary' : '';
  const pickedName = (stage: StageEvidence) => picking && stage.key === selectedStage ? 'font-semibold text-foreground' : 'text-muted-foreground';
  const { openEvidence } = useEvidence();
  const { lookup, events, sittingRules } = useOpenReqEvidenceLookup();
  const req = evidence.reqId ? lookup.reqById.get(evidence.reqId) : undefined;
  const displayMetric = metric === 'conversion' ? 'current' : metric;
  const subtitle = roleTitle || 'Open req status';
  // Every cell opens the shared evidence drawer over the rows it counted, one
  // section per recorded source, with the full stage view one button away. A
  // stale cohort whose timing is unverified says so in the title when it has
  // no rows at all, and in the description whenever some are unaccounted for,
  // so an empty drawer is never read as "nothing is waiting here".
  const openStage = useCallback((stage: StageEvidence, cohort: StageCohort, signal?: StageSignal) => {
    const volumeNote = signal ? stageVolumeSentence(stage, signal) : null;
    const unverified = cohort === 'stale' ? unverifiedTiming(stage) : 0;
    const rows = stageMetricApplications(stage, cohort);
    // How each application's interviews went, by the calendar's own panel
    // rule. Shown once anyone here has a round held; the landing's example
    // keeps its plainer rows.
    const rounds = compact ? null : interviewRoundsByApplication(rows, stage.key, events, lookup, new Date(), sittingRules);
    const sections = stageSourceSections(stage, cohort, lookup, rounds?.size ? rounds : null);
    // The picture first: which channels the cohort came from, and the switch
    // between who is here now and everyone who ever reached the stage. A bar
    // jumps to that source's rows below.
    const cohortOptions = [
      { value: 'current' as const, label: `Current · ${stage.current.length.toLocaleString()}` },
      ...(stage.key !== 'Other' ? [{ value: 'ever' as const, label: `Ever reached · ${stage.ever.length.toLocaleString()}` }] : []),
      ...(cohort === 'stale' ? [{ value: 'stale' as const, label: `Stale · ${stage.stale.length.toLocaleString()}` }] : cohort === 'recent' ? [{ value: 'recent' as const, label: `Added in 7 days · ${stage.recent.length.toLocaleString()}` }] : []),
    ];
    const judged = signal?.covered?.volume ?? signal?.volume;
    const summary = <div className="space-y-3">
      {cohortOptions.length > 1 && <Segmented ariaLabel="Source mix cohort" size="sm" value={cohort} options={cohortOptions} onChange={value => openStage(stage, value, signal)} />}
      {cohort === 'ever' && rows.length > 0 && <OutcomeTally stage={stage} journeys={rows} />}
      {sections.length > 0
        ? <SourceMixBars sources={sections.map(section => ({ name: section.label, count: section.rows.length }))} total={rows.length} compact onSelect={name => { const target = document.querySelector<HTMLElement>(`[data-evidence-section="${CSS.escape(name)}"]`); if (!target) return; scrollToTopWithin(target, { behavior: 'smooth' }); target.focus({ preventScroll: true }); }} />
        : <p className="text-sm text-muted-foreground">No applications in this cohort.</p>}
      {/* The box's colour is an estimate: how the same colour turned out before. */}
      {!compact && judged && judged.health.tone !== 'neutral' && stage.current.length > 0 && <OddsTrackRecord box="stage" tone={judged.health.tone} lookup={lookup} />}
    </div>;
    return openEvidence({
      summary,
      title: unverified && !rows.length
        ? `${stage.label} · timing unverified for ${unverified.toLocaleString()} of ${stage.current.length.toLocaleString()}`
        : `${stage.label} · ${rows.length.toLocaleString()} ${STAGE_COHORT_TITLE[cohort]}`,
      subtitle,
      description: compact
        ? `${STAGE_COHORT_SENTENCE[cohort](stage.label)}${roleTitle ? ` for ${roleTitle}` : ''}, by source.`
        : `${volumeNote ? `${volumeNote} ` : ''}${STAGE_COHORT_SENTENCE[cohort](stage.label)}${roleTitle ? ` for ${roleTitle}` : ''}, grouped by recorded source.${unverified ? ` Stage-entry timing is not verified yet for ${unverified.toLocaleString()} of ${stage.current.length.toLocaleString()} current applications, so they cannot be flagged stale; that is not missing activity.` : ''}`,
      sections,
      note: compact ? undefined : `Stage age is shown in the full stage details. Names stay in Greenhouse unless the ATS supplied them.${rounds?.size ? ' Scorecards: the interviews held up to this stage, latest first, one dot per scorecard due on each interview (green yes, red no, grey no decision or none recorded, hollow not filed). Select a row\'s scorecards to see each interviewer.' : ''}${cohort === 'ever' ? ' Outcome: what the ATS recorded after the stage (hired, declined the offer, withdrew, rejected, still in process), with its reason label for a decline, withdrawal or rejection.' : ''}`,
      actions: [{ label: 'View full stage details', onSelect: () => onSelect(stage.key) }],
    });
  }, [compact, events, lookup, onSelect, openEvidence, roleTitle, sittingRules, subtitle]);
  const stageDetails = (stage: StageEvidence) => [{ label: 'View full stage details', onSelect: () => onSelect(stage.key) }];
  // The marks under a box each explain themselves in the same drawer.
  const openStale = (stage: StageEvidence) => {
    const explained = staleExplanation(stage, evidence, lookup, roleTitle);
    // "N stale" opens those N: anyone past the line with an interview booked, or not judged, is in the description's words, not in the rows.
    if (!compact) { openEvidence({ ...explained, sections: explained.sections.filter(section => section.key === 'stale'), subtitle, actions: stageDetails(stage) }); return; }
    // The landing's example: one plain line and who has waited, without the method.
    const lines = new Set(stage.stale.map(journey => journey.stageBaseline && evidence.staleRatio != null ? `${Math.round(journey.stageBaseline.medianDays * evidence.staleRatio)}|${Math.round(journey.stageBaseline.medianDays)}` : ''));
    const [past, usual] = lines.size === 1 ? [...lines][0].split('|') : ['', ''];
    const n = stage.stale.length;
    openEvidence({
      title: explained.title,
      subtitle,
      description: past
        ? `${n.toLocaleString()} ${n === 1 ? 'person has' : 'people have'} waited in ${stage.label} more than ${past} days; usual is ${usual}.`
        : `${n.toLocaleString()} ${n === 1 ? 'person has' : 'people have'} waited in ${stage.label} longer than usual.`,
      sections: explained.sections.filter(section => section.key === 'stale').map(plainSection),
      actions: stageDetails(stage),
    });
  };
  const openUpcoming = (stage: StageEvidence) => openEvidence({ ...upcomingInterviewExplanation(stage, lookup, events, new Date(), roleTitle, sittingRules), subtitle, actions: stageDetails(stage) });
  const openTransition = (stage: StageEvidence) => {
    const explained = transitionExplanation(stage, lookup, req, roleTitle);
    if (!explained) return;
    const { lines, ...request } = explained;
    if (compact && stage.transition) {
      // The landing's example: who moved on and who left, in one line over the rows.
      const { observed, resolved, destination } = stage.transition;
      // The title says what the line says: this role's own rate, or none yet
      // (the compact line never draws a rate taken from other roles).
      const rate = pipelineTransitionRate(stage);
      openEvidence({
        title: `${stage.label} → ${destination} · ${rate.label !== '—' && !rate.expected ? rate.label : 'no rate on this role yet'}`,
        subtitle,
        description: resolved
          ? `${observed.toLocaleString()} of ${resolved.toLocaleString()} who left ${stage.label} on this role reached ${destination === 'Accepted' ? 'an accepted offer' : destination}.`
          : `No one on this role has left ${stage.label} yet.`,
        sections: request.sections.filter(section => ['reached', 'skipped', 'exited'].includes(section.key)).map(section => plainSection({ ...section, measureHeader: undefined })),
        actions: stageDetails(stage),
      });
      return;
    }
    openEvidence({
      ...request, subtitle, actions: stageDetails(stage),
      summary: <ul className="space-y-2 text-sm text-foreground">{lines.map(line => <li key={line} className="leading-relaxed">{line}</li>)}</ul>,
    });
  };
  const openGap = (stage: StageEvidence, from: StageEvidence) => {
    const explained = gapExplanation(stage, from, lookup, req, roleTitle);
    const people = from.current.length;
    // The landing's example: the gap in one plain line, without the rule.
    openEvidence(compact
      ? { title: explained.title, subtitle, actions: stageDetails(from), sections: explained.sections.map(section => plainSection({ ...section, measureHeader: undefined })),
        description: people
          ? `No one is in ${stage.label} yet, and the ${people === 1 ? 'one person' : `${people.toLocaleString()} people`} in ${from.label} may not move on.`
          : `No one is in ${stage.label} or ${from.label} yet.` }
      : { ...explained, subtitle, actions: stageDetails(from) });
  };
  const stages = evidence.stages.filter(stage => !evidence.visibleStageKeys || evidence.visibleStageKeys.includes(stage.key));
  const expRow = !compact && stages.some(stage => stage.transition && pipelineTransitionRate(stage).expected);
  const yieldRow = !compact && stages.some(stage => stage.transition && stage.current.length > 0 && pipelineTransitionOutlook(stage).expected !== null);
  // The earliest stage whose people alone are enough: everything before it is covered.
  const coveringStage = displayMetric === 'current' && stages.length > 1 ? stages.map((_, index) => pipelineStageSignal(stages, index, assessGaps).covered).find(Boolean) ?? null : null;
  const hiddenUnmapped = evidence.visibleStageKeys && !evidence.visibleStageKeys.includes('Other') ? evidence.stages.find(stage => stage.key === 'Other') : undefined;
  // A mark under a box is a full-width button with a 44px target; the chip
  // inside keeps its size.
  const mark = 'mt-1 block min-h-11 w-full min-w-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50';
  // A row that carries a gap or a stale mark: on the landing a green coverage
  // verdict beside it would read as a contradiction, so it stays out.
  const flagged = stages.some((stage, index) => stage.stale.length > 0 || (displayMetric === 'current' && pipelineStageSignal(stages, index, assessGaps).gap));
  // One stage's box, worked out once for every layout: its tone, its marks and
  // the words a hover and a screen reader get.
  const facts = (stage: StageEvidence, index: number) => {
    const total = stage.key === 'Other' ? '—' : stage.ever.length.toLocaleString();
    const countLabel = displayMetric === 'current' ? `${stage.current.length.toLocaleString()} current / ${total} ever reached` : `${stageMetricValue(stage, displayMetric)} ${PIPELINE_DETAIL_METRICS.find(item => item.value === displayMetric)?.label}`;
    // On Current a box is the volume health of its own stage, covered once a
    // later stage alone is enough (owner decision 2026-10-05); the role's
    // coverage stays on the badge under the row.
    const signal = displayMetric === 'current' ? pipelineStageSignal(stages, index, assessGaps) : null;
    const tone = signal?.tone ?? 'neutral';
    const covered = signal?.covered ?? null;
    const gap = signal?.gap ?? null;
    const gapLabel = gap ? pipelineTransitionOutlook(gap.from).label : '';
    // A role's labelled cells write the gap's ≈ figure at one decimal; the words a screen reader gets keep the outlook's own.
    const gapShown = gap ? labelled ? roundedOutlookLabel(pipelineTransitionOutlook(gap.from)) : gapLabel : '';
    const volumeNote = signal ? stageVolumeSentence(stage, signal) : null;
    const signalNote = volumeNote ? ` ${volumeNote}` : gap ? ` Red: empty, and about ${gapLabel} expected from ${gap.from.label}.` : '';
    // A dash or a "+" on the stale metric is a timing gap, not an empty
    // stage, so the hover and the screen reader get that in plain words.
    const unverified = displayMetric === 'stale' ? unverifiedTiming(stage) : 0;
    const timingNote = unverified ? ` Timing not yet verified for ${unverified.toLocaleString()} of ${stage.current.length.toLocaleString()} current applications, so they cannot be flagged stale; that is not missing activity.` : '';
    const box = {
      onClick: picking ? () => onSelect(stage.key) : () => openStage(stage, displayMetric, signal ?? undefined),
      title: compact ? undefined : `${countLabel}. ${picking ? 'List these applications below' : 'View source mix and applications'}.${signalNote}${timingNote}`,
      'aria-describedby': displayMetric === 'current' && health ? healthId : undefined,
      'aria-label': `${stage.label}: ${countLabel}${displayMetric === 'current' && stage.stale.length ? `, ${stage.stale.length} stale` : ''}${gap ? ', gap' : ''}${covered ? `, covered by ${covered.label}` : ''}.${timingNote} ${picking ? 'List these applications' : 'View applications'}`,
      ...(picking ? { 'aria-pressed': stage.key === selectedStage } : {}),
    };
    const shading = displayMetric === 'stale' && stage.stale.length ? healthShading.warning : covered ? coveredShading : healthShading[tone];
    const signalAttr = signal ? covered ? 'covered' : tone : undefined;
    // A phone's boxes: a grey one keeps an edge, so it still reads as a box on a light card.
    const phoneShading = shading === healthShading.neutral ? `${shading} ring-1 ring-inset ring-border` : shading;
    return { total, covered, gap, gapLabel, gapShown, box, shading, phoneShading, signalAttr };
  };
  const gapLabelFor = (stage: StageEvidence, gap: NonNullable<StageSignal['gap']>, gapLabel: string) => `${stage.label} is a gap: empty, and about ${gapLabel} expected from ${gap.from.label}. See why`;
  const staleLabelFor = (stage: StageEvidence) => `${stage.stale.length} stale in ${stage.label}: see who and why`;
  const upcomingLabelFor = (stage: StageEvidence) => `${stage.scheduled} upcoming ${stage.scheduled === 1 ? 'interview' : 'interviews'} in ${stage.label}: see who, when and earlier scorecards`;
  const upcomingTitleFor = (stage: StageEvidence) => `${stage.scheduled} of ${stage.current.length} candidates have a recorded future interview in this or a later stage. The others are not necessarily interviewed or ready to progress.`;
  const builtLine = coveringStage && !compact ? <p className="mt-2 text-xs font-medium text-success">The {coveringStage.current.length.toLocaleString()} in {coveringStage.label} look like enough if rates hold. Keep sourcing until an offer is accepted.</p> : null;
  const coverage = (className: string) => displayMetric === 'current' && health && (health.tone === 'neutral'
    // Grey boxes already say "not assessed"; the legend names it once, so the
    // row keeps the words for the boxes' description and draws nothing.
    ? <p id={healthId} className="sr-only">Role coverage · {health.label}. {health.detail}</p>
    : compact && health.tone === 'success' && flagged ? <p id={healthId} className="sr-only">Role coverage · {health.label}.</p>
    : <p id={healthId} title={compact ? undefined : health.detail} className={className}><Badge tone={HEALTH_BADGE[health.tone]}>Role coverage · {compact && health.tone === 'success' ? 'Enough people to fill it' : health.label}</Badge></p>);
  const unmappedLink = hiddenUnmapped && hiddenUnmapped.current.length > 0 && <button type="button" onClick={() => openStage(hiddenUnmapped, 'current')} className="mt-1 inline-flex min-h-11 items-center rounded px-1 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">{hiddenUnmapped.current.length.toLocaleString()} unmapped {hiddenUnmapped.current.length === 1 ? 'application' : 'applications'} · review</button>;
  // A phone keeps the 44px targets of the words beside a box out of the
  // layout: each takes only its line's height, and its target reaches into
  // the space around it.
  const phoneTarget = 'relative -my-3.5 inline-flex min-w-0 items-center rounded py-3.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50';
  const stageName = (stage: StageEvidence) => `${stage.label}${stage.transition?.destination === 'Accepted' ? ' → accepted' : ''}`;
  if (variant === 'strip') return <div>
    <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${Math.max(1, stages.length)}, minmax(0, 1fr))` }}>{stages.map((stage, index) => {
      const { covered, box, phoneShading, signalAttr } = facts(stage, index);
      return <div key={stage.key} className="min-w-0 text-center">
        <button type="button" {...box} className="relative block min-h-11 w-full min-w-0 rounded-lg hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
          <span data-pipeline-signal={signalAttr} className={`flex h-11 items-center justify-center gap-0.5 truncate rounded-lg text-sm font-semibold tabular-nums ${phoneShading}`}>{covered && <Check aria-hidden="true" className="h-3 w-3 shrink-0" />}{stageMetricValue(stage, displayMetric)}</span>
          {/* Someone here has waited longer than usual: the stale chip's colour, as a dot. */}
          {displayMetric === 'current' && stage.stale.length > 0 && <span aria-hidden="true" data-stale-dot className="absolute right-1 top-1 h-2 w-2 rounded-full bg-warning ring-2 ring-card" />}
        </button>
        {/* Whole words: a long name runs a few pixels past its column rather than breaking mid-word. */}
        <span className="mt-1 block break-normal text-micro leading-tight text-muted-foreground">{stage.label}</span>
      </div>;
    })}</div>
    {coverage('sr-only')}
  </div>;
  if (phone && !compact) return <div>
    <ol aria-label={roleTitle ? `Pipeline for ${roleTitle}` : 'Pipeline'} className="divide-y divide-border/60">{stages.map((stage, index) => {
      const { total, covered, gap, gapLabel, gapShown, box, phoneShading, signalAttr } = facts(stage, index);
      // A stage carries at most one chip: a gap is an empty stage, and stale needs people in it.
      const chip = gap
        ? <button type="button" onClick={() => openGap(stage, gap.from)} aria-label={gapLabelFor(stage, gap, gapLabel)} className="inline-flex min-h-11 items-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"><span className="rounded bg-destructive/10 px-1.5 text-xs font-medium leading-5 text-destructive">gap · {approx(gapShown)} due</span></button>
        : displayMetric === 'current' && stage.stale.length > 0
          ? <button type="button" onClick={() => openStale(stage)} aria-label={staleLabelFor(stage)} className="inline-flex min-h-11 items-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"><span className="rounded bg-warning/10 px-1.5 text-xs font-medium leading-5 text-warning">{stage.stale.length} stale</span></button>
          : null;
      return <li key={stage.key} className="flex items-start gap-3 py-2">
        <button type="button" {...box} className={`block min-h-11 w-[4.75rem] shrink-0 rounded-lg hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50${pickedRing(stage)}`}>
          <span data-pipeline-signal={signalAttr} className={`flex h-11 items-center justify-center gap-0.5 truncate rounded-lg px-1 text-sm font-semibold tabular-nums ${phoneShading}`}>{covered && <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}{stageMetricValue(stage, displayMetric)}{displayMetric === 'current' && <span className="text-xs font-normal text-muted-foreground">/{total}</span>}</span>
        </button>
        {/* The name and its lines on the left; the one chip on the right, beside them, so the words' 44px targets (which reach 14px past each line) never cover another control's words. */}
        <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 pt-1">
          <p className={`col-start-1 row-start-1 text-sm leading-5 text-foreground${picking && stage.key === selectedStage ? ' font-semibold' : ''}`}>{stageName(stage)}</p>
          {chip && <div className="col-start-2 row-span-3 row-start-1 self-center">{chip}</div>}
          {displayMetric === 'current' && stage.transition && <div className="col-start-1 row-start-2 mt-1"><PipelineTransition stage={stage} expRow={false} yieldRow={false} inline labelled={labelled} onExplain={() => openTransition(stage)} /></div>}
          {displayMetric === 'current' && stage.scheduled > 0 && <div className="col-start-1 row-start-3 mt-3.5"><button type="button" onClick={() => openUpcoming(stage)} title={upcomingTitleFor(stage)} aria-label={upcomingLabelFor(stage)} className={`${phoneTarget} text-xs leading-4 text-foreground hover:bg-muted/30`}>{stage.scheduled} upcoming {stage.scheduled === 1 ? 'interview' : 'interviews'}</button></div>}
        </div>
      </li>;
    })}</ol>
    {builtLine}{coverage(coverageShown ? 'sr-only' : 'mt-2')}{unmappedLink}
  </div>;
  return <div><div className="grid grid-cols-3 gap-1 sm:grid-cols-[repeat(var(--pipeline-columns),minmax(0,1fr))]" style={{ '--pipeline-columns': Math.max(1, stages.length) } as React.CSSProperties}>{stages.map((stage, index) => {
    const { total, covered, gap, gapLabel, gapShown, box, shading, signalAttr } = facts(stage, index);
    return <div key={stage.key} className="min-w-0 self-start px-0.5 py-2 text-center"><button type="button" {...box} className={`block min-h-11 w-full min-w-0 rounded-lg hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50${pickedRing(stage)}`}>
      <span data-pipeline-signal={signalAttr} className={`flex items-center justify-center ${compact ? 'gap-0.5' : 'gap-1'} truncate rounded-lg py-2 text-sm font-semibold tabular-nums ${shading}`}>{covered && <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}{stageMetricValue(stage, displayMetric)}{displayMetric === 'current' && <span className="text-xs font-normal text-muted-foreground">/{total}</span>}</span>
      </button>
      <span className={`mt-1 block min-h-[2.5em] break-words text-xs leading-tight ${pickedName(stage)} ${labelled ? '' : 'xl:hidden'}`}>{stageName(stage)}</span>
      {displayMetric === 'current' && <PipelineTransition stage={stage} expRow={expRow} yieldRow={yieldRow} compact={compact} everyWidth={labelled} labelled={labelled} onExplain={() => openTransition(stage)} />}
      {gap && <button type="button" onClick={() => openGap(stage, gap.from)} aria-label={gapLabelFor(stage, gap, gapLabel)} className={mark}><span className="block rounded bg-destructive/10 px-0.5 text-xs font-medium text-destructive">{labelled && !compact ? `gap · ${approx(gapShown)} due` : <><span className="block">gap</span>{!compact && <span className="block">≈{gapLabel} due</span>}</>}</span></button>}
      {displayMetric === 'current' && stage.stale.length > 0 && <button type="button" onClick={() => openStale(stage)} aria-label={staleLabelFor(stage)} className={mark}><span className="block rounded bg-warning/10 text-xs font-medium text-warning">{stage.stale.length} stale</span></button>}
      {displayMetric === 'current' && !compact && stage.scheduled > 0 && <button type="button" onClick={() => openUpcoming(stage)} title={upcomingTitleFor(stage)} aria-label={upcomingLabelFor(stage)} className={`${mark} text-xs text-foreground hover:bg-muted/30`}><span className="block">{stage.scheduled} upcoming</span><span className="block">{stage.scheduled === 1 ? 'interview' : 'interviews'}</span></button>}
    </div>;
  })}</div>{builtLine}{coverage(coverageShown && labelled ? 'sr-only' : 'mt-2')}{unmappedLink}</div>;
}


/** The cohorts the switch offers, each worded as the switch words it. */
const ROSTER_COHORTS = PIPELINE_DETAIL_METRICS.filter((item): item is { value: StageCohort; label: string } => item.value !== 'conversion');
/** The same cohorts named short for a phone's switch; the full name is the option's tooltip. */
const COHORT_SHORT: Record<StageCohort, string> = { current: 'Now', stale: 'Stale', recent: '7 days', ever: 'Ever' };

/** One application once, whichever stages list it: every stage together, as "All stages" counts them. */
function uniqueApplications(lists: readonly (readonly ApplicationJourney[])[]): ApplicationJourney[] {
  const seen = new Map<string, ApplicationJourney>();
  for (const list of lists) for (const journey of list) if (!seen.has(journey.candidate.candidate_id)) seen.set(journey.candidate.candidate_id, journey);
  return [...seen.values()];
}

/** The section's stage choice: one stage, or every stage together. */
export type PipelineStageChoice = PipelineStage | 'all';

/**
 * The role detail's Pipeline section: "All stages" and the same stage boxes as
 * Pipeline at a glance, used to pick what the table lists; the cohort switch
 * with each count in its label; one line of the stage's figures and one for
 * its next stage; then its applications. The method sits behind the header's
 * ?, the model behind Pipeline strength's figure. Nothing between the switch
 * and the table depends on the cohort, so switching it never moves the table.
 */
export function PipelineEvidencePanel({ evidence, initialStage, initialMetric = 'current', roleTitle, health, assessGaps = true, coverageInHeader = false }: { evidence: ReqPipelineEvidence; initialStage?: PipelineStageChoice; initialMetric?: PipelineMetric; roleTitle?: string;
  /** The role's coverage, as Pipeline at a glance colours it; absent for a review queue. */
  health?: PipelineHealth;
  /** False for a role the pipeline is not assessed for (pipelineNotAssessed): no stage gaps. */
  assessGaps?: boolean;
  /** The page header already gives the role's fill verdict (its On-track status): no Role coverage badge here. */
  coverageInHeader?: boolean }) {
  const [stageKey, setStageKeyState] = useState<PipelineStageChoice>(() => initialStage || defaultPipelineStage(evidence));
  const [metric, setMetricState] = useState<StageCohort>(initialMetric === 'conversion' ? 'current' : initialMetric);
  // Before the cohort, stage or sort changes, the roster keeps just enough
  // of its height that a shorter list cannot make a scrolled page or side panel
  // clamp and slide the controls out from under the pointer: none when nothing
  // is scrolled, and none where enough content sits below it. (The tab bar
  // holds its panel the same way; a page change pins the pager instead.)
  const rosterRef = useRef<HTMLDivElement>(null);
  const [rosterHold, setRosterHold] = useState(0);
  const holdRoster = useCallback(() => {
    const roster = rosterRef.current;
    if (!roster) return;
    const scroller = scrollParentOf(roster);
    const scrolled = scroller ? scroller.scrollTop : window.scrollY;
    const below = scroller ? scroller.scrollHeight - scrolled - scroller.clientHeight : document.documentElement.scrollHeight - scrolled - window.innerHeight;
    setRosterHold(scrolled > 0 ? Math.max(0, Math.ceil(roster.offsetHeight - Math.max(0, below))) : 0);
  }, []);
  const setMetric = (next: StageCohort) => { holdRoster(); setMetricState(next); };
  const setStageKey = (next: PipelineStageChoice) => { holdRoster(); setStageKeyState(next); };
  const titleId = useId();
  const phone = useIsMobile();
  const { openEvidence } = useEvidence();
  const { lookup } = useOpenReqEvidenceLookup();
  const req = evidence.reqId ? lookup.reqById.get(evidence.reqId) : undefined;
  const subtitle = roleTitle || 'Open req status';
  const all = stageKey === 'all';
  const stage = all ? null : evidence.stages.find(item => item.key === stageKey) as StageEvidence;
  const visible = !!stage && (!evidence.visibleStageKeys || evidence.visibleStageKeys.includes(stage.key));
  // Every stage together, unmapped ones included: each application once, so a
  // count is the table's row count (someone who reached three stages is one
  // application ever reached, not three).
  const everyStage = useMemo(() => {
    const pick = (cohort: StageCohort) => uniqueApplications(evidence.stages.map(item => item[cohort]));
    const current = pick('current');
    const assessed = evidence.stages.reduce((total, item) => total + item.assessed, 0);
    return { current, stale: pick('stale'), recent: pick('recent'), ever: pick('ever'), assessed, unverified: Math.max(0, current.length - assessed) };
  }, [evidence]);
  // A cohort's count as the switch shows it. Stale reads "3+" (or "0+") while
  // some timing is unknown, and — only when none of it is known.
  const cohortValue = (cohort: StageCohort) => {
    if (stage) return stageMetricValue(stage, cohort);
    const count = everyStage[cohort].length;
    if (cohort === 'stale' && everyStage.unverified > 0) return everyStage.assessed > 0 ? `${count.toLocaleString()}+` : '—';
    return count.toLocaleString();
  };
  const applications = stage ? stageMetricApplications(stage, metric) : everyStage[metric];
  const currentCount = stage ? stage.current.length : everyStage.current.length;
  const projection = evidence.projection;
  const strength = projection && projection.expectedAcceptances !== null ? approx(roundedOutlookLabel({ expected: projection.expectedAcceptances, label: projection.expectedAcceptances.toFixed(1) })) : null;
  const openStrength = () => {
    if (!projection) return;
    const people = evidence.stages.filter(item => item.current.length > 0);
    const listed = people.reduce((total, item) => total + item.current.length, 0);
    openEvidence({
      title: `Pipeline strength · ${strength === null ? 'more evidence needed' : `${strength} potential acceptances`}`,
      subtitle,
      description: `${projection.modeled.toLocaleString()} of ${counted(projection.active, 'active application', 'active applications')}${roleTitle ? ` for ${roleTitle}` : ''} modeled: ${(projection.sourceModeled ?? 0).toLocaleString()} on source-matched history, ${projection.feedbackModeled.toLocaleString()} on matching feedback. Accepted offers are left out.`,
      summary: <><ul className="space-y-2 text-sm text-foreground">
        <li>{projection.fillProbability === null ? 'Chance of enough accepted offers for the remaining openings: not available.' : `Chance of enough accepted offers for the remaining openings: ${Math.round(projection.fillProbability * 100)}%, a planning estimate.`}</li>
        {projection.arrivals.filter(item => item.eligible > 0).map(item => <li key={item.stage}>{PIPELINE_STAGES.find(known => known.key === item.stage)?.label}: {item.modeled === item.eligible ? `≈${item.expected.toFixed(1)} more expected to arrive from today's earlier-stage pipeline` : 'not enough history'}</li>)}
      </ul>{projection.fillProbability !== null && <OddsTrackRecord box="role" tone={health?.tone} lookup={lookup} />}</>,
      sections: people.map(item => evidenceSection(item.key, item.label, item.current.map(journey => evidenceRowOf(journey.candidate, lookup, { at: journey.reached.get(item.key)?.first ?? null, stage: item.label })), 'Entered', 'source')),
      note: 'The rows are the active applications the estimate is made from, by the stage each is in now.',
      // The sections are the stages' current applications; say so if they do not add up to the count the estimate used.
      ...(listed !== projection.active ? { sectionsNote: `${counted(listed, 'application is', 'applications are')} listed by stage; the estimate counted ${projection.active.toLocaleString()} active.` } : {}),
    });
  };
  const openTiming = () => {
    // One stage: the same rows the figure counts, the applications that cannot be judged stale (the stale ones are its chip's).
    if (stage) {
      openEvidence({
        title: `${stage.label} · timing known for ${stage.assessed.toLocaleString()} of ${stage.current.length.toLocaleString()}`,
        subtitle,
        description: `${counted(unverifiedTiming(stage), 'current application', 'current applications')} in ${stage.label}${roleTitle ? ` for ${roleTitle}` : ''} cannot be judged stale yet: no verified date for entering the stage, or no usual time to compare with. That is not missing activity.`,
        sections: staleExplanation(stage, evidence, lookup, roleTitle).sections.filter(section => section.key === 'unverified' || section.key === 'no-history'),
      });
      return;
    }
    // Every stage: the applications that cannot be judged stale, each stage's own reasons under its name.
    const sections = evidence.stages.filter(item => unverifiedTiming(item) > 0).flatMap(item => staleExplanation(item, evidence, lookup, roleTitle).sections
      .filter(section => section.key === 'unverified' || section.key === 'no-history')
      .map(section => ({ ...section, key: `${item.key}-${section.key}`, label: `${item.label} · ${section.label.replace(/^Cannot be judged: /, '')}` })));
    openEvidence({
      title: `Timing known for ${everyStage.assessed.toLocaleString()} of ${everyStage.current.length.toLocaleString()}`,
      subtitle,
      description: `${counted(everyStage.unverified, 'current application', 'current applications')}${roleTitle ? ` for ${roleTitle}` : ''} cannot be judged stale yet: no verified date for entering the stage, or no usual time to compare with. That is not missing activity.`,
      sections,
    });
  };
  const openTransition = () => {
    if (!stage) return;
    const explained = transitionExplanation(stage, lookup, req, roleTitle);
    if (!explained) return;
    const { lines, ...request } = explained;
    openEvidence({ ...request, subtitle, summary: <ul className="space-y-2 text-sm text-foreground">{lines.map(line => <li key={line} className="leading-relaxed">{line}</li>)}</ul> });
  };
  const transition = stage?.transition;
  // The picked box already shows the rate, ≈ expected and upcoming interviews; this line adds only what it does not: who moved on, and other roles.
  const otherRoles = transition?.expected ? `${Math.round(transition.expected.rate * 100)}%` : null;
  const movedOn = transition?.resolved ? `${transition.observed.toLocaleString()} of ${transition.resolved.toLocaleString()} moved on` : null;
  const unverified = stage ? unverifiedTiming(stage) : everyStage.unverified;
  const timingKnown = stage ? stage.assessed : everyStage.assessed;
  // A figure that opens its rows: words in the line, a dotted underline, a 44px target on a phone (the compact height from md up, as Disclosure sm).
  const figure = 'inline-flex min-h-11 md:min-h-8 items-center rounded px-1 -mx-1 underline decoration-dotted decoration-muted-foreground/60 underline-offset-4 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50';
  // One sentence for an empty table, by why it is empty: nobody in the stage, or nobody in this cohort of it.
  const empty = !stage
    ? metric === 'stale' && everyStage.unverified > 0
      ? everyStage.assessed > 0
        ? `No one is waiting longer than usual among the ${everyStage.assessed.toLocaleString()} of ${everyStage.current.length.toLocaleString()} whose timing is known.`
        : 'Entry dates on this role are not verified yet, so no one can be judged stale.'
      : { current: 'No active applications on this role.', stale: 'No one on this role is waiting longer than usual.', recent: 'No one added to any stage in the last 7 days.', ever: 'No applications recorded on this role yet.' }[metric]
    : stage.ever.length === 0 && stage.current.length === 0
      ? `No one has reached ${stage.label} yet.`
      : metric === 'stale' && stageMetricValue(stage, 'stale') === '—'
        ? `Entry dates in ${stage.label} are not verified yet, so no one can be judged stale.`
        : { current: `No one is in ${stage.label} now.`, stale: `No one in ${stage.label} is waiting longer than usual.`, recent: `No one added to ${stage.label} in the last 7 days.`, ever: `No one has reached ${stage.label} yet.` }[metric];
  return <section className="space-y-3" aria-labelledby={titleId}>
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <PanelTitle id={titleId}>Pipeline by stage</PanelTitle>
      <HelpPopoverButton help={ROLE_PANEL_HELP.pipelineStages} label="How the pipeline section counts" />
      {!coverageInHeader && <PipelineCoverageBadge health={health} />}
      {/* The figure and its ? are one unit that never splits; where the row is short, the label wraps before them. */}
      {projection && <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-sm">
        <span className="text-muted-foreground">Pipeline strength</span>
        <span className="inline-flex items-center whitespace-nowrap">
          <button type="button" onClick={openStrength} aria-label={`Pipeline strength: ${strength === null ? 'more evidence needed' : `about ${strength.replace('≈', '')} potential acceptances`}. See the applications it is made from`} className={`${figure} gap-x-1.5 text-left`}>
            {strength === null ? <span className="text-foreground">More evidence needed</span> : <><span className="font-semibold tabular-nums text-foreground">{strength}</span><span className="text-foreground">potential acceptances</span></>}
          </button>
          <HelpPopoverButton help={ROLE_PANEL_HELP.pipelineStrength} label="How pipeline strength is estimated" className="ml-0" />
        </span>
      </span>}
    </div>
    <div data-stage-picker className="space-y-1">
      {/* Every stage at once: the table lists all of the role's applications with their stage. */}
      <button type="button" aria-pressed={all} onClick={() => setStageKey('all')} aria-label={`All stages: ${everyStage.current.length.toLocaleString()} current. List every stage's applications`} className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-9 ${all ? 'bg-muted/50 font-semibold text-foreground ring-2 ring-primary' : 'bg-muted/30 font-medium text-foreground'}`}>
        All stages<span className="text-xs font-normal tabular-nums text-muted-foreground">{everyStage.current.length.toLocaleString()}</span>
      </button>
      <PipelineCells evidence={evidence} metric="current" labelled roleTitle={roleTitle} health={health} coverageShown assessGaps={assessGaps} selectedStage={visible ? stageKey as PipelineStage : null} onSelect={setStageKey} />
    </div>
    {/* A filter on the table, not a section: four equal parts in a square-cornered outline (the tabs above are a filled, rounded track), the picked part tinted and ringed as a picked stage box is (it reads on a drawer's glass too), and on a phone the short names so all four fit. */}
    <div className="w-full md:max-w-xl">
      <Segmented ariaLabel="Applications shown" size="sm" fill value={metric} onChange={setMetric} className="rounded-md bg-transparent ring-muted-foreground/30 [&>span]:rounded [&>span]:bg-primary/10 [&>span]:ring-primary/40 dark:[&>span]:bg-primary/10 dark:[&>span]:ring-primary/40" options={ROSTER_COHORTS.map(item => ({ value: item.value, label: `${phone ? COHORT_SHORT[item.value] : item.label} · ${cohortValue(item.value)}`, title: item.label }))} />
    </div>
    {/* The picked stage's way on, and how much of its timing is known: a reserved height (two rows on a phone, where they wrap), the same whichever cohort or stage is shown, so the table below never moves. */}
    <p data-stage-figures className="flex min-h-[5.5rem] flex-wrap content-start items-center gap-x-1.5 text-sm md:min-h-8">
      {stage && transition && <button type="button" onClick={openTransition} aria-label={`To ${transition.destination}: ${movedOn ?? 'no one has left this stage yet'}${otherRoles ? `, other roles ${otherRoles}` : ''}. How this is worked out`} className={`${figure} flex-wrap gap-x-1.5 text-left text-muted-foreground`}>
        <span>To {transition.destination === 'Accepted' ? 'an accepted offer' : transition.destination}</span>
        {movedOn && <><span aria-hidden="true">·</span><span className="tabular-nums text-foreground">{movedOn}</span></>}
        {otherRoles && <><span aria-hidden="true">·</span><span>other roles <span className="tabular-nums text-foreground">{otherRoles}</span></span></>}
        {!movedOn && !otherRoles && <><span aria-hidden="true">·</span><span>no rate yet</span></>}
      </button>}
      {unverified > 0 && <>
        {stage && transition && <span aria-hidden="true" className="text-muted-foreground">·</span>}
        <button type="button" onClick={openTiming} aria-label={`Timing known for ${timingKnown} of ${currentCount}: see who cannot be judged stale`} className={`${figure} text-muted-foreground`}>timing known for {timingKnown.toLocaleString()} of {currentCount.toLocaleString()}</button>
      </>}
    </p>
    <div ref={rosterRef} data-roster-top style={rosterHold ? { minHeight: rosterHold } : undefined}>
      {applications.length > 0
        ? <PipelineApplicationsTable key={`${stageKey}:${metric}`} applications={applications} stale={stage ? stage.stale : everyStage.stale} showStage={all} caption={all ? 'Applications on this role' : undefined} onBeforeChange={holdRoster} />
        : <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md bg-muted/30 px-4 py-3"><p className="text-sm text-muted-foreground">{empty}</p>{/* caption-ok: empty state, why the table is empty */}{metric !== 'current' && currentCount > 0 && <Button size="sm" variant="secondary" onClick={() => setMetric('current')}>Show current · {currentCount.toLocaleString()}</Button>}</div>}
    </div>
  </section>;
}
