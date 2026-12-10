/**
 * KPICardV2 — the one KPI tile.
 *
 * Every number a V2 screen presents as a headline metric renders through this
 * component. Do not hand-roll a tile: the standard is a `glass-panel` card, a
 * sentence-case muted label, the value in the sans face with tabular figures
 * (`text-3xl font-semibold`), and the prior-period comparison as a tinted
 * pill, the way Untitled UI sets a metric. A slim stripe on the left edge
 * marks a status (good, warning, bad) and nothing else: colour is meaning,
 * never decoration. That standard only stays true while there is one
 * implementation of it.
 *
 * Everything a hand-rolled tile normally adds is already a prop:
 *   label, value, subtitle, accent | status, trend, priorValue/priorLabel,
 *   contextTotal, helpText, lowConfidence(+Reason), isActive, onClick, lines.
 *
 * With `onClick` a native button covers the tile. Help controls are siblings,
 * never descendants of that button, so both actions remain independently
 * available to keyboard and assistive-technology users.
 */

import React from 'react';
import { TrendingUp, TrendingDown, Minus, HelpCircle, AlertTriangle, ChevronRight } from 'lucide-react';
import type { RiskLevel } from './types';
import { NA } from './format';
import { IconButton, InfoTip } from '../common/controls';

export type KPIAccent = 'success' | 'warning' | 'destructive' | 'info' | 'muted' | 'primary';

const ACCENT_BORDER_COLORS: Record<KPIAccent, string> = {
  success: 'hsl(var(--success))',
  warning: 'hsl(var(--warning))',
  destructive: 'hsl(var(--destructive))',
  info: 'hsl(var(--info))',
  muted: 'hsl(var(--muted-foreground))',
  primary: 'hsl(var(--primary))',
};

/**
 * One part of a line under the headline ("24 held"). A part that is a number
 * opens its rows (`onClick`, with an `ariaLabel` naming the number); a part
 * with no rows behind it says why (`noEvidence`, e.g. a goal an admin
 * entered). The type requires one or the other, so a line cannot carry a
 * number that opens nothing without saying why.
 */
export type KPICardLinePart =
  | { text: string; onClick: () => void; ariaLabel: string; noEvidence?: never }
  | { text: string; noEvidence: string; onClick?: never; ariaLabel?: never };

/** A line under the headline: an optional plain lead ("This week:") and its parts, joined by " · ". */
export interface KPICardLine {
  key: string;
  label?: string;
  parts: KPICardLinePart[];
}

/**
 * The selected tile of a set that filters a list. Inline, because
 * .glass-panel sets the background, border and shadow after Tailwind's
 * utilities, so a ring or tint class never showed and the pressed tile looked
 * like the others. An accent border, an inset ring and a light accent tint.
 */
export const KPI_ACTIVE_STYLE: React.CSSProperties = {
  borderColor: 'hsl(var(--accent))',
  boxShadow: 'inset 0 0 0 1px hsl(var(--accent)), var(--glass-shadow)',
  backgroundColor: 'hsl(var(--accent) / 0.08)',
};

const STATUS_TO_ACCENT: Record<RiskLevel, KPIAccent> = {
  good: 'success',
  warn: 'warning',
  bad: 'destructive',
  neutral: 'muted',
};

interface KPICardV2Props {
  label: string;
  value: string | number;
  subtitle?: string;
  accent?: KPIAccent;
  /** @deprecated Use accent instead */
  status?: RiskLevel;
  /** The direction the number moved against the prior period. The arrow follows it. */
  trend?: 'up' | 'down' | 'flat';
  /**
   * For a number where less is better (time to fill): a rise is tinted bad and
   * a fall good. The arrow still shows the direction the number moved.
   */
  lowerIsBetter?: boolean;
  priorValue?: string | number;
  priorLabel?: string;
  /** @deprecated Use priorValue/priorLabel instead */
  change?: number;
  /** True when the underlying data confidence is LOW. Renders a caveat row
   *  at the bottom of the card. Pair with lowConfidenceReason for a specific
   *  explanation; without a reason the card shows a generic notice. */
  lowConfidence?: boolean;
  /** Short humanized reason displayed in the caveat row. Example:
   *  "Only 30% of reqs have an open date". Populated by
   *  useMetricConfidenceCaveats — do not construct by hand. */
  lowConfidenceReason?: string;
  contextTotal?: number;
  isActive?: boolean;
  helpText?: string;
  /** Opens the rows behind the number (the shared evidence drawer). Every tile has one… */
  onClick?: () => void;
  /**
   * …unless there are genuinely no rows behind it. Then say why, in words a
   * reader could be shown ("Configuration count, not a metric"). The evidence
   * audit (`npm run ui:evidence-audit`) fails a tile with neither.
   */
  noEvidence?: string;
  /**
   * Lines under the subtitle, each part its own button (siblings of the
   * tile's button, like the help control), so each number opens its own rows.
   */
  lines?: KPICardLine[];
}

