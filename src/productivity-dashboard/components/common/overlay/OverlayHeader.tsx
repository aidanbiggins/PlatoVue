import React from 'react';
import { X } from 'lucide-react';
import { SectionTitle } from '../../v2/HeadingsV2';
import { IconButton } from './IconButton';

interface OverlayHeaderProps {
  title: string;
  titleId: string;
  subtitle?: string;
  description?: React.ReactNode;
  descriptionId: string;
  icon?: React.ReactNode;
  /** Pinned under the title: section tabs, a report switch. */
  toolbar?: React.ReactNode;
  onClose: () => void;
  hideClose?: boolean;
  /** A keyboard open lands on Close even when the description holds a link. */
  focusCloseFirst?: boolean;
  /**
   * The phone sheet's header: a grabber, then the title (two lines at most)
   * and the close button in one row. The eyebrow and description move into
   * the scrolling body, so the pinned part stays about 60px tall instead of
   * taking a third of a small screen.
   */
  compact?: boolean;
}

export function OverlayHeader({
  title, titleId, subtitle, description, descriptionId, icon, toolbar, onClose, hideClose, focusCloseFirst, compact,
}: OverlayHeaderProps) {
  const close = !hideClose && (
    <IconButton
      aria-label="Close"
      onClick={onClose}
      data-initial-focus={focusCloseFirst ? '' : undefined}
      className="shrink-0 rounded-full border border-border/60 bg-background/35 hover:bg-background/65"
    >
      <X className="h-5 w-5" aria-hidden="true" />
    </IconButton>
  );

  if (compact) {
    return (
      <header className="glass-drawer-header shrink-0" data-sheet-handle="">
        <div className="flex justify-center pb-1 pt-2" aria-hidden="true">
          <span className="h-1 w-9 rounded-full bg-muted-foreground/40" />
        </div>
        <div className={`flex min-h-[48px] items-center gap-3 px-4 ${toolbar ? 'pb-1' : 'pb-2'}`}>
          {icon && <div className="shrink-0" aria-hidden="true">{icon}</div>}
          <SectionTitle id={titleId} className="min-w-0 flex-1 line-clamp-2 break-words leading-snug">{title}</SectionTitle>
          {close}
        </div>
        {toolbar && <div className="px-4 pb-2">{toolbar}</div>}
      </header>
    );
  }

  return (
    <header className="glass-drawer-header flex shrink-0 items-start justify-between gap-4 p-5 md:p-6">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {icon && <div className="shrink-0" aria-hidden="true">{icon}</div>}
        <div className="min-w-0 flex-1">
          {subtitle && (
            <p className="mb-2 text-xs font-medium text-muted-foreground">{subtitle}</p>
          )}
          <SectionTitle id={titleId} className="break-words leading-snug">{title}</SectionTitle>
          {description && (
            <div id={descriptionId} className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</div>
          )}
          {toolbar && <div className="mt-3">{toolbar}</div>}
        </div>
      </div>
      {close}
    </header>
  );
}

/**
 * The eyebrow and description at the top of a phone sheet's scrolling body,
 * where they were pinned in the header on larger screens.
 */
export function OverlaySheetIntro({
  subtitle, description, descriptionId,
}: { subtitle?: string; description?: React.ReactNode; descriptionId: string }) {
  if (!subtitle && !description) return null;
  return (
    <div className="space-y-1" data-sheet-intro="">
      {subtitle && <p className="text-xs font-medium text-muted-foreground">{subtitle}</p>}
      {description && (
        <div id={descriptionId} className="text-sm leading-relaxed text-muted-foreground">{description}</div>
      )}
    </div>
  );
}
