/**
 * RecruiterOutreachSection — one recruiter's own Juicebox outreach on
 * Recruiter Detail, for the 1:1: how many people they put into outreach,
 * the replies so far, and how many agents put in for them with no one
 * approving, beside their screens and hires.
 *
 * Only when exactly one recruiter is in view (the selected recruiter, or a
 * single Recruiters filter); the All-recruiters board gets nothing, since
 * outreach has no role to narrow it by. The weeks are the master date
 * range's UTC weeks. A person is matched to Juicebox by email only, every
 * PlatoVue record with that email together (a recruiter record and a
 * hiring-manager record of one person). An agent's lead with no one
 * approving counts for the owner of the agent's project, Juicebox's own
 * rule, and is always said beside the total.
 *
 * Nothing when Juicebox is not connected (or cannot be read here). A
 * person no Juicebox user matches reads as such, never as 0. When the
 * status check or the row refresh fails with rows already read, the
 * sentence and tiles stay, from those rows, under the warning that says as
 * of when.
 */
import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../../contexts/AuthContext';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useOutreachSource } from '../../../hooks/useOutreach';
import { buildOutreachSummary, matchOutreachPeople, outreachCopy, weekLabel } from '../../../services/outreachService';
import { outreachEvidence } from '../../../services/evidenceRows';
import type { User } from '../../../types/entities';
import type { OutreachSummary } from '../../../types/outreach';
import { Button } from '../../common/controls';
import { formatPct } from '../format';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { useEvidence } from '../evidence';
import { OutreachStatusNotice } from './OutreachStatusNotice';
import { OutreachTiles } from './OutreachTiles';
import { SOURCERS_OUTREACH_PATH, outreachCachedFields, outreachFiltersNote, outreachShowsCachedNumbers } from './OutreachStripV2';
import { RECRUITER_PANEL_HELP } from '../../../help/pageHelp/commandCenter';

const HOUR_MS = 3_600_000;
const NO_USERS: User[] = [];

export interface RecruiterOutreach {
  /** The person's own outreach over the master date range's weeks. */
  summary: OutreachSummary;
  /** A Juicebox user's email matches one of this person's PlatoVue records. */
  matched: boolean;
}

/**
 * One recruiter's outreach, or null when there is none to show: no single
 * recruiter in view, a demo dataset, or Juicebox not connected (or not
 * readable here).
 */
export function useRecruiterOutreach(recruiterId: string | null): RecruiterOutreach | null {
  const snapshot = useOutreachSource();
  const { state, rawDataStore } = useDashboard();
  const filters = state.filters;
  // Demo data shows no Juicebox outreach: none of it would be real.
  const demo = state.dataStore?.importSource === 'demo';
  const users = rawDataStore?.users ?? NO_USERS;
  // Weeks turn over on the hour at most (the useOutreach rule).
  const hour = Math.floor(Date.now() / HOUR_MS);
  return useMemo(() => {
    if (!recruiterId || demo || !snapshot.available || !filters?.dateRange) return null;
    const summary = buildOutreachSummary({
      snapshot,
      window: { kind: 'range', dateRange: filters.dateRange },
      // This person alone, whatever else the Recruiters filter holds; the
      // other filters stay, so the ones outreach cannot follow are named.
      filters: { ...filters, recruiterIds: [recruiterId] },
      users,
      now: new Date(),
    });
    if (summary.status.kind === 'unavailable' || summary.status.kind === 'not_connected') return null;
    const match = matchOutreachPeople(snapshot.rows ?? [], users);
    const matched = [...match.people.values()].some(person => person.kind === 'matched' && person.userIds.includes(recruiterId));
    // One person in view: the outreach of people PlatoVue cannot match is not theirs to leave out.
    return { summary: { ...summary, scope: { ...summary.scope, leftOut: null } }, matched };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot, recruiterId, demo, filters, users, hour]);
}

