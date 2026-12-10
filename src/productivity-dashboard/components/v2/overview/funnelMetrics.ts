/**
 * The Weekly funnel activity chart's series (what each one plots, its colour
 * and how its week drawer lists it), the interview stages' Entered / Held /
 * Both modes, the chart's remembered settings, and the plotting helpers.
 */
import { CHART_COLORS, STAGE_COLORS, STATUS_COLORS } from '../../../chartColors';
import type { WeekEvidence } from '../../../services/metricsEngine';
import type { HeldSeriesStage } from '../../../services/interviewCalendarService';
import type { EvidenceShape } from './WeekEvidenceDrawer';

// Funnel chart metric selection
export type FunnelMetricKey = 'applicants' | 'screens' | 'hmReview' | 'onsites' | 'offers' | 'hires' | 'withdrawals' | 'offerDeclines' | 'transfers';

export interface FunnelMetricDef {
  key: FunnelMetricKey;
  /**
   * Also the key into `WeekEvidence`, so the drawer's rows and the chart's
   * point are the same number by construction.
   */
  dataKey: keyof Omit<WeekEvidence, 'weekStart' | 'weekEnd' | 'interviewStages'>;
  label: string;
  color: string;
  inFunnel: boolean;
  /**
   * The stage whose interviews held this series counts (the Interview
   * Calendar's rule); unknown when the data has no interview record there.
   */
  heldStage?: HeldSeriesStage;
  /**
   * The interview stages also count the candidates ENTERING the stage:
   * `enteredKey` is that count on the chart row and in WeekEvidence, drawn
   * dotted beside the held line (or alone, in Entered mode).
   */
  entered?: {
    key: 'screensEntered' | 'submissionsEntered' | 'onsitesEntered';
    label: string;
    /** The stage's own name, for the chip and the tooltip ('Screens'). */
    stageLabel: string;
    /** 'screen', 'HM screen', 'onsite': the drawer's so-far line. */
    noun: string;
  };
  /** How the week drawer lists this series. */
  evidenceShape: EvidenceShape;
  /** Header for the drawer's date column. */
  dateHeader: string;
}

// `inFunnel` marks the forward stages a candidate passes through. Withdrawals
// and offer declines are exits, not steps — they are plotted alongside the
// funnel but excluded from the pass-through rates, where "Offers → Offer
// declines" would read as a conversion. Trend lines are excluded the same way:
// they are drawn from `*Trend` keys the PTR helpers are never handed.
export const FUNNEL_METRICS: FunnelMetricDef[] = [
  { key: 'applicants', label: 'Applicants', dataKey: 'applicants', color: STATUS_COLORS.neutral, inFunnel: true, evidenceShape: 'reqSummary', dateHeader: 'Applied on' },
  { key: 'screens', label: 'Screens held', dataKey: 'screens', color: STAGE_COLORS.SCREEN, inFunnel: true, heldStage: 'SCREEN', evidenceShape: 'interview', dateHeader: 'Held on',
    entered: { key: 'screensEntered', label: 'Entered screen', stageLabel: 'Screens', noun: 'a screen' } },
  { key: 'hmReview', label: 'HM screens held', dataKey: 'submissions', color: STAGE_COLORS.HM_SCREEN, inFunnel: true, heldStage: 'HM_SCREEN', evidenceShape: 'interview', dateHeader: 'Held on',
    entered: { key: 'submissionsEntered', label: 'Entered HM screen', stageLabel: 'HM screens', noun: 'an HM screen' } },
  { key: 'onsites', label: 'Onsites held', dataKey: 'onsites', color: CHART_COLORS[3], inFunnel: true, heldStage: 'ONSITE', evidenceShape: 'interview', dateHeader: 'Held on',
    entered: { key: 'onsitesEntered', label: 'Entered onsite', stageLabel: 'Onsites', noun: 'an onsite' } },
  { key: 'offers', label: 'Offers', dataKey: 'offers', color: CHART_COLORS[5], inFunnel: true, evidenceShape: 'people', dateHeader: 'Extended on' },
  { key: 'hires', label: 'Hires', dataKey: 'hires', color: STAGE_COLORS.HIRED, inFunnel: true, evidenceShape: 'people', dateHeader: 'Hired on' },
  { key: 'withdrawals', label: 'Withdrawals', dataKey: 'withdrawals', color: STATUS_COLORS.warning, inFunnel: false, evidenceShape: 'reason', dateHeader: 'Withdrawn on' },
  { key: 'offerDeclines', label: 'Offer declines', dataKey: 'offerDeclines', color: STATUS_COLORS.critical, inFunnel: false, evidenceShape: 'reason', dateHeader: 'Declined on' },
  // Moved to another req. Not a loss and not a conversion: the person is
  // still in the company's pipeline, just not on this application.
  { key: 'transfers', label: 'Transfers', dataKey: 'transfers', color: CHART_COLORS[2], inFunnel: false, evidenceShape: 'reason', dateHeader: 'Moved on' }
];

/**
 * Screens, HM screens and onsites show the candidates entering the stage, the
 * interviews held there, or both (held solid, entered dotted). The mode
 * decides what the solid series is: held, unless only entered is shown.
 */
export type InterviewMode = 'entered' | 'held' | 'both';
export const INTERVIEW_MODES: { value: InterviewMode; label: string }[] = [
  { value: 'entered', label: 'Entered' },
  { value: 'held', label: 'Held' },
  { value: 'both', label: 'Both' },
];
export const FUNNEL_INTERVIEWS_KEY = 'platovue.overview.funnelInterviews';

/** The count a series is drawn, fitted and passed through on. */
export const plottedKeyOf = (m: FunnelMetricDef, mode: InterviewMode): string => (m.entered && mode === 'entered' ? m.entered.key : m.dataKey);
/** The name of that count. */
export const plottedLabelOf = (m: FunnelMetricDef, mode: InterviewMode): string => (m.entered && mode === 'entered' ? m.entered.label : m.label);
/** Both mode: the entered count drawn dotted beside the held one. */
export const dottedKeyOf = (m: FunnelMetricDef, mode: InterviewMode): string | null => (m.entered && mode === 'both' ? m.entered.key : null);

// Per-viewer conveniences, remembered per browser. Best-effort: a browser that
// refuses storage still gets the defaults (trend off, linear axis).
export const FUNNEL_TREND_KEY = 'platovue.overview.funnelTrend';
export const FUNNEL_SCALE_KEY = 'platovue.overview.funnelScale';

/**
 * Recharts cannot place 0 on a log axis (log 0 is undefined), so a zero week
 * would break the area path. Plot it at 1 and say so on the axis; the tooltip
 * and the pass-through rates go on reading the untouched raw counts.
 */
export function clampForLog(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(value, 1) : null;
}

/** Counts per week: one decimal below 10, whole numbers at or above it. */
export function formatWeeklySlope(magnitude: number): string {
  const abs = Math.abs(magnitude);
  return abs < 10 ? abs.toFixed(1) : String(Math.round(abs));
}
