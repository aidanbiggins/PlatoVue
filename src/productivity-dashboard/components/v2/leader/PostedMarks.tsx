/**
 * PostedMarks — where a role is posted, as three small marks: R for the
 * company careers page, L for LinkedIn, i for Indeed. Lit when posted, grey
 * when not, dashed when the ATS sync has not assessed the role yet.
 *
 * The careers page is a fact from the ATS: a live external job post. The
 * boards are not. Greenhouse's API returns no syndication field at all (a
 * job post carries only internal/external/live/active), so a post that the
 * ATS is sending to Indeed is indistinguishable from one that is not.
 *
 * What we do know is traffic: an applicant arriving from a board proves the
 * role is on it. The absence of one proves nothing, so those marks have
 * three states, not two — lit when applicants arrived, dashed when we cannot
 * tell, and never a flat "not posted" we have no evidence for.
 */

import React from 'react';
import type { LeaderPosting } from '../../../services/leaderViewService';
import { POSTING_TRAFFIC_DAYS } from '../../../services/leaderViewService';

const MARK = 'inline-flex items-center justify-center w-5 h-5 rounded-full text-[11px] font-semibold leading-none select-none';

const COLORS = {
  careers: { on: 'hsl(var(--success))', off: 'hsl(var(--muted-foreground) / 0.35)' },
  linkedin: { on: '#0a66c2', off: 'hsl(var(--muted-foreground) / 0.35)' },
  indeed: { on: '#1f3f8f', off: 'hsl(var(--muted-foreground) / 0.35)' },
} as const;

function fmtDate(date: Date | null): string {
  return date ? date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
}

export function postingSummary(posted: LeaderPosting): string {
  const careers = posted.careers === null ? 'careers page: not synced yet' : posted.careers ? `careers page: live${posted.careersSince ? ` since ${fmtDate(posted.careersSince)}` : ''}` : 'careers page: not live';
  const board = (name: string, count: number) => (count > 0
    ? `${name}: on it — ${count} ${count === 1 ? 'applicant' : 'applicants'} in the last ${POSTING_TRAFFIC_DAYS} days`
    : `${name}: unknown — the ATS does not report board syndication, and no applicant has arrived from it in ${POSTING_TRAFFIC_DAYS} days. Check the job post in the ATS.`);
  return `${careers} · ${board('LinkedIn', posted.linkedin)} · ${board('Indeed', posted.indeed)}`;
}

/**
 * The key to the marks, written where the column is read: a phone cannot
 * hover the title, and the help drawer is a tap away. One line, muted.
 */
export const POSTED_LEGEND = 'Posted: R careers page · L LinkedIn · i Indeed · dashed = unknown, not unposted';

export function PostedLegend({ className }: { className?: string }) {
  return <p className={`text-xs text-muted-foreground ${className ?? ''}`.trim()}>{POSTED_LEGEND}</p>;
}

/** Nothing is known for any of the three: the sync has not assessed the role and no board traffic arrived. */
export function postingUnknown(posted: LeaderPosting): boolean {
  return posted.careers === null && posted.linkedin === 0 && posted.indeed === 0;
}

export function PostedMarks({ posted }: { posted: LeaderPosting }) {
  // Three dashed circles say "unknown" three times; one word says it once.
  if (postingUnknown(posted)) {
    return <span className="text-xs text-muted-foreground" title={postingSummary(posted)} aria-label={postingSummary(posted)}>Not synced</span>;
  }
  const marks: Array<{ letter: string; on: boolean; unknown?: boolean; color: keyof typeof COLORS; label: string }> = [
    { letter: 'R', on: posted.careers === true, unknown: posted.careers === null, color: 'careers', label: 'Careers page' },
    // No traffic is not proof of no posting: dashed, not grey.
    { letter: 'L', on: posted.linkedin > 0, unknown: posted.linkedin === 0, color: 'linkedin', label: 'LinkedIn' },
    { letter: 'i', on: posted.indeed > 0, unknown: posted.indeed === 0, color: 'indeed', label: 'Indeed' },
  ];
  return (
    <span className="inline-flex items-center gap-1" title={postingSummary(posted)} aria-label={postingSummary(posted)}>
      {marks.map(mark => (
        <span
          key={mark.letter}
          className={`${MARK} ${mark.on ? 'text-primary-foreground' : ''}`}
          style={!mark.on && mark.unknown
            ? { border: '1px dashed hsl(var(--muted-foreground) / 0.5)', color: 'hsl(var(--muted-foreground) / 0.6)' }
            : mark.on
              ? { background: COLORS[mark.color].on }
              : { background: COLORS[mark.color].off, color: 'hsl(var(--muted-foreground) / 0.8)' }}
          aria-hidden="true"
        >
          {mark.letter}
        </span>
      ))}
    </span>
  );
}

export default PostedMarks;