/** The person's numbers for the page's So-what pack: counts only. Null unless the section shows them. */
export function recruiterOutreachPack(outreach: RecruiterOutreach | null): Record<string, unknown> | null {
  const totals = outreach?.summary.totals;
  if (!outreach || !outreach.matched || (outreach.summary.status.kind !== 'ready' && !outreachShowsCachedNumbers(outreach.summary)) || !totals) return null;
  return {
    source: 'Juicebox',
    window: outreachCopy.period(outreach.summary),
    put_into_outreach: totals.contacted,
    replied_so_far: totals.replied,
    positive_so_far: totals.interested,
    scheduling_so_far: totals.scheduling,
    still_in_sequences: totals.stillRunning,
    by_agents_no_one_approving: totals.byEnrolledBy.agent_auto,
    filters_not_applied: outreach.summary.scope.notNarrowedBy,
    ...outreachCachedFields(outreach.summary),
    note: `Counts of people this recruiter put into outreach in Juicebox, matched by email; an agent's lead with no one approving counts for the owner of the agent's project. Not linked to their Greenhouse candidates.${outreachFiltersNote(outreach.summary)}`,
  };
}

export interface RecruiterOutreachSectionProps {
  outreach: RecruiterOutreach;
  recruiterName: string;
}

export function RecruiterOutreachSection({ outreach, recruiterName }: RecruiterOutreachSectionProps) {
  const navigate = useNavigate();
  const { userRole } = useAuth();
  const { mask } = useMask();
  const { openEvidence } = useEvidence();
  const isAdmin = userRole === 'admin' || userRole === 'super_admin';
  const { summary, matched } = outreach;
  const kind = summary.status.kind;
  // A failed status check or row refresh keeps the rows already read: the
  // numbers stay, under the notice's warning that says as of when.
  const ready = kind === 'ready' || outreachShowsCachedNumbers(summary);
  const totals = summary.totals;
  const name = mask(recruiterName, 'name');

  let body: React.ReactNode = null;
  if (ready && !matched) {
    const since = summary.coverage.firstWeek ? ` since the week of ${weekLabel(summary.coverage.firstWeek)}` : '';
    body = <p className="text-sm text-muted-foreground">{`No Juicebox outreach recorded under ${name}'s email${since}.`}</p>;
  } else if (ready) {
    const period = outreachCopy.period(summary);
    const replied = totals ? formatPct(totals.contacted > 0 ? (totals.replied / totals.contacted) * 100 : null) : null;
    body = (
      <div className="space-y-3">
        {totals && (
          <button
            type="button"
            onClick={() => openEvidence(outreachEvidence(summary, { measure: 'contacted', title: `Put into outreach · ${name}` }))}
            className="-mx-1 w-full min-h-[44px] rounded-md px-1 py-1.5 text-left text-sm text-foreground outline-none transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {`${totals.contacted.toLocaleString()} put into outreach${period ? ` in the ${period}` : ''}; `}
            {`${totals.replied.toLocaleString()} replied so far${totals.contacted > 0 ? ` (${replied})` : ''}, ${totals.interested.toLocaleString()} positive. `}
            {`${totals.byEnrolledBy.agent_auto.toLocaleString()} ${totals.byEnrolledBy.agent_auto === 1 ? 'was' : 'were'} put in by agents with no one approving.`}
          </button>
        )}
        <OutreachTiles summary={summary} />
        <Button variant="ghost" onClick={() => navigate(SOURCERS_OUTREACH_PATH)} className="text-muted-foreground">
          Outreach by week on Sourcers →
        </Button>
      </div>
    );
  }

  return (
    <div className="glass-panel p-4 space-y-3" data-testid="recruiter-outreach">
      <SectionHeaderV2 title="Outreach" help={RECRUITER_PANEL_HELP.outreach} />
      <OutreachStatusNotice summary={summary} isAdmin={isAdmin} showScope={matched} />
      {body}
    </div>
  );
}

export default RecruiterOutreachSection;
