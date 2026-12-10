/**
 * CommandCenterSectionHeader: the one header every Command Center panel uses.
 *
 * Out of the card, above it: icon, title, an optional count badge, a "?" that
 * says what the panel answers, and one link-out on the right named for the
 * sidebar page it goes to ("Overview ›", "Forecasting ›", "Capacity ›").
 * Forecast, Actions, Bottlenecks and Health carried this shape by hand; Hires,
 * Starts, Pipeline funnel and Team capacity now use it too, so the page reads
 * as one set of sections. Chart controls stay in a toolbar row inside the card.
 */
import React from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, HelpCircle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { SectionTitle } from './HeadingsV2';
import { Button, IconButton, InfoTip } from '../common/controls';
import { MobileFoldContext, useMobileFoldHeaderSlot } from './MobileSection';

interface CommandCenterSectionHeaderProps {
  icon: LucideIcon;
  title: string;
  /** Beside the title: a count or status badge. */
  badge?: React.ReactNode;
  /** What the panel answers, in a sentence or two. Opens from the "?" beside the title. */
  help?: React.ReactNode;
  /** Name for the "?" control, for screen readers. */
  helpLabel?: string;
  /** Controls that belong to the whole section (a horizon switch), before the link. */
  actions?: React.ReactNode;
  /** The panel's way to the page behind it, named for that page. */
  link?: { label: string; onClick: () => void };
}

/**
 * The fold's title row only while the fold is open: shut, the row is the
 * title and its one-line summary, as it was before the first open (the fold
 * mounts its children then). Keyed on the fold's toggle, the button just
 * before the slot's box (CollapsibleSection).
 */
const OPEN_FOLD_ONLY = 'contents [[aria-expanded=false]+div>.contents>&]:hidden';

export function CommandCenterSectionHeader({ icon: Icon, title, badge, help, helpLabel, actions, link }: CommandCenterSectionHeaderProps) {
  // Inside a phone fold the fold already says the title: say it once.
  const folded = React.useContext(MobileFoldContext) === title;
  // A fold that shares its title row takes the badge, "?" and link there.
  const foldRow = useMobileFoldHeaderSlot(title);
  const helpButton = help && (
    <InfoTip side="top" content={<div className="text-xs">{help}</div>}>
      <IconButton aria-label={helpLabel ?? `About ${title}`} className="-my-2 -ml-2">
        <HelpCircle className="h-4 w-4" aria-hidden="true" />
      </IconButton>
    </InfoTip>
  );
  const linkButton = link && (
    <Button variant="ghost" onClick={link.onClick} className="shrink-0 text-muted-foreground">
      {link.label}
      <ChevronRight className="h-4 w-4" aria-hidden="true" />
    </Button>
  );
  if (foldRow) {
    return (
      <>
        {(badge || helpButton || linkButton) && createPortal(<span className={OPEN_FOLD_ONLY}>{badge}{helpButton}{linkButton}</span>, foldRow)}
        {actions && <div className="mb-3 flex flex-wrap items-center gap-2">{actions}</div>}
      </>
    );
  }
  if (folded && !badge && !help && !actions && !link) return null;
  return (
    <div className={`${folded ? 'mb-3' : 'mb-3 pb-2 border-b border-border/50'} flex flex-wrap items-center justify-between gap-x-2`}>
      <div className="flex min-h-[44px] min-w-0 flex-wrap items-center gap-2">
        {!folded && <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
        {!folded && <SectionTitle>{title}</SectionTitle>}
        {badge}
        {helpButton}
      </div>
      {(actions || link) && (
        <div className="flex items-center gap-2">
          {actions}
          {linkButton}
        </div>
      )}
    </div>
  );
}

export default CommandCenterSectionHeader;
