/**
 * MobileSection — fold a secondary panel away on a phone, leave the desktop
 * layout exactly as it was.
 *
 * A screen that stacks eight panels is eight screens of scrolling on a 390px
 * phone before the reader reaches the ninth. Below `md` this wraps the panel
 * in a `CollapsibleSection`, closed, with a one-line `summary` so the folded
 * state still says something ("12 recruiters · 3 over capacity"). From `md` up
 * it renders the children and nothing else — no chevron, nothing to open, no
 * change to a layout the desktop pass already settled. A panel that did carry
 * a section header before it was folded keeps it with `desktopHeader`.
 *
 *   <MobileSection id="cc-actions" title="Actions" summary={`${n} open`}>
 *     <ActionsPanelSection … />
 *   </MobileSection>
 *
 * `lazy` is on: an expensive chart or table inside a closed section never
 * mounts on a phone at all.
 *
 * This is the wrapper to reach for. `CollapsibleSection` is the primitive it
 * wraps: call it directly only where a disclosure on the desktop is the point
 * (the reader is meant to fold the panel away on a large screen too).
 *
 * The fold's title row can carry a badge, a "?" or a link: `headerExtra`, or,
 * with `shareHeader`, the badge/help/link of the header inside the fold that
 * has the same title (`useMobileFoldHeaderSlot`), so that header does not
 * leave a row of its own under the fold's.
 */

import React, { useMemo, useState } from 'react';
import { CollapsibleSection } from '../common/CollapsibleSection';
import { useIsMobile } from '../../hooks/useIsMobile';
import { LabelTitle } from './HeadingsV2';

/**
 * The title of the phone fold around a panel, or null outside one. The fold
 * already prints that title, so a header inside it with the same title
 * (CommandCenterSectionHeader) leaves its own out; a second panel in the same
 * fold, under its own title, keeps it.
 */
export const MobileFoldContext = React.createContext<string | null>(null);

interface MobileFoldHeader {
  title: string;
  slot: HTMLElement | null;
}

const MobileFoldHeaderContext = React.createContext<MobileFoldHeader | null>(null);

/**
 * The fold's title row, for the header inside it with the same title: portal
 * its badge, "?" and link there (`createPortal(…, slot)`) and leave out its
 * own row. Null on a wide screen, outside a fold, under another title, or
 * when the fold does not share its row (`shareHeader`), so the header then
 * draws itself as before.
 */
export function useMobileFoldHeaderSlot(title: string): HTMLElement | null {
  const fold = React.useContext(MobileFoldHeaderContext);
  return fold && fold.title === title ? fold.slot : null;
}

export interface MobileSectionProps {
  /** Stable id — names the region for `aria-controls`. */
  id: string;
  /** Section heading, shown only on a phone. */
  title: string;
  /** One line shown beside the title while collapsed. */
  summary?: React.ReactNode;
  /** Open on a phone by default. Default `false`. */
  defaultOpenMobile?: boolean;
  /** Mount children only once opened. Default `true`. */
  lazy?: boolean;
  /**
   * Also render `title` as the standard section header from `md` up — for a
   * panel that carried one before it was folded on mobile. Default `false`:
   * the Command Center panels bring their own headers.
   */
  desktopHeader?: boolean;
  className?: string;
  /** On the fold's title row, beside the title: a badge, a "?", a link. Phone only. */
  headerExtra?: React.ReactNode;
  /**
   * Lend the fold's title row to the header inside with the same title
   * (`useMobileFoldHeaderSlot`). Phone only. Default `false`. What it portals
   * shows once the children have mounted: with `lazy` (the default), after
   * the first open. Pass a badge that must show before that as `headerExtra`.
   */
  shareHeader?: boolean;
  children: React.ReactNode;
}

export function MobileSection({
  id,
  title,
  summary,
  defaultOpenMobile = false,
  lazy = true,
  desktopHeader = false,
  className,
  headerExtra,
  shareHeader = false,
  children,
}: MobileSectionProps) {
  const isMobile = useIsMobile();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const foldHeader = useMemo(() => (shareHeader ? { title, slot } : null), [shareHeader, title, slot]);

  if (!isMobile) {
    // `className` usually carries the panel's place in a grid (`order-2
    // lg:order-none`); dropping the wrapper would drop that with it.
    if (!desktopHeader && !className) return <>{children}</>;
    return (
      <div className={className}>
        {desktopHeader && (
          <div className="flex items-center justify-between mb-3 pb-2 border-b border-border/50">
            <LabelTitle>{title}</LabelTitle>
          </div>
        )}
        {children}
      </div>
    );
  }

  return (
    <CollapsibleSection
      id={id}
      title={title}
      summary={summary}
      defaultOpenMobile={defaultOpenMobile}
      lazy={lazy}
      className={className}
      headerExtra={headerExtra}
      headerSlotRef={shareHeader ? setSlot : undefined}
    >
      <MobileFoldContext.Provider value={title}>
        <MobileFoldHeaderContext.Provider value={foldHeader}>{children}</MobileFoldHeaderContext.Provider>
      </MobileFoldContext.Provider>
    </CollapsibleSection>
  );
}

export default MobileSection;
