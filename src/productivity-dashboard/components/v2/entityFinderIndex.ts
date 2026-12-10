/**
 * The finder's things by name (PageFinder.tsx, Cmd/Ctrl+K): below the pages,
 * the roles, recruiters, hiring managers, departments and teams in the loaded
 * data, each opening its own page (routes/entityPaths).
 *
 * - Role: every requisition in the loaded store, open ones first, found by
 *   title, req number or ATS job id. Its fact: req number, department, status.
 * - Recruiter: an owner of a requisition who is a recruiter at all
 *   (makeRecruiterRowFilter: makeActionableRecruiterFilter and owns a req).
 * - Hiring manager: a manager on a requisition (the hiring manager page's own
 *   rule: the req's manager or one of its assigned managers), departed and
 *   placeholder people out (makeActionableHMFilter, linkablePersonId).
 * - Department: the requisition's department as Leader View's Teams table
 *   groups it (trimmed business unit; none recorded is one department).
 * - Team: a person in the published org chart with hiring managers under
 *   them (the Hiring manager filter's "& team" rows) and a role among them.
 *   Its fact: their title in the chart. Skipped with no chart.
 *
 * Who may find what: a kind whose page this person cannot open is left out,
 * and with filters an admin fixed, a role outside them is never indexed, nor a
 * person, department or team with no role inside them; counts are of roles
 * inside them. Names are the masked names when masking is on, and the search
 * matches those, so it never finds a real name a masked screen hides.
 * Candidates are not indexed.
 *
 * Built once per loaded dataset, and only once the finder has been opened
 * (useEntityFinderIndex); a search is a scan of the prepared terms.
 */
import { useEffect, useMemo, useState } from 'react';
import { RequisitionStatus, type Requisition, type User } from '../../types/entities';
import type { OrgStructurePayload } from '../../types/orgStructure';
import { hasLockedFilters, type LockedFilters } from '../../services/memberAccessRules';
import { isOpenReq, makeActionableHMFilter, makeRecruiterRowFilter } from '../../services/enrichment/selectors';
import { openReqManagerIds } from '../../services/openReqStatusService';
import { NO_TEAM } from '../../services/leaderViewService';
import { buildHiringManagerTree } from '../../services/hiringManagerTree';
import { ownReqNumber } from '../../services/reqDisplay';
import { stripImportNamespace } from '../../services/importNamespaceId';
import { loadOrgStructure } from '../../services/orgStructureService';
import { departmentPath, hiringManagerPath, linkablePersonId, recruiterPath, rolePath, teamPath } from '../../routes/entityPaths';
import { reqInLock } from './entity/EntityPageShell';
import type { FinderItem } from './pageFinderIndex';

export type EntityFinderKind = 'recruiter' | 'hm' | 'role' | 'department' | 'team';

/** What each result says it is. */
export const ENTITY_KIND_LABEL: Record<EntityFinderKind, string> = {
  recruiter: 'Recruiter',
  hm: 'Hiring manager',
  role: 'Role',
  department: 'Department',
  team: 'Team',
};

/** Kinds in this order when their best matches tie. */
const KIND_ORDER: EntityFinderKind[] = ['recruiter', 'hm', 'role', 'department', 'team'];

/** At most this many results of one kind: a narrower query finds the rest. */
export const ENTITY_RESULTS_PER_KIND = 5;

export interface EntityFinderEntry {
  key: string;
  kind: EntityFinderKind;
  /** The name shown: masked for a person when masking is on. */
  name: string;
  /** One fact beside the kind: a role's number, department and status; open roles for the rest. */
  fact: string;
  /** Its page (routes/entityPaths). */
  path: string;
  /** Lower-cased: the name, then the ids it is also found by (req number, ATS job id). */
  terms: string[];
  /** The words of the terms, for a word-prefix match. */
  words: string[];
  /** Order within a kind on equal matches: open roles first. */
  rank: number;
}

/** The pages each kind opens, as this person may open them (member access, data gaps). */
export interface EntityFinderPages {
  roles: boolean;
  recruiters: boolean;
  hiringManagers: boolean;
  leaderView: boolean;
}

export interface EntityFinderInput {
  requisitions: readonly Requisition[];
  users: readonly User[];
  /** The published org chart, when loaded: teams come from it. */
  orgStructure?: OrgStructurePayload | null;
  mask: (value: string, type?: 'name' | 'email' | 'id') => string;
  /** Filters an admin fixed for this member; null for none. */
  lock?: LockedFilters | null;
  pages: EntityFinderPages;
}

const WORD_SPLIT = /[^\p{L}\p{N}]+/u;

function entry(kind: EntityFinderKind, id: string, name: string, fact: string, path: string, rank: number, extraTerms: Array<string | null | undefined> = []): EntityFinderEntry {
  const terms = [name, ...extraTerms]
    .map(term => (term ?? '').trim().toLowerCase())
    .filter((term, i, all) => term && all.indexOf(term) === i);
  const words = [...new Set(terms.flatMap(term => term.split(WORD_SPLIT)).filter(Boolean))];
  return { key: `entity:${kind}:${id}`, kind, name, fact, path, terms, words, rank };
}

