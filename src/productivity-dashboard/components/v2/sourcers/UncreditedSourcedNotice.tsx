/**
 * 'Sourced, no sourcer credit' on the Sourcers Org view: applications whose
 * channel is a sourcing one but that name no one. They are their own group,
 * beside credited-sourced and inbound, and nobody is credited for them; the
 * page's help and the drawer's note say so, the screen gives the count.
 *
 * When Juicebox has outreach in the same weeks, one more sentence says how
 * many people its agents put into outreach with no one approving, over the
 * synced weeks that number covers: leads like these reach Greenhouse
 * without a sourcer credit. Under it, the filters that do not narrow
 * outreach and the weeks that are not synced. The two are not linked
 * candidate by candidate, so no number is drawn between them.
 *
 * When there is no sourced add at all in the range, the page leads
 * with NoSourcedCreditState instead: the same facts as the page's one empty
 * state, not a notice under a wall of zero tiles.
 */
import React from 'react';
import { UserSearch } from 'lucide-react';
import { Button, Notice } from '../../common/controls';
import { EmptyStateV2 } from '../EmptyStateV2';
import { evidenceRowsForIds, evidenceSection, type EvidenceLookup } from '../../../services/evidenceRows';
import { outreachCopy, weeksSpanLabel } from '../../../services/outreachService';
import type { SourcedCandidateRow, UncreditedSourced } from '../../../services/sourcerReportService';
import type { Candidate } from '../../../types/entities';
import type { EvidenceRequest } from '../../../types/evidence';
import type { OutreachSummary } from '../../../types/outreach';

export const UNCREDITED_LABEL = 'Sourced, no sourcer credit';
/** The section the screened rows sit in: the drawer's Stage column is where each is now, not the screen. */
export const REACHED_SCREEN_LABEL = 'Reached a recruiter screen at some point';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * A link inside a sentence. The button's 44px floor would open a gap in the
 * line, so the box stays the text's height and the padding (cancelled by an
 * equal negative margin) keeps the target tall enough for a finger.
 */
const INLINE_LINK = 'min-h-0 py-3 -my-3 align-baseline underline';

/**
 * The candidate rows behind a 'Sourced, no sourcer credit' count, one per
 * application, dated by the day it was added. A row whose candidate is not
 * in the store is skipped, never invented.
 */
export function uncreditedSourcedEvidence(
  rows: SourcedCandidateRow[],
  candidateById: Map<string, Candidate>,
  lookup: EvidenceLookup,
  text: { title: string; description: string; subtitle?: string; sectionLabel?: string },
): EvidenceRequest {
  const evidence = evidenceRowsForIds(rows.map(r => r.candidateId), candidateById, lookup, c => c.applied_at ?? null);
  return {
    title: text.title,
    subtitle: text.subtitle ?? 'Sourcers',
    description: text.description,
    sections: [evidenceSection('uncredited', text.sectionLabel ?? UNCREDITED_LABEL, evidence, 'Added on', 'source')],
    note: 'Their channel is a sourcing one, but Greenhouse names no one on the application. They count as neither sourced nor inbound, and nobody is credited for them.',
  };
}

export interface UncreditedSourcedNoticeProps {
  uncredited: UncreditedSourced;
  /**
   * 'full' (default): the whole card. A phone splits it: 'line' is the one
   * line near the tiles (the count, what it means, View); 'detail' is the
   * rest, under the comparison it explains (the screened count, the agents'
   * outreach and what it does not follow).
   */
  layout?: 'full' | 'line' | 'detail';
  /** The team's Juicebox outreach over the same range. */
  outreach: OutreachSummary;
  onOpenRows: () => void;
  /** Open the rows behind the screened count: uncredited.rows that reachedScreen. */
  onOpenScreened: () => void;
  onOpenAgentOutreach: () => void;
}

/** What Juicebox's agents put into outreach with no one approving, over the synced weeks; null when none. */
function agentOutreachOf(outreach: OutreachSummary): { sentence: string; lines: string[] } | null {
  const agentAuto = outreach.totals?.byEnrolledBy.agent_auto ?? 0;
  if (agentAuto === 0) return null;
  // The weeks the agents' number adds up from: synced ones only, never the whole range.
  const span = weeksSpanLabel(outreach.weeks.filter(w => w.counts).map(w => w.weekStart));
  return {
    sentence: `Juicebox agents put ${agentAuto.toLocaleString()} people into outreach with no one approving in the ${span}; leads like these reach Greenhouse without a sourcer credit.`,
    lines: [...outreachCopy.scope(outreach), ...outreachCopy.coverage(outreach)],
  };
}

