/**
 * SharedPipelineCells — the coloured stage boxes on a shared link.
 *
 * The same picture the app's Open Req Status table draws: each box tinted by
 * its stage's volume (green enough, orange/red short, a check once a later stage alone is enough, red gap), the stale count and upcoming interviews under
 * it, then the pass-through rate to the next stage (with "Exp" when it is a
 * historical estimate rather than a settled result) and the expected yield.
 *
 * Presentational, and every number is already computed
 * (services/sharedPipelineView): no context, no candidates, so it renders the
 * same on a page with no login. A box opens the role, not its applications.
 */

import React from 'react';
import { Check } from 'lucide-react';
import type { SharedPipelineCells as Cells, PipelineTone } from '../../../services/sharedPipelineView';

const SHADING: Record<PipelineTone, string> = {
  success: 'bg-success/15 text-success ring-1 ring-inset ring-success/30',
  warning: 'bg-warning/15 text-warning ring-1 ring-inset ring-warning/30',
  danger: 'bg-destructive/15 text-destructive ring-1 ring-inset ring-destructive/30',
  neutral: 'bg-muted/50 text-foreground',
};

/** A stage a later stage already covers. */
const COVERED = 'bg-success/5 text-success ring-1 ring-inset ring-success/20';

const PTR_COLOR: Record<PipelineTone, string> = {
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-destructive',
  neutral: 'text-muted-foreground',
};

export interface SharedPipelineCellsProps {
  cells: Cells;
  /** Opens the role. The rows behind a stage stay in the workspace. */
  onSelect?: () => void;
  roleLabel: string;
}

export function SharedPipelineCells({ cells, onSelect, roleLabel }: SharedPipelineCellsProps) {
  return (
    <div>
      <div
        className="grid grid-cols-3 gap-1 sm:grid-cols-[repeat(var(--pipeline-columns),minmax(0,1fr))]"
        style={{ '--pipeline-columns': Math.max(1, cells.stages.length) } as React.CSSProperties}
      >
        {cells.stages.map(stage => (
          <div key={stage.key} className="min-w-0 self-start px-0.5 py-2 text-center">
            <button
              type="button"
              onClick={onSelect}
              disabled={!onSelect}
              title={`${stage.current.toLocaleString()} current / ${stage.everLabel} ever reached.${stage.note ? ` ${stage.note}` : stage.gap ? ' Red: the first empty stage with fewer than 1 expected from the stage before.' : ''}`}
              aria-label={`${stage.label}: ${stage.current.toLocaleString()} current of ${stage.everLabel} ever reached${stage.stale ? `, ${stage.stale} stale` : ''}. ${roleLabel}`}
              className="block min-h-11 w-full min-w-0 rounded-lg enabled:hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default"
            >
              <span className={`flex items-center justify-center gap-1 truncate rounded-lg py-2 text-sm font-semibold tabular-nums ${stage.covered ? COVERED : SHADING[stage.tone]}`}>
                {stage.covered && <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
                {stage.current.toLocaleString()}
                <span className="text-xs font-normal text-muted-foreground">/{stage.everLabel}</span>
              </span>
            </button>
            <span className="mt-1 block break-words text-xs text-muted-foreground xl:hidden">{stage.label}</span>
            {stage.ptr && (
              <span className="mt-2 block text-xs tabular-nums">
                <span
                  title={`${stage.label} → ${stage.ptr.destination}: ${stage.ptr.label}${stage.ptr.expected ? ' expected' : ' observed'}. ${stage.ptr.comparison}.`}
                  className={`block ${PTR_COLOR[stage.ptr.tone]}`}
                >
                  <span className="flex items-center gap-0.5">
                    <span aria-hidden="true" className="h-px min-w-0 flex-1 bg-current opacity-40" />
                    <span className="shrink-0 whitespace-nowrap">{stage.ptr.label}</span>
                    <span aria-hidden="true" className="min-w-0 flex-1 border-t border-current opacity-40" />
                    <span aria-hidden="true">›</span>
                  </span>
                  <span className="sr-only">{stage.ptr.comparison}.</span>
                  <span className="block h-4 whitespace-nowrap text-muted-foreground">{stage.ptr.expected ? 'Exp' : ' '}</span>
                </span>
                {stage.yieldLabel && (
                  <span
                    title={`${stage.yieldLabel.replace('≈', '')} expected to reach ${stage.ptr.destination} from ${stage.current.toLocaleString()} current candidates. Excludes future sourcing.`}
                    className="block text-xs font-medium text-foreground"
                  >
                    {stage.yieldLabel}
                  </span>
                )}
                <span className={stage.ptr.destination === 'Accepted' ? 'block text-muted-foreground' : 'sr-only'}>
                  {stage.ptr.destination === 'Accepted' ? 'Accepted' : `to ${stage.ptr.destination}`}
                </span>
              </span>
            )}
            {stage.stale > 0 && <span className="mt-1 block rounded bg-warning/10 text-xs font-medium text-warning">{stage.stale} stale</span>}
            {stage.gap && <span className="mt-1 block rounded bg-destructive/10 text-xs font-medium text-destructive">gap</span>}
            {stage.scheduled > 0 && (
              <span title={`${stage.scheduled} of ${stage.current} candidates have a recorded future interview in this or a later stage.`} className="mt-1 block text-xs text-foreground">
                <span className="block">{stage.scheduled} upcoming</span>
                <span className="block">{stage.scheduled === 1 ? 'interview' : 'interviews'}</span>
              </span>
            )}
          </div>
        ))}
      </div>
      <p title={`${cells.health.detail} Modelled on this leader's own roles, not the whole organization.`} className="mt-1 text-xs text-muted-foreground">Role coverage · {cells.health.label}</p>
      {cells.unmapped > 0 && (
        <p className="mt-1 text-xs text-muted-foreground">{cells.unmapped.toLocaleString()} unmapped {cells.unmapped === 1 ? 'application' : 'applications'}</p>
      )}
    </div>
  );
}

export default SharedPipelineCells;