/** The role page's status words (OpenReqRolePage statusOf). */
function roleStatus(req: Requisition): { label: string; rank: number } {
  if (req.raw_status?.toLowerCase() === 'draft') return { label: 'Draft', rank: 1 };
  if (req.status === RequisitionStatus.Open) return { label: 'Open', rank: 0 };
  if (req.status === RequisitionStatus.OnHold) return { label: 'On hold', rank: 1 };
  if (req.status === RequisitionStatus.Canceled) return { label: 'Canceled', rank: 2 };
  return { label: 'Closed', rank: 2 };
}

/** The ATS's own job id: the import namespace and the Greenhouse key prefix taken off. */
function atsJobId(reqId: string): string {
  return stripImportNamespace(reqId).replace(/^gh-job-/, '');
}

const openRoles = (count: number) => (count === 0 ? 'No open roles' : `${count.toLocaleString()} open ${count === 1 ? 'role' : 'roles'}`);

/** The department a role sits in, as Leader View's Teams table groups it. */
const departmentOf = (req: Requisition) => req.business_unit?.trim() || NO_TEAM;

/** Everyone the hiring manager page counts as a manager on a role. */
function managerIdsOf(req: Requisition): string[] {
  const ids = new Set(openReqManagerIds(req).ids);
  if (req.hiring_manager_id) ids.add(req.hiring_manager_id);
  return [...ids];
}

/** Adds one role to a tally: every role it is on, and the open ones. */
function tally(map: Map<string, { any: number; open: number }>, key: string, open: boolean) {
  const t = map.get(key) ?? { any: 0, open: 0 };
  t.any += 1;
  if (open) t.open += 1;
  map.set(key, t);
}

export function buildEntityFinderIndex({ requisitions, users, orgStructure, mask, lock, pages }: EntityFinderInput): EntityFinderEntry[] {
  const locked = hasLockedFilters(lock);
  const names = new Map(users.map(user => [user.user_id, user.name?.trim() ?? '']));

  // The roles this person may see, once each.
  const seen = new Set<string>();
  const visible: Requisition[] = [];
  for (const req of requisitions) {
    if (!req.req_id || seen.has(req.req_id)) continue;
    seen.add(req.req_id);
    if (!locked || reqInLock(req, lock)) visible.push(req);
  }

  const roles: EntityFinderEntry[] = [];
  const recruiterRoles = new Map<string, { any: number; open: number }>();
  const managerRoles = new Map<string, { any: number; open: number }>();
  const departmentRoles = new Map<string, { any: number; open: number }>();
  for (const req of visible) {
    const open = isOpenReq(req);
    if (pages.recruiters && req.recruiter_id) tally(recruiterRoles, req.recruiter_id, open);
    if (pages.hiringManagers || pages.leaderView) for (const id of managerIdsOf(req)) tally(managerRoles, id, open);
    if (pages.leaderView) tally(departmentRoles, departmentOf(req), open);
    if (pages.roles) {
      const status = roleStatus(req);
      const number = ownReqNumber(req);
      const department = req.business_unit?.trim();
      const fact = [number, department, status.label].filter(Boolean).join(' · ');
      roles.push(entry('role', req.req_id, req.req_title?.trim() || number || atsJobId(req.req_id), fact, rolePath(req.req_id), status.rank, [number, atsJobId(req.req_id)]));
    }
  }

  const people: EntityFinderEntry[] = [];
  if (pages.recruiters) {
    const isRecruiter = makeRecruiterRowFilter(users as User[], requisitions as Requisition[]);
    for (const [id, counts] of recruiterRoles) {
      const name = names.get(id);
      if (!name || !isRecruiter(id) || !linkablePersonId(id)) continue;
      people.push(entry('recruiter', id, mask(name, 'name'), openRoles(counts.open), recruiterPath(id), 0));
    }
  }
  if (pages.hiringManagers) {
    const isManager = makeActionableHMFilter(users as User[]);
    for (const [id, counts] of managerRoles) {
      const name = names.get(id);
      if (!name || !isManager(id) || !linkablePersonId(id)) continue;
      people.push(entry('hm', id, mask(name, 'name'), openRoles(counts.open), hiringManagerPath(id), 0));
    }
  }

  const groups: EntityFinderEntry[] = [];
  if (pages.leaderView) {
    for (const [department, counts] of departmentRoles) {
      groups.push(entry('department', department, department, openRoles(counts.open), departmentPath(department), 0));
    }
    // Teams: the chart's people with hiring managers under them, as the
    // Hiring manager filter offers "<leader> & team".
    if (orgStructure?.nodes.length) {
      const tree = buildHiringManagerTree(orgStructure, []);
      const nodes = new Map(orgStructure.nodes.map(node => [node.id, node]));
      for (const row of tree.rows) {
        const node = nodes.get(row.id);
        if (!node || !row.hasChildren || !row.name.trim()) continue;
        // Only a team with a role this person may see (inside fixed filters, when set).
        if (!tree.accounts.slice(row.start, row.end).some(id => managerRoles.has(id))) continue;
        const title = node.title?.trim() ?? '';
        groups.push(entry('team', row.id, mask(row.name.trim(), 'name'), title, teamPath(row.id), 0, [title]));
      }
    }
  }

  return [...people, ...roles, ...groups];
}

