/** The stage-conversion chart's steps, its not-yet-calculated funnel and its bar labels. */
import { CanonicalStage } from '../../../types';
import type { FunnelConversionMetrics, StageConversion } from '../../../types';
import { NA } from '../format';

/** The four steps of the stage-conversion chart, in pipeline order. */
export const FUNNEL_STEPS = [
  { key: 'screenToHmScreen', name: 'Screen → HM', from: 'Screen', to: 'HM screen' },
  { key: 'hmScreenToOnsite', name: 'HM → Onsite', from: 'HM screen', to: 'Onsite' },
  { key: 'onsiteToOffer', name: 'Onsite → Offer', from: 'Onsite', to: 'Offer' },
  { key: 'offerToHired', name: 'Offer → Hired', from: 'Offer', to: 'Hired' },
] as const;

/** A stage's entered count under the chart, as a button, so a keyboard opens its rows too: 44px tall on a phone, one text line from md up, right-aligned under its series. */
export const FUNNEL_COUNT_BUTTON = 'inline-flex min-h-[44px] items-center justify-end rounded-md px-2 md:min-h-0 md:py-1 text-xs tabular-nums text-foreground underline-offset-4 hover:bg-muted/50 hover:underline transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50';

/** The team funnel before the engine has sent it: not known, never "nobody entered". */
export const FUNNEL_NOT_CALCULATED: FunnelConversionMetrics = {
  screenToHmScreen: { fromStage: CanonicalStage.SCREEN, toStage: CanonicalStage.HM_SCREEN, entered: 0, converted: 0, rate: null },
  hmScreenToOnsite: { fromStage: CanonicalStage.HM_SCREEN, toStage: CanonicalStage.ONSITE, entered: 0, converted: 0, rate: null },
  onsiteToOffer: { fromStage: CanonicalStage.ONSITE, toStage: CanonicalStage.OFFER, entered: 0, converted: 0, rate: null },
  offerToHired: { fromStage: CanonicalStage.OFFER, toStage: CanonicalStage.HIRED, entered: 0, converted: 0, rate: null },
};

/**
 * What a funnel bar says: the rate, or why there is none. "Not recorded"
 * means no stage mapping or date records anyone reaching the next stage, so a
 * pass cannot be seen; it is never 0%.
 */
export function funnelRateLabel(c: StageConversion): string {
  if (c.rate !== null) return `${Math.round(c.rate * 100)}%`;
  if (c.entered > 0 && c.destinationRecorded === false) return `${NA} not recorded`;
  return `${NA} none entered`;
}

/**
 * A value label at the end of a funnel bar: the bar's text from
 * funnelRateLabel (a rate, or why there is none; with no rate the bar has no
 * length, so the label sits at its start).
 */
// `tone`, not `fill`: LabelList clones its content with a `fill` of its own
// (the bar's colour, or nothing), which would overwrite one passed here.
export function FunnelValueLabel(props: { x?: number | string; y?: number | string; width?: number | string; height?: number | string; value?: unknown; tone?: 'strong' | 'muted' }) {
  const x = Number(props.x);
  const y = Number(props.y);
  const width = Number(props.width ?? 0) || 0;
  const height = Number(props.height ?? 0) || 0;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return (
    <text x={x + width + 6} y={y + height / 2} dy="0.35em" fontSize={11} fill={props.tone === 'strong' ? 'hsl(var(--foreground))' : 'hsl(var(--muted-foreground))'}>
      {typeof props.value === 'string' ? props.value : NA}
    </text>
  );
}
