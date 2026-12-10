/**
 * Sourcers ↔ Juicebox: the people Sourcers can show outreach for, beside
 * what Greenhouse credits them.
 *
 * The two sides are joined by person only (a Juicebox user matched to
 * PlatoVue users by email; a Greenhouse credit names a PlatoVue user), never
 * by candidate: Juicebox's counts carry no candidates. So a person's row can
 * sit beside their credited adds, but no rate between the two is ever made.
 */
import { useMemo } from 'react';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useOutreachSource } from '../../../hooks/useOutreach';
import { buildOutreachSummary, matchOutreachPeople } from '../../../services/outreachService';
import type { SourcerReport, SourcerRow } from '../../../services/sourcerReportService';
import type { User } from '../../../types/entities';
import type { MetricFilters } from '../../../types/metrics';
import type { OutreachPerson, OutreachSnapshot, OutreachSummary, OutreachWindow } from '../../../types/outreach';

const HOUR_MS = 3_600_000;
const NO_USERS: User[] = [];

/**
 * Applications credited to this person in Greenhouse in the report's range:
 * every sourcer row under one of their PlatoVue ids. 0 is a real zero (the
 * person is known, nothing is credited to them); null when there is no
 * PlatoVue person to look up.
 */
export function creditedAddsFor(person: OutreachPerson, report: SourcerReport): number | null {
  if (person.kind !== 'matched') return null;
  const ids = new Set(person.userIds);
  return report.sourcers.reduce((n, s) => n + (ids.has(s.sourcerId) ? s.added : 0), 0);
}

/** The id the Sourcer picker knows this person by: their Greenhouse sourcer row's, else their own. */
export function sourcerIdFor(person: OutreachPerson, report: SourcerReport | null): string | null {
  const row = report?.sourcers.find(s => person.userIds.includes(s.sourcerId));
  return row?.sourcerId ?? person.primaryUserId;
}

export interface SourcerPick {
  /** A PlatoVue user id: the Sourcer view finds this person's outreach by it. */
  id: string;
  /** Unmasked; mask before rendering. */
  name: string;
  /** Their Greenhouse credits in the range; null when nothing is credited to them. */
  sourcer: SourcerRow | null;
}

/**
 * Everyone the Sourcer view can offer: each credited sourcer, and each
 * PlatoVue person with Juicebox outreach in the range who has no credited
 * adds (an agent project's owner, say). The list follows the filters; the
 * outreach shown for the one picked does not (usePersonOutreach).
 */
export function sourcerPicks(report: SourcerReport | null, people: OutreachPerson[]): SourcerPick[] {
  const picks: SourcerPick[] = (report?.sourcers ?? []).map(s => ({ id: s.sourcerId, name: s.name, sourcer: s }));
  const credited = new Set(picks.map(p => p.id));
  for (const person of people) {
    if (person.kind !== 'matched' || !person.primaryUserId || person.userIds.some(id => credited.has(id))) continue;
    picks.push({ id: person.primaryUserId, name: person.name ?? person.fallbackLabel, sourcer: null });
  }
  return picks;
}

interface PersonSummaryInput {
  snapshot: OutreachSnapshot;
  window: OutreachWindow;
  filters: MetricFilters;
  users: User[];
  now: Date;
}

/**
 * One person's outreach over the window: the team summary's rules, narrowed
 * to the person's own rows. In the Sourcer view the pick is the scope, as
 * Recruiter Detail sets the filters to its one person: the person is found
 * among every PlatoVue person Juicebox has rows for, not the team summary's
 * people, so a person the Recruiters filter hides still shows their own
 * outreach. The scope says what the team's does and nothing about who that
 * filter leaves out. Null only when no Juicebox user's email is theirs.
 */
export function personOutreachSummary(input: PersonSummaryInput, userId: string, team: OutreachSummary): OutreachSummary | null {
  const { people } = matchOutreachPeople(input.snapshot.rows ?? [], input.users);
  const person = [...people.values()].find(p => p.kind === 'matched' && p.userIds.includes(userId));
  if (!person) return null;
  const summary = buildOutreachSummary({ ...input, filters: { ...input.filters, recruiterIds: person.userIds } });
  return { ...summary, scope: { ...team.scope, leftOut: null } };
}

/** The picked person's outreach summary, whatever the Recruiters filter says; null when there is no pick or no Juicebox user's email is theirs. */
export function usePersonOutreach(userId: string | null, team: OutreachSummary): OutreachSummary | null {
  const snapshot = useOutreachSource();
  const { state, rawDataStore } = useDashboard();
  const users = rawDataStore?.users ?? NO_USERS;
  const filters = state.filters;
  // Rebuilt on the hour at most, like the team summary.
  const hour = Math.floor(Date.now() / HOUR_MS);
  return useMemo(
    () => (userId ? personOutreachSummary({ snapshot, window: team.window, filters, users, now: new Date() }, userId, team) : null),
    // The team summary changes with the window, the filters and the store; the hour keeps weeks turning over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, team, snapshot, filters, users, hour],
  );
}
