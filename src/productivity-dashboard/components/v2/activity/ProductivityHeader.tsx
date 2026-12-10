'use client';

/**
 * The Productivity page's header: the period, the goals in force, the
 * Raw / Weighted switch and the notices that say what a filter hides.
 *
 * The date range is the master bar's; the page owns only its display
 * controls. The goals editor is admin-only (TeamGoalsEditButton decides).
 *
 * On a phone the header is the question, the help and the ⋯ menu (Edit
 * goals, the one person's recruiter detail, the related pages), then one
 * short period line and Raw / Weighted as the page's one full-width switch.
 */

import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Pencil, UserRound } from 'lucide-react';
import { Button, InfoTip, Notice, Segmented } from '../../common/controls';
import { SubViewHeader } from '../SubViewHeader';
import type { PageMoreItem } from '../common/PageMoreMenu';
import { useIsMobile } from '../../../hooks/useIsMobile';
import type { ProductivityMode } from '../../../types/recruiterProductivityTypes';
import type { TeamGoalFigures } from '../../../types/teamGoalTypes';
import { TeamGoalsEditButton, useGoalsEditAccess } from './TeamGoalsEditButton';
import { TeamGoalsModal, type GoalPerson } from './TeamGoalsModal';
import { PRODUCTIVITY_COPY } from './productivityHelp';
import { PRODUCTIVITY_HELP } from '../../../help/pageHelp';
import { relatedPages } from '../pageMeta';

const MODE_OPTIONS: { value: ProductivityMode; label: string }[] = [
  { value: 'raw', label: 'Raw' },
  { value: 'weighted', label: 'Weighted' },
];

/** Which goals the "/ goal" figures use, in one line. */
export function ProductivityGoalLine({ goals }: { goals: TeamGoalFigures }) {
  const goalLine =
    goals.status === 'loading'
      ? 'Goals: –'
      : goals.revisionLine;
  if (!goalLine) return null;
  return (
    <p className="text-xs text-muted-foreground" data-testid="productivity-goal-line">
      {goalLine}
      {goals.local && goals.goalsInForce && <span> · Demo goals, saved in this browser only</span>}
    </p>
  );
}

export interface ProductivityHeaderProps {
  /** Who the goals editor lists. */
  goalPeople: GoalPerson[];
  /** A masked name for someone not in the view. */
  goalNameOf: (userId: string) => string;
  /** "Sep 1 – Oct 31, 2026 · held and sourced counted through Sep 28; offers and hires through Oct 31", led by who when the Recruiters filter narrows. */
  periodLine: string;
  goals: TeamGoalFigures;
  mode: ProductivityMode;
  onModeChange: (mode: ProductivityMode) => void;
  /**
   * Notice sentences, most important first. On a phone the page shows the
   * goal line and the notes about hidden goals under the tiles instead.
   */
  notices: Array<{ key: string; text: string; tone?: 'neutral' | 'info' | 'warning' }>;
  /** Set when the Recruiters filter names exactly one person. */
  singleRecruiter: { name: string; onOpen: () => void } | null;
}

export function ProductivityHeader({ goalPeople, goalNameOf, periodLine, goals, mode, onModeChange, notices, singleRecruiter }: ProductivityHeaderProps) {
  const phone = useIsMobile();
  const goalsAccess = useGoalsEditAccess();
  const moreRef = useRef<HTMLButtonElement | null>(null);
  // A phone's goals editor, opened from ⋯: mounted on the first open and
  // kept, so it can animate out. Wider screens use the button's own.
  const [goalsOpen, setGoalsOpen] = useState(false);
  const [goalsMounted, setGoalsMounted] = useState(false);
  useEffect(() => { if (!phone) setGoalsOpen(false); }, [phone]);
  const moreItems: PageMoreItem[] = [
    ...(goalsAccess === 'edit' ? [{ label: 'Edit goals', icon: <Pencil className="h-4 w-4" aria-hidden="true" />, onSelect: () => { setGoalsMounted(true); setGoalsOpen(true); } }] : []),
    ...(singleRecruiter ? [{ key: 'recruiter-detail', label: `Open ${singleRecruiter.name}’s recruiter detail`, icon: <UserRound className="h-4 w-4" aria-hidden="true" />, onSelect: singleRecruiter.onOpen }] : []),
  ];
  const modeSwitch = (
    <Segmented
      ariaLabel="Raw or weighted counts"
      options={MODE_OPTIONS}
      value={mode}
      onChange={onModeChange}
      fill
      className="w-full md:w-auto"
    />
  );
  const goalLine =
    goals.status === 'loading'
      ? 'Goals: –'
      : goals.revisionLine;
  // A phone says which goals are in force under the tiles they apply to.
  const showGoalLine = !!goalLine && !phone;
  return (
    <div data-testid="productivity-header">
      <SubViewHeader
        title="Productivity"
        related={relatedPages('diagnose:activity')}
        navId="diagnose:activity"
        notice={<p className="text-xs text-muted-foreground">{periodLine}</p>}
        helpContent={PRODUCTIVITY_HELP}
        actions={(
          // One row at every width: on a phone the switch and the goals
          // button stacked into two full-width bars above the first number.
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <div className="flex min-w-0 flex-1 items-center gap-1 sm:flex-none">
              {modeSwitch}
              <InfoTip content={<p className="text-xs">{PRODUCTIVITY_COPY.weightedTip}</p>} label="What weighted means" />
            </div>
            <TeamGoalsEditButton people={goalPeople} nameOf={goalNameOf} />
          </div>
        )}
        phoneActions={null}
        moreItems={moreItems}
        moreRef={moreRef}
      />
      {/* A phone's one control row: the switch changes every number on the
          page, so it stays in sight. What weighted means and who sets goals
          are in the page's help. */}
      {phone && <div className="mb-3">{modeSwitch}</div>}
      {(showGoalLine || (singleRecruiter && !phone)) && (
        <div className="-mt-2 mb-3 flex flex-col gap-1 md:flex-row md:flex-wrap md:items-center md:gap-3">
          {showGoalLine && <ProductivityGoalLine goals={goals} />}
          {singleRecruiter && !phone && (
            <Button variant="ghost" size="sm" className="w-full md:w-auto min-h-[44px] justify-start" onClick={singleRecruiter.onOpen}>
              Open {singleRecruiter.name}’s recruiter detail
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </Button>
          )}
        </div>
      )}
      {notices.length > 0 && (
        <div className="mb-3 space-y-2">
          {notices.map((n) => (
            <Notice key={n.key} tone={n.tone ?? 'neutral'} compact>
              {n.text}
            </Notice>
          ))}
        </div>
      )}
      {phone && goalsMounted && (
        <TeamGoalsModal open={goalsOpen} people={goalPeople} nameOf={goalNameOf} onClose={() => setGoalsOpen(false)} onAfterClose={() => moreRef.current?.focus()} />
      )}
    </div>
  );
}
