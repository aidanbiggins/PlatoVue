'use client';

import React, { useContext, useState } from 'react';
import { HelpCircle } from 'lucide-react';
import { HelpDrawer, HelpContent } from '../common/HelpDrawer';
import { IconButton } from '../common/overlay/IconButton';
import { PageTitle } from './HeadingsV2';
import { RouteFoldPicker } from './FoldedViews';
import { PageMoreMenu, type PageMoreItem } from './common/PageMoreMenu';
import { useIsMobile } from '../../hooks/useIsMobile';
import { guidePathForTitle } from '../../help/guideLink';
import { pageQuestion } from './pageMeta';

/**
 * SubViewHeader helpContent format - accepts either:
 * 1. Legacy V2 format with `description` (backwards compat)
 * 2. HelpContent format with `whatYouSee` (same as HelpDrawer)
 */
export type SubViewHelpContent = HelpContent | {
  description: string;
  howItWorks: string;
  whatToLookFor: string[];
  watchOutFor: string[];
};

interface SubViewHeaderProps {
  title: string;
  /**
   * The question the page answers, for a page with no entry in pageMeta.ts.
   * It is shown nowhere on the page: the help drawer opens with it. Pass
   * `navId` instead whenever the page has an entry, so the sidebar, the
   * finder and the help drawer describe a page in the same words. Page state
   * (loading, measuring) goes on the notice line.
   */
  question?: string;
  /** Nav id (pageMeta.ts) whose question opens the help drawer when none is passed. */
  navId?: string;
  /**
   * A line under the header for this page's own scope and data facts (the
   * date range, the time zone, "this week so far"). Shown beside the shell's
   * SubViewHeaderNoticeContext line.
   */
  notice?: React.ReactNode;
  helpContent?: SubViewHelpContent;
  actions?: React.ReactNode;
  /**
   * Pages that answer a neighbouring question, as nav ids (pageMeta.ts
   * RELATED_PAGES). Listed under "Related pages" in the ⋯ menu.
   */
  related?: readonly string[];
  /**
   * The Help article the drawer's full-guide link opens, when it is not the
   * title's page: a view folded into a page (HM friction in Hiring managers)
   * keeps its own article while the page title is the page's.
   */
  guideArticle?: string;
  /**
   * On a phone (below 768px, where the shell shows its phone chrome) the ⋯
   * "More for this page" menu lists these items before the related pages.
   * Wider screens show the page's tools as actions, so their ⋯ holds the
   * related pages only.
   */
  moreItems?: readonly PageMoreItem[];
  /** On a phone, shown in place of `actions` (null shows none). Leave out to keep `actions`. */
  phoneActions?: React.ReactNode;
  /** On a phone, shown in place of `notice` (null shows none). Leave out to keep `notice`. */
  phoneNotice?: React.ReactNode;
  /** The ⋯ button, for a drawer opened from the menu to hand focus back to. */
  moreRef?: React.Ref<HTMLButtonElement | null>;
  /**
   * Below 768px, show the title on screen (smaller, wrapping) on the row with
   * the ? and ⋯, for a page of one thing (a person, a candidate) whose name
   * the app bar does not say. Without it the title is for screen readers only
   * there.
   */
  titleOnPhone?: boolean;
}

/**
 * A line the shell shows under every page title in a section (the Plan pages'
 * "the filters set on other pages do not apply here"). Null everywhere else.
 */
export const SubViewHeaderNoticeContext = React.createContext<React.ReactNode>(null);

/**
 * Standardized sub-view header for all Diagnose tab sub-views.
 * Provides consistent typography, spacing, and help drawer behavior.
 * Uses HelpDrawer internally for the glass translucent effect.
 */
export function SubViewHeader({ title, question, navId, notice: wideNotice, helpContent, actions: wideActions, related, guideArticle, moreItems, phoneActions, phoneNotice, moreRef, titleOnPhone = false }: SubViewHeaderProps) {
  const [showHelp, setShowHelp] = useState(false);
  const notice = useContext(SubViewHeaderNoticeContext);
  const phone = useIsMobile();
  const pageNotice = phone && phoneNotice !== undefined ? phoneNotice : wideNotice;
  const actions = phone && phoneActions !== undefined ? phoneActions : wideActions;
  const pageQuestionText = question ?? (navId ? pageQuestion(navId) : null) ?? undefined;

  // Normalize helpContent to HelpContent format
  const normalizedHelpContent: HelpContent | undefined = helpContent
    ? 'whatYouSee' in helpContent
      ? helpContent
      : {
          whatYouSee: helpContent.description,
          howItWorks: helpContent.howItWorks,
          whatToLookFor: helpContent.whatToLookFor,
          watchOutFor: helpContent.watchOutFor,
        }
    : undefined;

  return (
    <>
      {/* The title, the help, the ⋯ menu and the page's actions: nothing else.
          What the page answers and how it counts live in the help drawer;
          neighbouring pages live in the ⋯ menu. Actions sit beside the title
          whenever they fit and wrap under it only when they cannot. */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 mb-4">
        {/* On a phone the app bar already names the screen, so the title is
            for screen readers only there and the help and ⋯ sit at the right.
            A page that opts in (titleOnPhone) keeps its title on screen, on
            the same row: it takes the room left and wraps, the ? and ⋯ stay
            at the right. */}
        <div className={`min-w-[min(100%,14rem)] flex-1 flex flex-wrap items-center gap-x-2${titleOnPhone ? ' max-md:flex-nowrap' : ''}`}>
          <PageTitle className={titleOnPhone ? 'max-md:min-w-0 max-md:flex-1 max-md:text-lg max-md:break-words' : 'max-md:sr-only'}>{title}</PageTitle>
          <span className={`flex items-center gap-x-1 max-md:ml-auto empty:hidden${titleOnPhone ? ' shrink-0' : ''}`}>
            {helpContent && (
              <IconButton
                onClick={() => setShowHelp(true)}
                className="-my-2 shrink-0"
                aria-label="Show help"
              >
                <HelpCircle className="w-4 h-4" aria-hidden="true" />
              </IconButton>
            )}
            <PageMoreMenu ref={moreRef} items={phone ? moreItems : undefined} related={related} />
          </span>
        </div>

        {/* A page folded with others (pageFolds.ts): on a phone its views'
            picker sits under the header row; wider screens draw the switch
            above the header. Empty, and hidden, everywhere else. */}
        <div className="w-full empty:hidden md:hidden"><RouteFoldPicker /></div>

        {/* Never shrink-0: that sizes the row to its widest content, so a
            row of buttons wider than a phone pushed the page sideways (and
            the fixed bottom nav and drawers with it). min-w-0 + max-w-full
            hand the actions a box no wider than the column, and they wrap
            inside it. */}
        {actions && (
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {actions}
          </div>
        )}
        {(notice || pageNotice) && (
          <div className="w-full space-y-1">
            {notice}
            {pageNotice}
          </div>
        )}
      </div>

      {/* Help Drawer with glass effect */}
      {normalizedHelpContent && (
        <HelpDrawer
          isOpen={showHelp}
          onClose={() => setShowHelp(false)}
          title={title}
          question={pageQuestionText}
          content={normalizedHelpContent}
          guidePath={guideArticle ? `/help/${guideArticle}` : guidePathForTitle(title)}
        />
      )}
    </>
  );
}

export default SubViewHeader;
