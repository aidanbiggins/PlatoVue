/**
 * One confidence scale for the whole app.
 *
 * Capacity, Rebalancer, Forecasting, Scenarios and Velocity each grew their own
 * HIGH/MED/LOW colour map, so the same confidence level rendered blue on one
 * panel and amber on the next. This is the single map: it descends
 * success → info → warning → neutral, and it hands back a `ControlTone` so the
 * kit `Badge` paints it. Copy comes from here too, so no surface prints the raw
 * enum.
 *
 * MED is `info`, not `warning`: colour encodes status, and medium confidence is
 * not a warning state — the four levels are one descending scale, not a
 * good/bad/error traffic light.
 *
 * Lives at the `components/v2` root because every bucket reads it; it used to
 * sit under `capacity/`, which is why the other buckets never found it.
 */

import type { ControlTone } from '../common/controls';
import type { KPIAccent } from './KPICardV2';

export type ConfidenceKey = 'HIGH' | 'MED' | 'LOW' | 'INSUFFICIENT';

export const CONFIDENCE_TONE: Record<ConfidenceKey, ControlTone> = {
  HIGH: 'success',
  MED: 'info',
  LOW: 'warning',
  INSUFFICIENT: 'neutral',
};

/** The same scale as a KPI card accent (`neutral` is spelled `muted` there). */
export const CONFIDENCE_ACCENT: Record<ConfidenceKey, KPIAccent> = {
  HIGH: 'success',
  MED: 'info',
  LOW: 'warning',
  INSUFFICIENT: 'muted',
};

/**
 * The same scale as a background + foreground pair, for the few pills that are
 * not a kit `Badge` (a chart legend swatch, a drawer's inline level chip).
 */
export const CONFIDENCE_FILL: Record<ConfidenceKey, string> = {
  HIGH: 'bg-success/10 text-success',
  MED: 'bg-info/10 text-info',
  LOW: 'bg-warning/10 text-warning',
  INSUFFICIENT: 'bg-muted text-muted-foreground',
};

export const CONFIDENCE_LABEL: Record<ConfidenceKey, string> = {
  HIGH: 'High confidence',
  MED: 'Medium confidence',
  LOW: 'Low confidence',
  INSUFFICIENT: 'Insufficient data',
};

/** Short form for a dense table cell, where the row already says what it is. */
export const CONFIDENCE_SHORT_LABEL: Record<ConfidenceKey, string> = {
  HIGH: 'High',
  MED: 'Medium',
  LOW: 'Low',
  INSUFFICIENT: 'Insufficient',
};

/** The dot colour for the inline confidence pill (same scale, as a fill). */
export const CONFIDENCE_DOT: Record<ConfidenceKey, string> = {
  HIGH: 'bg-success',
  MED: 'bg-info',
  LOW: 'bg-warning',
  INSUFFICIENT: 'bg-muted-foreground',
};

/**
 * Narrows any string to a known confidence level, defaulting to MED.
 * `MEDIUM` is accepted because the forecasting engine spells it out in full.
 */
export function toConfidenceKey(value: string | null | undefined): ConfidenceKey {
  if (value === 'MEDIUM') return 'MED';
  return value === 'HIGH' || value === 'MED' || value === 'LOW' || value === 'INSUFFICIENT'
    ? value
    : 'MED';
}
