/**
 * The `metrics` block — the numbers an answer leads with.
 *
 * Same face as `KPICardV2`: a caption, a mono value, a 4px left border in the
 * tone colour. Smaller, because an answer carries two to six of these inside a
 * drawer rather than four across a page.
 *
 * A number in an answer opens the rows it was counted from, like every number
 * in the app (docs/evidence-drill-down.md). A tile whose key path has rows is a
 * button that opens them in the shared drawer; a tile whose number has none is
 * plain text that says why (`noEvidence`, as KPICardV2 does). Which is which
 * comes from `services/assistantEvidence`, never from this file.
 */

import React, { useState } from 'react';
import { ArrowDown, ArrowUp, Minus } from 'lucide-react';
import type { ResolvedBlock } from '../../../types/assistantTypes';
import type { AssistantEvidence } from '../../../services/assistantEvidence';
import { cn } from '../../../../lib/utils';
import { BLOCK_CARD, TONE_ACCENT, TONE_TEXT, formatMetricValue, metricDelta } from './answerFormat';
import { openResolution } from './answerEvidence';
import { LabelTitle } from '../HeadingsV2';
import { useEvidence } from '../evidence';

export type ResolvedMetricsBlock = Extract<ResolvedBlock, { type: 'metrics' }>;

type ResolvedMetricItem = ResolvedMetricsBlock['items'][number];

const DELTA_ICON = { up: ArrowUp, down: ArrowDown, flat: Minus } as const;

/**
 * One tile. `onClick` opens its rows; `noEvidence` says why it has none. The
 * evidence audit (npm run ui:evidence-audit) fails a tile with neither.
 */
function AnswerMetricTile({
  item,
  onClick,
  noEvidence,
  blocked,
}: {
  item: ResolvedMetricItem;
  onClick?: () => void;
  noEvidence?: string;
  /** Why opening refused just now (the rows no longer match the number). */
  blocked?: string | null;
}) {
  const delta = metricDelta(item.value, item.compare_value, item.format, item.key_path, item.compare_key_path);
  const DeltaIcon = delta ? DELTA_ICON[delta.direction] : null;
  const tone = item.tone ?? 'neutral';
  const shown = formatMetricValue(item.value, item.format, item.key_path);
  const face = (
    <>
      <div className="text-xs text-muted-foreground">{item.label}</div>
      <div className=" text-2xl font-semibold tabular-nums text-foreground" title={onClick ? undefined : noEvidence}>
        {shown}
      </div>
      {delta && DeltaIcon && (
        <div
          className={cn(
            'mt-0.5 flex items-center gap-1 text-xs',
            // Direction alone cannot say good or bad — fewer days is
            // progress, fewer offers is not. So the delta only takes a
            // colour when the model said how to read this metric.
            item.tone ? TONE_TEXT[tone] : 'text-muted-foreground',
          )}
        >
          <DeltaIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>
            {delta.text}
            <span className="text-muted-foreground">
              {' '}vs {formatMetricValue(item.compare_value, item.format, item.compare_key_path)}{item.compare_label ? ` ${item.compare_label}` : ''}
            </span>
          </span>
        </div>
      )}
    </>
  );
  return (
    <div
      className="rounded-xl border border-border bg-card"
      style={{ borderLeftWidth: '4px', borderLeftColor: TONE_ACCENT[tone] }}
      data-no-evidence={onClick ? undefined : noEvidence}
    >
      {onClick ? (
        <button
          type="button"
          onClick={onClick}
          aria-label={`${item.label}, ${shown}. Show the rows behind this number`}
          className="block min-h-[44px] w-full rounded-xl p-3 text-left outline-none transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {face}
        </button>
      ) : (
        <div className="p-3">{face}</div>
      )}
      {blocked && (
        <p role="status" className="px-3 pb-3 text-xs text-muted-foreground">{blocked}</p>
      )}
    </div>
  );
}

export function AnswerMetrics({
  block,
  compact = false,
  evidence,
}: {
  block: ResolvedMetricsBlock;
  compact?: boolean;
  /** What opens each number's rows. Absent: every number is plain text and says no rows are available here. */
  evidence?: AssistantEvidence;
}) {
  const { openEvidence } = useEvidence();
  const [blocked, setBlocked] = useState<Record<number, string>>({});
  return (
    <section className={BLOCK_CARD} aria-label={block.title || 'Metrics'}>
      {block.title && <LabelTitle className="mb-3 pb-2 border-b border-border/50">{block.title}</LabelTitle>}
      <div className={cn('grid gap-3 grid-cols-2', compact ? 'md:grid-cols-3' : 'md:grid-cols-3 lg:grid-cols-4')}>
        {block.items.map((item, index) => {
          const resolution = evidence?.forValue(item.key_path);
          const withRows = resolution?.kind === 'rows' ? resolution : null;
          const opens = withRows !== null;
          return (
            <AnswerMetricTile
              key={`${item.key_path}-${index}`}
              item={item}
              onClick={withRows
                ? () => {
                    const reason = openResolution(withRows, openEvidence);
                    setBlocked(prev => {
                      if (reason === null && !(index in prev)) return prev;
                      const next = { ...prev };
                      if (reason === null) delete next[index]; else next[index] = reason;
                      return next;
                    });
                  }
                : undefined}
              noEvidence={opens ? undefined : (resolution?.kind === 'none' ? resolution.reason : 'The rows behind this number are not available here.')}
              blocked={blocked[index]}
            />
          );
        })}
      </div>
    </section>
  );
}

export default AnswerMetrics;