/**
 * How well an entry matches: 0 exact, 1 prefix, 2 every word a word's
 * prefix, 3 contains (every word somewhere); null for no match.
 */
function matchScore(item: EntityFinderEntry, q: string, qWords: string[]): number | null {
  let prefix = false;
  for (const term of item.terms) {
    if (term === q) return 0;
    if (term.startsWith(q)) prefix = true;
  }
  if (prefix) return 1;
  if (qWords.every(word => item.words.some(w => w.startsWith(word)))) return 2;
  if (qWords.every(word => item.terms.some(term => term.includes(word)))) return 3;
  return null;
}

/**
 * The entries a query finds, best first: per kind at most `perKind`, in
 * match order (exact, prefix, word prefix, contains), then open roles
 * first, then by name; kinds by their best match. An empty query finds none.
 */
export function matchEntityFinder(index: readonly EntityFinderEntry[], query: string, perKind = ENTITY_RESULTS_PER_KIND): EntityFinderEntry[] {
  const q = query.trim().toLowerCase();
  if (!q || perKind <= 0) return [];
  const qWords = q.split(/\s+/).filter(Boolean);
  type Hit = { item: EntityFinderEntry; score: number };
  const before = (a: Hit, b: Hit) => a.score - b.score || a.item.rank - b.item.rank || a.item.name.localeCompare(b.item.name);
  // The best few per kind, kept in order as the scan goes: no sort of thousands.
  const best = new Map<EntityFinderKind, Hit[]>();
  for (const item of index) {
    const score = matchScore(item, q, qWords);
    if (score === null) continue;
    const hit = { item, score };
    const kept = best.get(item.kind) ?? [];
    if (kept.length >= perKind && before(hit, kept[kept.length - 1]) >= 0) continue;
    let at = kept.length;
    while (at > 0 && before(hit, kept[at - 1]) < 0) at -= 1;
    kept.splice(at, 0, hit);
    if (kept.length > perKind) kept.pop();
    best.set(item.kind, kept);
  }
  return [...best.entries()]
    .sort(([kindA, a], [kindB, b]) => a[0].score - b[0].score || KIND_ORDER.indexOf(kindA) - KIND_ORDER.indexOf(kindB))
    .flatMap(([, hits]) => hits.map(hit => hit.item));
}

/** A result as the finder lists it: the name, its kind, its fact; it opens the thing's page. */
export function entityFinderItem(item: EntityFinderEntry): FinderItem {
  return {
    key: item.key,
    name: item.name,
    section: ENTITY_KIND_LABEL[item.kind],
    question: item.fact,
    target: { kind: 'path', path: item.path },
    haystack: '',
  };
}

const NO_ENTRIES: readonly EntityFinderEntry[] = [];

export interface EntityFinderOptions extends Omit<EntityFinderInput, 'orgStructure'> {
  /** Whether the finder is open: the index is built the first time it is. */
  open: boolean;
  /** The workspace whose org chart gives the teams. */
  orgId: string | null | undefined;
}

/**
 * The finder's entity index for the shell: built the first time the finder
 * opens, then again only when the loaded data, masking, access or the org
 * chart change. The published org chart is read once per workspace, and only
 * when this person can open Leader View; with none, teams are left out.
 */
export function useEntityFinderIndex({ open, orgId, requisitions, users, mask, lock, pages }: EntityFinderOptions): readonly EntityFinderEntry[] {
  const [opened, setOpened] = useState(open);
  useEffect(() => { if (open) setOpened(true); }, [open]);
  const active = open || opened;

  const { roles, recruiters, hiringManagers, leaderView } = pages;
  const [chart, setChart] = useState<{ orgId: string; payload: OrgStructurePayload | null } | null>(null);
  const chartWanted = active && leaderView && !!orgId && chart?.orgId !== orgId;
  useEffect(() => {
    if (!chartWanted || !orgId) return undefined;
    let live = true;
    loadOrgStructure(orgId)
      .then(version => { if (live) setChart({ orgId, payload: version?.payload ?? null }); })
      // No chart to read: teams are left out, the rest is still found.
      .catch(() => { if (live) setChart({ orgId, payload: null }); });
    return () => { live = false; };
  }, [chartWanted, orgId]);
  const orgStructure = chart && chart.orgId === orgId ? chart.payload : null;

  return useMemo(
    () => (active
      ? buildEntityFinderIndex({ requisitions, users, orgStructure, mask, lock, pages: { roles, recruiters, hiringManagers, leaderView } })
      : NO_ENTRIES),
    [active, requisitions, users, orgStructure, mask, lock, roles, recruiters, hiringManagers, leaderView],
  );
}