/** "38 reached a recruiter screen", opening those rows when there are any. */
function ScreenedLink({ screened, onOpen, ofThem }: { screened: number; onOpen: () => void; ofThem?: boolean }) {
  const text = `${screened.toLocaleString()}${ofThem ? ' of them' : ''} reached a recruiter screen`;
  return screened > 0 ? <Button variant="link" onClick={onOpen} className={INLINE_LINK}>{text}</Button> : <>{text}</>;
}

export function UncreditedSourcedNotice({ uncredited, outreach, onOpenRows, onOpenScreened, onOpenAgentOutreach, layout = 'full' }: UncreditedSourcedNoticeProps) {
  const { count, screened } = uncredited;
  if (count === 0) return null;
  const agents = agentOutreachOf(outreach);
  if (layout === 'line') {
    return (
      <Notice
        tone="warning"
        role="none"
        compact
        title={`${count.toLocaleString()} ${plural(count, 'application', 'applications')} on a sourcing channel ${plural(count, 'has', 'have')} no sourcer credit`}
        action={<Button variant="secondary" onClick={onOpenRows}>View</Button>}
      />
    );
  }
  if (layout === 'detail') {
    return (
      <div className="space-y-2 px-1 text-xs text-muted-foreground">
        <p>{UNCREDITED_LABEL}: <ScreenedLink screened={screened} onOpen={onOpenScreened} ofThem />.</p>
        {agents && (
          <>
            <p>{agents.sentence}</p>
            {agents.lines.map(line => <p key={line}>{line}</p>)}
            <Button variant="ghost" onClick={onOpenAgentOutreach} fullWidthOnMobile>See the agents&apos; outreach</Button>
          </>
        )}
      </div>
    );
  }
  return (
    <Notice
      tone="warning"
      role="none"
      title={`${count.toLocaleString()} ${plural(count, 'application', 'applications')} on a sourcing channel ${plural(count, 'has', 'have')} no sourcer credit`}
      action={(
        <>
          <Button variant="secondary" onClick={onOpenRows} fullWidthOnMobile>View applications</Button>
          {agents && <Button variant="ghost" onClick={onOpenAgentOutreach} fullWidthOnMobile>See the agents&apos; outreach</Button>}
        </>
      )}
    >
      <p>
        <ScreenedLink screened={screened} onOpen={onOpenScreened} />.
      </p>
      {agents && (
        <>
          <p className="mt-1">{agents.sentence}</p>
          {agents.lines.length > 0 && (
            <div className="mt-1 space-y-0.5 text-xs text-muted-foreground">
              {agents.lines.map(line => <p key={line}>{line}</p>)}
            </div>
          )}
        </>
      )}
    </Notice>
  );
}

export interface NoSourcedCreditStateProps extends Omit<UncreditedSourcedNoticeProps, 'uncredited'> {
  /** Absent from reports built before the group existed. */
  uncredited?: UncreditedSourced;
  /** "Jul 1 – Sep 29, 2026". */
  range: string;
}

/**
 * The Org view when no sourced application was added in the range:
 * one empty state instead of six tiles, a funnel of zeros and an empty table.
 * When sourced applications came in with no sourcer named, it says so and
 * opens them: that is the finding.
 */
export function NoSourcedCreditState({ uncredited, range, outreach, onOpenRows, onOpenScreened, onOpenAgentOutreach }: NoSourcedCreditStateProps) {
  const count = uncredited?.count ?? 0;
  const screened = uncredited?.screened ?? 0;
  const agents = count > 0 ? agentOutreachOf(outreach) : null;
  return (
    <div className="glass-panel px-6">
      {/* "Credited" is the page's own rule (SOURCED_RULE): sourced = credited
          to someone on a sourcing channel. Without the word, the title read
          as "none" over a body and a table column that count 102 of them. */}
      <EmptyStateV2
        icon={UserSearch}
        tone={count > 0 ? 'warning' : 'neutral'}
        title={`No credited sourced applications in ${range}`}
        description={count > 0 ? (
          <>
            {`${count.toLocaleString()} ${plural(count, 'application', 'applications')} on a sourcing channel ${plural(count, 'names', 'name')} no sourcer; credit them in Greenhouse to see them here. `}
            <ScreenedLink screened={screened} onOpen={onOpenScreened} ofThem />.
            {agents && <span className="mt-2 block">{agents.sentence}</span>}
            {agents && agents.lines.length > 0 && <span className="mt-1 block text-xs">{agents.lines.join(' ')}</span>}
          </>
        ) : 'No application credited to someone on a sourcing channel was added in this window.'}
        actions={count > 0 ? (
          <>
            {/* An empty state's first action is primary, its second secondary (controls README). */}
            <Button variant="primary" onClick={onOpenRows} fullWidthOnMobile>View applications</Button>
            {agents && <Button variant="secondary" onClick={onOpenAgentOutreach} fullWidthOnMobile>See the agents&apos; outreach</Button>}
          </>
        ) : undefined}
      />
    </div>
  );
}

export default UncreditedSourcedNotice;
