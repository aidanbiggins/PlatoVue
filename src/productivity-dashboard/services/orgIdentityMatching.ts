import type { User } from '../types/entities';
import type { OrgStructureNode } from '../types/orgStructure';
import { orgMatchIds } from './orgStructureParser';

export interface OrgMatchReview {
  matches: Record<string, string[]>;
  reasons: Record<string, 'Exact work email' | 'Unique chart name · exact account names' | 'Unique name · employment labels ignored' | 'Manually reviewed'>;
  unresolved: number;
  automatic: number;
  unmatchedReasons: Record<string, string>;
}

export function normalized(value: string | null): string {
  return (value || '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
}

export function normalizedName(value: string | null): string {
  return normalized(value).replace(/(?:\s*(?:\(\s*(?:on\s+leave|c|contractor)\s*\)|\[\s*(?:on\s+leave|c|contractor)\s*\]))+$/, '').trim();
}

function indexed<Value>(values: Value[], keyOf: (value: Value) => string): Map<string, Value[]> {
  const index = new Map<string, Value[]>();
  for (const value of values) {
    const key = keyOf(value);
    if (!key) continue;
    const bucket = index.get(key) || [];
    bucket.push(value);
    index.set(key, bucket);
  }
  return index;
}

export function matchOrgIdentities(nodes: OrgStructureNode[], users: User[], overrides: Record<string, string | string[]> = {}): OrgMatchReview {
  const people = nodes.filter(node => node.kind === 'person');
  const usersById = indexed(users, user => user.user_id);
  const identities = [...usersById.values()].filter(group => group.every(user => normalizedName(user.name) === normalizedName(group[0].name) && normalized(user.email) === normalized(group[0].email))).map(group => group[0]);
  const identitiesById = new Map(identities.map(user => [user.user_id, user]));
  const peopleByName = indexed(people, node => normalizedName(node.name));
  const peopleByEmail = indexed(people, node => normalized(node.email));
  const usersByName = indexed(identities, user => normalizedName(user.name));
  const usersByEmail = indexed(identities, user => normalized(user.email));
  const matches = new Map<string, string[]>();
  const reasons = new Map<string, OrgMatchReview['reasons'][string]>();
  const occupied = new Set<string>();
  for (const node of people) {
    const userIds = Object.prototype.hasOwnProperty.call(overrides, node.id) ? orgMatchIds(overrides[node.id]).filter(userId => identitiesById.has(userId)) : [];
    if (!userIds.length) continue;
    matches.set(node.id, [...new Set(userIds)]);
    reasons.set(node.id, 'Manually reviewed');
    userIds.forEach(userId => occupied.add(userId));
  }
  for (const method of ['email', 'name'] as const) {
    const proposals = new Map<string, OrgStructureNode[]>();
    for (const node of people) {
      if (matches.has(node.id) || Object.prototype.hasOwnProperty.call(overrides, node.id)) continue;
      const key = method === 'email' ? normalized(node.email) : normalizedName(node.name);
      const chartMatches = (method === 'email' ? peopleByEmail : peopleByName).get(key) || [];
      const atsMatches = (method === 'email' ? usersByEmail : usersByName).get(key) || [];
      if (!key || chartMatches.length !== 1 || !atsMatches.length) continue;
      for (const user of atsMatches) {
        if (occupied.has(user.user_id)) continue;
        if (method === 'name' && normalized(node.email) && normalized(user.email) && normalized(node.email) !== normalized(user.email)) continue;
        if (method === 'name' && normalized(node.email) && (usersByEmail.get(normalized(node.email)) || []).length > 0) continue;
        const bucket = proposals.get(user.user_id) || [];
        bucket.push(node);
        proposals.set(user.user_id, bucket);
      }
    }
    for (const [userId, proposalsForUser] of proposals) {
      if (proposalsForUser.length !== 1) continue;
      const node = proposalsForUser[0];
      const accounts = matches.get(node.id) || [];
      accounts.push(userId);
      matches.set(node.id, accounts);
      const accountName = identitiesById.get(userId)?.name || '';
      const suffixIgnored = normalized(node.name) !== normalizedName(node.name) || normalized(accountName) !== normalizedName(accountName) || reasons.get(node.id) === 'Unique name · employment labels ignored';
      reasons.set(node.id, method === 'email' ? 'Exact work email' : suffixIgnored ? 'Unique name · employment labels ignored' : 'Unique chart name · exact account names');
      occupied.add(userId);
    }
  }
  return {
    matches: Object.fromEntries(matches), reasons: Object.fromEntries(reasons),
    unresolved: people.length - matches.size,
    automatic: [...reasons.values()].filter(reason => reason !== 'Manually reviewed').length,
    unmatchedReasons: Object.fromEntries(people.filter(node => !matches.has(node.id)).map(node => {
      const accounts = usersByName.get(normalizedName(node.name)) || [];
      const reason = Object.prototype.hasOwnProperty.call(overrides, node.id) ? 'Left unmatched by your review.'
        : (peopleByName.get(normalizedName(node.name)) || []).length > 1 ? 'This name appears more than once in the chart after ignoring trailing leave or contractor labels. An email or manual review is needed.'
        : accounts.length ? 'Matching account details conflict or the accounts already belong to another chart person.'
        : 'No exact Greenhouse account found. This person stays in the reporting tree; not every employee needs a Greenhouse account.';
      return [node.id, reason];
    })),
  };
}
