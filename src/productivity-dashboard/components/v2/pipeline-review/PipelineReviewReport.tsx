/**
 * PipelineReviewReport — a funnel report for a few named groups.
 *
 * The groups side by side, week by week, in one table (the shape leaders
 * sketch in a spreadsheet), with the roles each group covers under it; then,
 * when asked for, each group's open roles with pass-through rates and
 * pipeline health. Presentational: the app passes `onCell` (a count opens
 * its people) and the live Open Req table; a login-free link passes neither
 * and gets numbers only. Laid out to print, so "Save as PDF" is a document.
 */

import React from 'react';
import { ExternalLink } from 'lucide-react';
import type { LeaderViewPack } from '../../../services/leaderViewService';
import type { OpenReqRow } from '../../../services/openReqStatusService';
import type { PipelineReviewColumn, PipelineReviewInterviewMeasure, PipelineReviewRole, PipelineReviewWeek } from '../../../services/pipelineReviewService';
import { LabelTitle } from '../HeadingsV2';
import { Disclosure } from '../../common/controls';
import { SharedOpenReqStatus } from '../leader/SharedOpenReqStatus';
import { PipelineReviewFunnelTable } from './PipelineReviewFunnelTable';

export interface PipelineReviewGroupView {
  label: string;
  leaders: Array<{ name: string; title: string | null }>;
  /** Leaders named in the link that the published org structure no longer holds. */
  missingLeaders?: number;
  /** Title words the group is narrowed to; empty means every role in the branches. */
  titleTerms?: string[];
  pack: LeaderViewPack;
  openReqRows: OpenReqRow[];
  people: Record<string, string>;
  weeks: PipelineReviewWeek[];
  roles: PipelineReviewRole[];
}

export interface PipelineReviewReportProps {
  groups: PipelineReviewGroupView[];
  columns: PipelineReviewColumn[];
  /** Show each group's open roles under the table. */
  detail: boolean;
  /**
   * What the screen, HM screen and onsite columns count. Reports count
   * interviews held; a link shared before that stored stage entries and is
   * shown with the words it was made with.
   */
  interviews?: PipelineReviewInterviewMeasure;
  /** Opens the people behind one count (app only). */
  onCell?: (groupIndex: number, week: PipelineReviewWeek, column: PipelineReviewColumn) => void;
  /** Link to the group in Open Req Status (app only). */
  openReqHref?: (groupIndex: number) => string | null;
  /**
   * The group's open roles. The app passes the live Open Req Status table
   * (stage boxes, candidates, Greenhouse links); a shared link leaves it out
   * and gets the number-only table.
   */
  renderOpenReqs?: (group: PipelineReviewGroupView, groupIndex: number) => React.ReactNode;
}

function scopeLine(group: PipelineReviewGroupView): string {
  const who = group.leaders.length
    ? group.leaders.map(leader => `${leader.name}${leader.title ? `, ${leader.title}` : ''}`).join(' · ')
    : 'No leader found in the published org structure';
  const terms = (group.titleTerms ?? []).map(term => term.trim()).filter(Boolean);
  return `${who} · full reporting chains${terms.length ? ` · roles whose title contains ${terms.map(term => `“${term}”`).join(' or ')}` : ''}`;
}

export function PipelineReviewReport({ groups, columns, detail, interviews = 'held', onCell, openReqHref, renderOpenReqs }: PipelineReviewReportProps) {
  const weeks = groups[0]?.weeks.length ?? 0;
  const countingRules = (
    <>
      Weeks run Monday to Sunday. {interviews === 'entered'
        ? 'Recruiter screens, HM screens and interviews count people entering that stage in the week;'
        : 'Entered recruiter screen, HM screen and onsite count the candidates moved into the stage in the week; recruiter screens, HM screens and onsites held count interviews held in the week: Greenhouse marked the interview complete, or a scorecard was filed for it, each interview once, in the week of its first sitting, even when split over several days; screens done without a Greenhouse interview record are not counted; entered and held in one week are different people, so neither is a rate of the other;'} applications by applied date; offers by the day extended; hires by hire date; offer declines when the candidate turned the offer down; withdrawals when the candidate withdrew. A hiring manager&apos;s résumé review counts as Review, not an HM screen. A group covers every requisition owned by a hiring manager in its leaders&apos; reporting chains, narrowed by title words when given.
    </>
  );
  return (
    <div className="space-y-8">
      <section className="glass-panel space-y-4 p-4" aria-label="Funnel activity by week">
        <LabelTitle className="pb-2 border-b border-border/50">Funnel activity · last {weeks} weeks</LabelTitle>
        <ul className="space-y-1 text-xs text-muted-foreground">
          {groups.map((group, index) => (
            <li key={group.label + index}>
              <span className="font-semibold text-foreground">{group.label}</span> — {scopeLine(group)}
              {!!group.missingLeaders && <span className="text-warning"> · {group.missingLeaders} named {group.missingLeaders === 1 ? 'leader is' : 'leaders are'} no longer in the org chart and left out</span>}
            </li>
          ))}
        </ul>
        {groups.length > 0 && <PipelineReviewFunnelTable groups={groups} columns={columns} interviews={interviews} onCell={onCell} />}
      </section>

      {detail && groups.map((group, groupIndex) => {
        const href = openReqHref?.(groupIndex) ?? null;
        return (
          <section key={`${group.label}-${groupIndex}`} aria-label={`${group.label}: open roles`} className="space-y-3 print:break-before-page">
            <div className="flex flex-wrap items-end justify-between gap-2 border-b border-border/50 pb-2">
              <div>
                <h2 className="text-lg font-semibold text-foreground">{group.label} · open roles</h2>
                <p className="text-xs text-muted-foreground">{scopeLine(group)}</p>
              </div>
              {href && (
                <a href={href} className="print:hidden inline-flex min-h-[44px] items-center gap-1 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground">
                  Open in Open Req Status <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </div>
            {renderOpenReqs
              ? renderOpenReqs(group, groupIndex)
              : <SharedOpenReqStatus pack={group.pack} rows={group.openReqRows} people={group.people} pageSize={200} />}
          </section>
        );
      })}

      {/* The counting rules are a reference, not a reading: folded on screen,
          printed in full so a PDF carries them. */}
      <Disclosure variant="inline" summary="How these counts are made" className="print:hidden">
        <p className="text-xs leading-relaxed text-muted-foreground">{countingRules}</p>
      </Disclosure>
      <p className="hidden text-xs text-muted-foreground print:block">{countingRules}</p>
    </div>
  );
}

export default PipelineReviewReport;
