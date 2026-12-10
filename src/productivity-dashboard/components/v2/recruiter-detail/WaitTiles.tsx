/**
 * "Where time is going" for one recruiter: five waits, grouped by who owns
 * each. A tile's number is the median over the waits that started and ended
 * in the date range, and opens them. Beside it, the prior window's median (a
 * trend once both sides have MIN_SAMPLE waits); under it, the team's median
 * over the team funnel's reqs, which opens the team's waits.
 */
import React from 'react';
import { KPICardV2, type KPICardLine } from '../KPICardV2';
import { TinyLabel } from '../HeadingsV2';
import { NA, latencyParts } from '../format';
import { MIN_SAMPLE } from '../../../services/expectedHiresService';
import { timeAttributionMedian } from '../../../services/timeAttributionWaits';
import { RECRUITER_WAIT_HELP } from '../../../help/pageHelp';
import type { RecruiterPriorPeriodMetrics, TimeAttribution, TimeAttributionWait } from '../../../types';

export const WAIT_GROUPS: { owner: string; waits: { wait: TimeAttributionWait; label: string; none: string }[] }[] = [
  { owner: 'Recruiter', waits: [
    { wait: 'leadToFirstAction', label: 'Lead to first action', none: 'No candidate added in this date range had an action logged in it.' },
    { wait: 'screenToSubmittal', label: 'Screen to submittal', none: 'No candidate moved from screen to HM screen in this date range.' },
  ] },
  { owner: 'Hiring manager', waits: [
    { wait: 'feedbackLatency', label: 'Feedback wait', none: 'No interview in this date range had its scorecard in it.' },
    { wait: 'decisionLatency', label: 'Decision wait', none: 'No interview in this date range was followed by an offer or a rejection in it.' },
  ] },
  { owner: 'TA ops', waits: [
    { wait: 'offerToHire', label: 'Offer to hire', none: 'No offer in this date range was followed by a hire in it.' },
  ] },
];

/** A wait as the tile prints it: "44 hrs", "1 hr", "2.2 days". */
export function waitText(hours: number): string {
  const { value, unit } = latencyParts(hours);
  return `${value} ${unit === 'hrs' && value === '1' ? 'hr' : unit}`;
}

const waitCount = (t: TimeAttribution, wait: TimeAttributionWait): number | null => t.waits ? t.waits[wait].hours.length : null;

// From md up each owner is a column and each of its waits a row, so tiles
// side by side share a grid row and stretch to one height.
const COLUMN = ['md:col-start-1', 'md:col-start-2', 'md:col-start-3'];
const ROW = ['md:row-start-1', 'md:row-start-2', 'md:row-start-3'];

export function WaitTiles({ own, prior, team, teamName, onOpen }: {
  own: TimeAttribution;
  /** The recruiter's prior window, or null when there is none to compare with. */
  prior: RecruiterPriorPeriodMetrics | null;
  /** The team's waits, or null when the team is this recruiter (one recruiter filtered). */
  team: TimeAttribution | null;
  teamName: string;
  onOpen: (wait: TimeAttributionWait, series: 'own' | 'team', label: string) => void;
}) {
  return (
    // One grid, not a stack per owner: a KPI tile fills its cell's height
    // (h-full), so in a stack it took the whole column and tiles overlapped.
    // On a phone the DOM order stacks each owner's label above its tiles.
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      {WAIT_GROUPS.map((group, column) => (
        <React.Fragment key={group.owner}>
          <TinyLabel className={`text-foreground ${COLUMN[column]} ${ROW[0]} max-md:mt-2 max-md:first:mt-0`}>{group.owner}</TinyLabel>
          {group.waits.map(({ wait, label, none }, row) => {
            const hours = timeAttributionMedian(own, wait);
            const count = waitCount(own, wait);
            const value = hours === null ? NA : waitText(hours);
            const missing = wait === 'offerToHire' && !own.opsControlledTime.available ? 'No hire in this data has an offer date.' : none;
            // A trend needs enough waits on both sides to be more than one candidate's luck.
            const before = prior?.waits?.[wait];
            const trendable = hours !== null && count !== null && count >= MIN_SAMPLE && !!before && before.median !== null && before.count >= MIN_SAMPLE;
            const priorText = trendable ? waitText(before!.median!) : undefined;
            const teamHours = team ? timeAttributionMedian(team, wait) : null;
            const teamCount = team ? waitCount(team, wait) : null;
            const lines: KPICardLine[] | undefined = team ? [{
              key: 'team',
              label: `${teamName}:`,
              parts: [teamHours !== null && teamCount !== null
                ? { text: waitText(teamHours), onClick: () => onOpen(wait, 'team', label), ariaLabel: `${teamName} ${label.toLowerCase()}: ${waitText(teamHours)}, the median of ${teamCount.toLocaleString()} waits. Show them.` }
                : { text: NA, noEvidence: teamHours === null ? `No wait on the team's reqs in this date range.` : 'The waits behind this number are still loading.' }],
            }] : undefined;
            return (
              <div key={wait} className={`min-w-0 ${COLUMN[column]} ${ROW[row + 1]}`}>
              <KPICardV2
                label={label}
                helpText={RECRUITER_WAIT_HELP[wait]}
                value={value}
                subtitle={hours === null ? missing : count !== null ? `${count.toLocaleString()} ${count === 1 ? 'wait' : 'waits'}` : undefined} // caption-ok: the waits measured, or the reason for –
                lowerIsBetter
                priorValue={priorText}
                priorLabel={trendable ? prior!.label : undefined}
                // Compared at the precision printed, so "44 hrs vs 44 hrs" carries no arrow.
                trend={trendable ? (priorText === value ? 'flat' : hours! > before!.median! ? 'up' : 'down') : undefined}
                onClick={hours !== null && count !== null ? () => onOpen(wait, 'own', label) : undefined}
                noEvidence={hours === null ? missing : count === null ? 'The waits behind this number are still loading.' : undefined}
                lines={lines}
              />
              </div>
            );
          })}
        </React.Fragment>
      ))}
    </div>
  );
}
