/**
 * EmptyStateV2 — the one empty state for V2.
 *
 * Every "nothing here" block on a V2 screen is the same shape: a centred
 * column with a featured icon (the caller's, or its tone's), a title (the
 * empty-state title, or the label rung inside a card), one sentence of
 * explanation and at most two actions. This component owns that
 * shape so no tab hand-rolls it again.
 *
 *   <EmptyStateV2
 *     icon={Users}
 *     title="No workload to analyze"
 *     description="No open requisition has a recruiter assigned in this period."
 *     actions={<Button onClick={clearFilters}>Clear filters</Button>}
 *   />
 *
 * - `tone="success"` is the "all clear" state (a green check in a tinted
 *   roundel): the screen is empty because there is nothing wrong, not because
 *   data is missing.
 * - `tone="warning"` is the "empty for a reason you should know about" state —
 *   the team is over capacity, the data does not cover what this screen
 *   measures. Nothing is broken, but the emptiness is a finding.
 * - `tone="danger"` is the "this cannot run" state: the screen has nothing to
 *   show because a required input is missing or a computation failed.
 * - `size="sm"` is for inside a card, a `DataTableV2` empty cell or a drawer.
 * - `role="status"` when the block announces the result of something the user
 *   just did (a filter, a search, a save).
 *
 * The caller keeps the surface: this renders no panel, border or background,
 * so it drops straight into a `glass-panel`, a table cell or a drawer section.
 */

import React from 'react';
import { AlertTriangle, CheckCircle2, CircleAlert, Inbox } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { EmptyStateTitle, LabelTitle } from './HeadingsV2';

/**
 * A lucide icon component (or anything with the same call signature).
 *
 * `aria-hidden` spells out React's `Booleanish` (`'false'` included): a lucide
 * icon's own `propTypes` are typed against it, and a narrower literal here
 * makes every `icon={Users}` fail to type-check.
 */
export type EmptyStateV2Icon = React.ComponentType<{
  className?: string;
  'aria-hidden'?: boolean | 'true' | 'false';
}>;

export type EmptyStateV2Tone = 'neutral' | 'success' | 'warning' | 'danger';

/**
 * Roundel tint, its soft outer ring and the icon colour per tone, as Untitled
 * UI sets a featured icon. The caller never picks these.
 */
const TONE_CLASSES: Record<EmptyStateV2Tone, { roundel: string; icon: string }> = {
  neutral: { roundel: 'bg-muted/60 ring-muted/25', icon: 'text-muted-foreground' },
  success: { roundel: 'bg-success/10 ring-success/5', icon: 'text-success' },
  warning: { roundel: 'bg-warning/10 ring-warning/5', icon: 'text-warning' },
  danger: { roundel: 'bg-destructive/10 ring-destructive/5', icon: 'text-destructive' },
};

/**
 * The icon a state carries when the caller names none: without one, a tone
 * had no visible mark at all and a small state floated as bare text.
 */
const TONE_ICON: Record<EmptyStateV2Tone, EmptyStateV2Icon> = {
  neutral: Inbox,
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: CircleAlert,
};

export interface EmptyStateV2Props {
  /** Lucide icon shown in the roundel. Omitted, the tone's own icon is used. */
  icon?: EmptyStateV2Icon;
  title: React.ReactNode;
  description?: React.ReactNode;
  /**
   * One or two `Button`s. Rendered in a centred wrapping row. The first is
   * `primary`, the second `secondary`, so the way forward weighs the same on
   * every page (controls README, action weight).
   */
  actions?: React.ReactNode;
  /**
   * `success` = the "all clear" state, `warning` = empty for a reason worth
   * knowing, `danger` = the screen could not be computed at all.
   */
  tone?: EmptyStateV2Tone;
  /** `sm` inside cards, table empty cells and drawers. */
  size?: 'md' | 'sm';
  className?: string;
  /** Pass `status` when the block announces a result. */
  role?: string;
  'aria-live'?: React.AriaAttributes['aria-live'];
}

export function EmptyStateV2({
  icon,
  title,
  description,
  actions,
  tone = 'neutral',
  size = 'md',
  className,
  ...rest
}: EmptyStateV2Props) {
  const small = size === 'sm';
  const toneClasses = TONE_CLASSES[tone] ?? TONE_CLASSES.neutral;
  const Icon = icon ?? TONE_ICON[tone] ?? Inbox;
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center',
        small ? 'py-8' : 'py-12',
        className
      )}
      {...rest}
    >
      <div
        className={cn(
          'mb-3 flex items-center justify-center rounded-full',
          small ? 'size-10 ring-4' : 'size-12 ring-8',
          toneClasses.roundel
        )}
      >
        <Icon
          className={cn(small ? 'size-5' : 'size-6', toneClasses.icon)}
          aria-hidden="true"
        />
      </div>
      {/* Inside a card the state sits under that card's own title: it takes
          the label rung so it never reads louder than the section it is in. */}
      {small ? <LabelTitle>{title}</LabelTitle> : <EmptyStateTitle>{title}</EmptyStateTitle>}
      {description ? (
        <p className={cn('text-muted-foreground max-w-md mx-auto', small ? 'mt-1 text-xs' : 'mt-1 text-sm')}>{description}</p>
      ) : null}
      {actions && <div className="mt-4 flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  );
}

export default EmptyStateV2;
