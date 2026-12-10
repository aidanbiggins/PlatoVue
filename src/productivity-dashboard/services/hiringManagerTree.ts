import type { User } from '../types';
import type { OrgStructurePayload } from '../types/orgStructure';
import { orgMatchIds } from './orgStructureParser';

export const NO_HIRING_MANAGERS = '__no_hiring_managers_selected__';

export interface ManagerTreeRow {
  id: string;
  name: string;
  parentId: string | null;
  parentName: string;
  depth: number;
  start: number;
  end: number;
  ownIds: string[];
  hasChildren: boolean;
}

export function buildHiringManagerTree(payload: OrgStructurePayload | undefined, users: Pick<User, 'user_id' | 'name'>[]) {
  const accounts: string[] = [];
  const assigned = new Set<string>();
  const rows: ManagerTreeRow[] = [];
  const nodes = new Map(payload?.nodes.map(node => [node.id, node]) || []);
  const children = new Map<string | null, string[]>();
  for (const node of nodes.values()) {
    const parentId = node.parentId && nodes.has(node.parentId) ? node.parentId : null;
    const siblings = children.get(parentId) || [];
    siblings.push(node.id);
    children.set(parentId, siblings);
  }
  for (const siblings of children.values()) siblings.sort((left, right) => nodes.get(left)!.name.localeCompare(nodes.get(right)!.name));
  const visited = new Set<string>();
  const visit = (id: string, depth: number) => {
    if (visited.has(id) || depth > 100) return;
    visited.add(id);
    const node = nodes.get(id)!;
    const ownIds = orgMatchIds(payload?.matches[id]).filter(account => !assigned.has(account));
    ownIds.forEach(account => assigned.add(account));
    const row: ManagerTreeRow = { id, name: node.name, parentId: node.parentId, parentName: nodes.get(node.parentId || '')?.name || '', depth, start: accounts.length, end: accounts.length, ownIds, hasChildren: false };
    rows.push(row);
    accounts.push(...ownIds);
    for (const child of children.get(id) || []) visit(child, depth + 1);
    row.end = accounts.length;
    row.hasChildren = row.end > row.start + ownIds.length;
  };
  for (const id of children.get(null) || []) visit(id, 0);
  for (const user of [...users].sort((left, right) => left.name.localeCompare(right.name))) {
    if (assigned.has(user.user_id)) continue;
    assigned.add(user.user_id);
    rows.push({ id: `account:${user.user_id}`, name: user.name || user.user_id, parentId: null, parentName: '', depth: 0, start: accounts.length, end: accounts.length + 1, ownIds: [user.user_id], hasChildren: false });
    accounts.push(user.user_id);
  }
  return { rows: rows.filter(row => row.end > row.start), accounts };
}

export function toggleManagerBranch(selected: string[] | undefined, branch: string[]): string[] {
  const next = new Set((selected || []).filter(id => id !== NO_HIRING_MANAGERS));
  const remove = branch.length > 0 && branch.every(id => next.has(id));
  for (const id of branch) {
    if (remove) next.delete(id);
    else next.add(id);
  }
  return next.size ? [...next] : [NO_HIRING_MANAGERS];
}

/**
 * The one branch a hiring-manager selection is, when it is exactly one: the
 * smallest row whose whole account range is selected and nothing else is.
 * The filter bar uses this for its "Leader & team" summary; the Leader view
 * uses it to name the leader the numbers belong to. Null for a hand-picked
 * set that is not a branch.
 */
export function selectedManagerBranch(tree: ReturnType<typeof buildHiringManagerTree>, selected: Iterable<string>): ManagerTreeRow | null {
  const set = new Set(selected);
  set.delete(NO_HIRING_MANAGERS);
  if (!set.size) return null;
  const prefix = [0];
  for (const account of tree.accounts) prefix.push(prefix[prefix.length - 1] + (set.has(account) ? 1 : 0));
  if (prefix[prefix.length - 1] !== set.size) return null;
  return tree.rows
    .filter(row => prefix[row.end] - prefix[row.start] === set.size && row.end - row.start === set.size)
    .reduce<ManagerTreeRow | null>((best, row) => (!best || row.end - row.start < best.end - best.start ? row : best), null);
}