export const KPICardV2 = React.memo(function KPICardV2({
  label,
  value,
  subtitle,
  accent,
  status,
  trend,
  lowerIsBetter = false,
  priorValue,
  priorLabel,
  change,
  lowConfidence,
  lowConfidenceReason,
  contextTotal,
  isActive,
  helpText,
  onClick,
  noEvidence: _noEvidence,
  lines,
}: KPICardV2Props) {
  // Resolve accent: explicit accent > mapped status > default 'info'
  const descriptionId = React.useId();
  const resolvedAccent: KPIAccent = accent ?? (status ? STATUS_TO_ACCENT[status] : 'info');
  // Unknown values render muted. NA is the standard marker; '--' is the legacy one.
  const isUnknownValue = value === NA || value === '--';
  // A value that is a name ("Applied (Career Site)"), not a figure, steps down
  // a size and may break, so it never wraps onto two 30px lines or overflows.
  const isWordValue = typeof value === 'string' && value.length > 12 && /[a-z]{3}/i.test(value) && !/^\d/.test(value);
  // Only a status earns the stripe (info, primary and muted were decoration),
  // and never on a number that is not known: an unknown is not good or bad.
  const statusStripe = !isUnknownValue && (resolvedAccent === 'success' || resolvedAccent === 'warning' || resolvedAccent === 'destructive');

  const TrendIcon = trend === 'up' ? TrendingUp : trend === 'down' ? TrendingDown : Minus;
  // The arrow shows direction; the colour shows good or bad.
  const trendGood = lowerIsBetter ? 'down' : 'up';
  const trendPill = trend === 'flat' || trend === undefined
    ? 'bg-muted/60 text-muted-foreground ring-border'
    : trend === trendGood
      ? 'bg-success/10 text-success ring-success/25'
      : 'bg-destructive/10 text-destructive ring-destructive/25';

  const containerClass = 'glass-panel p-4 md:p-5 relative text-left transition-colors w-full h-full';
  const activeStyle = isActive ? KPI_ACTIVE_STYLE : undefined;

  const content = (
    <>
      {/* Label Row */}
      <div className="flex items-start justify-between gap-2 mb-2">
        <span className="text-sm font-medium leading-snug text-muted-foreground">
          {label}
        </span>
        <div className="flex items-center gap-1 relative z-10 pointer-events-auto">
          {/* A tile that opens its rows says so before it is touched: the
              chevron is always there, and the border lights on hover and
              focus (index.css, [data-kpi-clickable]). */}
          {onClick && (
            <ChevronRight
              className="h-4 w-4 shrink-0 text-muted-foreground/60 transition-colors group-hover:text-primary group-focus-within:text-primary"
              data-kpi-chevron
              aria-hidden="true"
            />
          )}
          {helpText && (
            <InfoTip content={<p className="text-xs">{helpText}</p>} side="top">
              <IconButton
                aria-label={`More info about ${label}`}
                className="-mr-3 -my-3"
                onClick={(e) => {
                  // The card behind this may itself be activatable.
                  e.stopPropagation();
                }}
              >
                <HelpCircle className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            </InfoTip>
          )}
        </div>
      </div>

      {/* Value */}
      <div className={`${isWordValue ? 'text-xl break-words' : 'text-3xl'} font-semibold leading-tight tabular-nums tracking-tight mb-1 ${
        isUnknownValue ? 'text-muted-foreground' : 'text-foreground'
      }`}>
        {/* A count over a thousand reads with separators, whoever passes it. */}
        {typeof value === 'number' ? value.toLocaleString() : value}
      </div>

      {/* Everything under the number is one block, so a KPI grid can line
          up rows of tiles as label, value, rest (see .kpi-grid in index.css). */}
      <div data-kpi-rest>
        {/* Context total */}
        {contextTotal !== undefined && (
          <div className="text-xs text-muted-foreground mb-1">
            of {contextTotal.toLocaleString()} total
          </div>
        )}

        {/* Prior period comparison (new API) */}
        {priorValue !== undefined && (
          <div className="mt-1 mb-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
            {/* Two segments: the pill stays whole; the label ("prior qtr", or a
                dated window such as "May 4 – Aug 2, same days elapsed") drops
                under it when the row is full and wraps at spaces only when it
                is wider than the tile, so it never runs past the card. */}
            <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-1.5 py-0.5 font-medium tabular-nums ring-1 ring-inset ${trendPill}`}>
              {trend && <TrendIcon className="w-3 h-3 shrink-0" aria-hidden="true" />}
              vs {priorValue}
            </span>
            <span className="min-w-0 text-muted-foreground">{priorLabel || 'prior period'}</span>
          </div>
        )}

        {/* Legacy change display (old API) */}
        {priorValue === undefined && change !== undefined && (
          <div className="mt-1 mb-1 flex items-center text-xs">
            <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-medium tabular-nums ring-1 ring-inset ${trendPill}`}>
              <TrendIcon className="w-3 h-3" aria-hidden="true" />
              <span>{isFinite(change) ? `${change > 0 ? '+' : ''}${change}%` : NA}</span>
            </span>
          </div>
        )}

        {/* Subtitle — always rendered. It usually explains the number (why the
            window is empty, what the total is drawn from), so a prior-period or
            change row must not swallow it. Stack: value, comparison, subtitle. */}
        {subtitle && <div className="text-xs text-muted-foreground">{subtitle}</div>}

        {/* Lines: each number opens its own rows. Above the tile's button in
            the stacking order and clickable through the content's
            pointer-events-none wrapper, as the help control is. */}
        {lines && lines.length > 0 && (
          <div className="mt-1 space-y-0.5" data-kpi-lines>
            {lines.map(line => (
              <div key={line.key} className="relative z-10 flex flex-wrap items-center gap-x-1 text-xs text-muted-foreground">
                {line.label && <span>{line.label}</span>}
                {line.parts.map((part, i) => (
                  <React.Fragment key={i}>
                    {i > 0 && <span aria-hidden="true">·</span>}
                    {part.onClick ? (
                      <button
                        type="button"
                        onClick={part.onClick}
                        aria-label={part.ariaLabel}
                        className="pointer-events-auto inline-flex min-h-[44px] items-center rounded-md px-1 -mx-1 text-left text-foreground tabular-nums underline-offset-2 hover:bg-muted/50 hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                      >
                        {part.text}
                      </button>
                    ) : (
                      <span className="pointer-events-auto tabular-nums" title={part.noEvidence}>{part.text}</span>
                    )}
                  </React.Fragment>
                ))}
              </div>
            ))}
          </div>
        )}

        {/* Low-confidence caveat row — always last so it's visually connected
            to the number it qualifies. Renders only when lowConfidence is true. */}
        {lowConfidence && (
          <div
            className="mt-2 flex items-start gap-1.5 text-xs text-warning"
            data-low-confidence-caveat
            aria-label="Low confidence indicator"
          >
            <AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true" />
            <span className="leading-tight">
              {lowConfidenceReason ?? 'Low confidence — data incomplete'}
            </span>
          </div>
        )}
      </div>
    </>
  );

  // The status stripe: inset from the corners so it reads as a mark, not a border.
  const stripe = statusStripe ? (
    <span
      aria-hidden="true"
      data-kpi-status={resolvedAccent}
      className="pointer-events-none absolute left-0 top-4 bottom-4 w-[3px] rounded-r-full"
      style={{ backgroundColor: ACCENT_BORDER_COLORS[resolvedAccent] }}
    />
  ) : null;

  if (onClick) {
    return (
      <div data-kpi-card data-kpi-clickable data-active={isActive || undefined} style={activeStyle} className={`${containerClass} min-w-0 min-h-[44px] hover:bg-muted/30 group`}>
        {stripe}
        <button
          type="button"
          aria-label={`${label}: ${value}`}
          // The app's convention (every number opens its rows), said to a
          // screen reader; the tile's look is unchanged.
          aria-describedby={descriptionId}
          aria-pressed={isActive}
          onClick={onClick}
          className="absolute inset-0 w-full h-full rounded-[inherit] cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        />
        <span id={descriptionId} className="sr-only">Opens the rows behind this number</span>
        <div data-kpi-body className="relative pointer-events-none">{content}</div>
      </div>
    );
  }

  return (
    <div data-kpi-card data-active={isActive || undefined} style={activeStyle} className={`${containerClass} min-w-0 group`}>
      {stripe}
      {content}
    </div>
  );
});
