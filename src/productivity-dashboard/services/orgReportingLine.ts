import type { OrgStructurePayload } from '../types/orgStructure';
import type { User } from '../types';
import { buildHiringManagerTree } from './hiringManagerTree';
import { matchOrgIdentities, normalized, normalizedName } from './orgIdentityMatching';
import { orgMatchIds } from './orgStructureParser';
import { ORG_STRUCTURE_MAX_DEPTH } from './orgStructureParser';

export interface ReportingPerson {
  name: string;
  title: string | null;
  /** A chart position with nobody in it: its name is the chart's placeholder, not a person. */
  vacancy: boolean;
}

export interface ReportingLine {
  person: ReportingPerson;
  /** Who they report to, nearest first, up to the top of the chart. */
  managers: ReportingPerson[];
}

export interface ReportingLines {
  /** The export date of the published chart (YYYY-MM-DD). */
  asOf: string;
  /** The account's line; null when it is not matched to anyone in the chart. */
  lineFor: (accountId: string) => ReportingLine | null;
}

/**
 * The reporting line of an account in the published org structure: their own
 * chart position, then every manager above it. An account matched to several
 * positions takes the one the Hiring manager filter puts it under (the first
 * in its tree), so the hover and the filter never disagree. The walk stops at
 * a manager missing from the chart and never loops. Null when no chart is
 * published.
 *
 * The published matches cover the accounts an admin reviewed (hiring
 * managers, services/orgReviewAccounts). Given every account (`users`) and the
 * reviewed ones' ids, the rest (interviewers, recruiters, coordinators) are
 * matched too, by the review's own rules (work email, else a unique chart
 * name), with the published matches standing as reviewed: a reviewed account
 * the admin left out never comes back. A reviewed chart entry takes one more
 * account only as the review groups them: a second account with the exact
 * name of one already matched there (a recruiter's other Greenhouse login),
 * when the chart holds that name once and no work email says otherwise.
 */
export function reportingLines(payload: OrgStructurePayload | null | undefined, users: User[] = [], reviewed: ReadonlySet<string> = new Set()): ReportingLines | null {
  if (!payload) return null;
  const nodes = new Map(payload.nodes.map(node => [node.id, node]));
  const matches: Record<string, string[]> = Object.fromEntries(Object.entries(payload.matches).map(([nodeId, ids]) => [nodeId, orgMatchIds(ids)]));
  if (users.length) {
    for (const [nodeId, ids] of Object.entries(matchOrgIdentities(payload.nodes, users, payload.matches).matches)) {
      if (Object.prototype.hasOwnProperty.call(payload.matches, nodeId)) continue;
      const others = ids.filter(id => !reviewed.has(id));
      if (others.length) matches[nodeId] = others;
    }
    // A second account of someone already matched: same exact name as the account(s) on one reviewed entry.
    const placed = new Set(Object.values(matches).flat());
    const usersById = new Map(users.map(user => [user.user_id, user]));
    const chartNames = new Map<string, number>();
    for (const node of payload.nodes) if (node.kind === 'person') { const name = normalizedName(node.name); chartNames.set(name, (chartNames.get(name) ?? 0) + 1); }
    const entriesByName = new Map<string, Set<string>>();
    for (const [nodeId, ids] of Object.entries(payload.matches)) {
      for (const id of orgMatchIds(ids)) {
        const name = normalizedName(usersById.get(id)?.name ?? null);
        if (name) entriesByName.set(name, (entriesByName.get(name) ?? new Set()).add(nodeId));
      }
    }
    for (const user of users) {
      if (placed.has(user.user_id) || reviewed.has(user.user_id)) continue;
      const entries = entriesByName.get(normalizedName(user.name));
      if (!entries || entries.size !== 1) continue;
      const [nodeId] = entries;
      // As the review's name rule: only an entry whose name the chart holds once.
      if ((chartNames.get(normalizedName(nodes.get(nodeId)?.name ?? null)) ?? 0) !== 1) continue;
      const chartEmail = normalized(nodes.get(nodeId)?.email ?? null);
      if (chartEmail && normalized(user.email) && chartEmail !== normalized(user.email)) continue;
      matches[nodeId] = [...(matches[nodeId] ?? []), user.user_id];
      placed.add(user.user_id);
    }
  }
  const nodeOf = new Map<string, string>();
  for (const row of buildHiringManagerTree({ ...payload, matches }, []).rows) for (const account of row.ownIds) nodeOf.set(account, row.id);
  const asPerson = (node: { name: string; title: string | null; kind: string }): ReportingPerson => ({ name: node.name, title: node.title, vacancy: node.kind === 'vacancy' });
  const cache = new Map<string, ReportingLine | null>();
  const lineFor = (accountId: string) => {
    if (cache.has(accountId)) return cache.get(accountId)!;
    const own = nodes.get(nodeOf.get(accountId) ?? '');
    let line: ReportingLine | null = null;
    if (own) {
      const managers: ReportingPerson[] = [];
      const seen = new Set([own.id]);
      let parent = own.parentId ? nodes.get(own.parentId) : undefined;
      while (parent && !seen.has(parent.id) && managers.length < ORG_STRUCTURE_MAX_DEPTH) {
        seen.add(parent.id);
        managers.push(asPerson(parent));
        parent = parent.parentId ? nodes.get(parent.parentId) : undefined;
      }
      line = { person: asPerson(own), managers };
    }
    cache.set(accountId, line);
    return line;
  };
  return { asOf: payload.asOf, lineFor };
}
