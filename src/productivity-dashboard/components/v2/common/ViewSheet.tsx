/**
 * ViewSheet — a phone's one place for how a page's list or chart is shown
 * (which rows, sort, grouping, what a box counts): a View button beside the
 * search opens a bottom sheet of sections, and a fixed line under the toolbar
 * always says how the view is set.
 *
 * Each choice applies as it is made, so the sheet has no Apply, only Done.
 * The state line keeps two lines' room and is never clamped, so a choice
 * rewrites its words in place and the content under it never moves.
 *
 *   <ViewButton state={viewState} onClick={() => setOpen(true)} />
 *   <ViewStateLine>{viewState}</ViewStateLine>
 *   <ViewSheet open={open} onClose={() => setOpen(false)} subtitle="Open req status">
 *     <ViewSheetSection label="Sort by" labelId="page-sheet-sort">
 *       <Select labelledBy="page-sheet-sort" … />
 *     </ViewSheetSection>
 *   </ViewSheet>
 */
import React, { forwardRef } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { cn } from '../../../../lib/utils';
import { Button } from '../../common/controls';
import { GlassDrawer } from '../../common/overlay/GlassDrawer';

interface ViewSheetProps {
  open: boolean;
  onClose: () => void;
  /** Default "View options". */
  title?: string;
  /** The page's name, as the sheet's eyebrow. */
  subtitle?: string;
  /** Runs once the sheet has finished closing (focus hand-back, cleanup). */
  onAfterClose?: () => void;
  /** ViewSheetSection elements, in the order the page reads. */
  children: React.ReactNode;
}

/** The bottom sheet (a side panel at 768 and wider) with the page's view choices and a Done button. */
export function ViewSheet({ open, onClose, title = 'View options', subtitle, onAfterClose, children }: ViewSheetProps) {
  return (
    <GlassDrawer
      open={open}
      onClose={onClose}
      onAfterClose={onAfterClose}
      title={title}
      subtitle={subtitle}
      footer={<Button variant="secondary" className="w-full" onClick={onClose}>Done</Button>}
    >
      <div className="space-y-5">{children}</div>
    </GlassDrawer>
  );
}

interface ViewSheetSectionProps {
  /** The section's name ("Show", "Sort by", "Group by"). */
  label: React.ReactNode;
  /** An id for the label, for the control under it to name itself by (Select `labelledBy`). */
  labelId?: string;
  children: React.ReactNode;
}

/** One group of choices in the sheet: a small label over its controls. */
export function ViewSheetSection({ label, labelId, children }: ViewSheetSectionProps) {
  return (
    <div className="space-y-2">
      <p id={labelId} className="text-xs text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

interface ViewButtonProps {
  /** How the view is set, in the state line's words: the button's accessible name carries it. */
  state: string;
  onClick: () => void;
  className?: string;
}

/** The toolbar's one View button (44px), which opens the sheet. */
export const ViewButton = forwardRef<HTMLButtonElement, ViewButtonProps>(function ViewButton({ state, onClick, className }, ref) {
  return <Button ref={ref} variant="secondary" icon={SlidersHorizontal} aria-label={`View options: ${state}`} className={className} onClick={onClick}>View</Button>;
});

interface ViewStateLineProps {
  children: React.ReactNode;
  id?: string;
  className?: string;
}

/** The line under the toolbar that says how the view is set. Two lines are always reserved and nothing is cut off. */
export function ViewStateLine({ children, id, className }: ViewStateLineProps) {
  return <p id={id} className={cn('min-h-[2.25rem] px-1 text-xs leading-[1.125rem] text-muted-foreground', className)}>{children}</p>;
}
