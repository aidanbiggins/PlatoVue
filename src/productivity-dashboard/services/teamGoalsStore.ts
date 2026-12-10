/**
 * teamGoalsStore — one copy of an organization's goals for every
 * screen, read through useSyncExternalStore (hooks/useTeamGoals.ts), the way
 * outreachStore feeds useOutreach. Goals stay out of DashboardState and out
 * of organization_settings.config, so a goal edit never re-runs the metrics
 * passes or busts their caches.
 *
 * Where goals live:
 *   - A workspace: public.team_goal_versions (each revision's weeks and
 *     label, 094) and public.person_goal_targets (each person's targets
 *     under it, 095). Members read every revision (the rows are small);
 *     admins save through save_person_goals, which rejects a save made from
 *     a stale revision.
 *   - Demo data, or no Supabase at all: this browser's localStorage, under
 *     `platovue.personGoals.<orgId|demo>`. Never seeded, never sent to the
 *     server; every access is guarded, and a blocked storage reads as no goals.
 *
 * Each scope (organization, local or not) has its own entry and generation
 * number: a late answer for one organization never lands in another, and
 * nothing lands after resetTeamGoals.
 */
import { supabase } from '../../lib/supabase';
import { boundedQuery } from './boundedQuery';
import { GOAL_MEASURES } from '../types/teamGoalTypes';
import type { GoalMeasure, PersonGoalTargetRow, TeamGoalRevisionRow, TeamGoalsStatus } from '../types/teamGoalTypes';
import { GOAL_LABEL_MAX, GOAL_TARGET_MAX, isMondayKey, isSundayKey } from './teamGoals';

export interface TeamGoalsScope {
  orgId: string | null;
  /** Demo data or no Supabase: goals live in this browser only. */
  local: boolean;
}

export interface TeamGoalsSnapshot {
  status: TeamGoalsStatus;
  rows: TeamGoalRevisionRow[];
  personRows: PersonGoalTargetRow[];
  /** Why goals could not be read (a Notice sentence); null otherwise. */
  message: string | null;
  local: boolean;
}

export interface TeamGoalInput { weekly_target: number | null; weekly_weighted_target?: number | null }

export interface SaveTeamGoalsInput {
  /** The latest revision the editor saw; 0 when there was none. */
  expectedRevision: number;
  /** YYYY-MM-DD, a Monday. */
  effectiveFrom: string;
  /** YYYY-MM-DD, a Sunday; null = open-ended. */
  effectiveTo: string | null;
  label: string | null;
  /** Per person (user id), per measure; a person or measure left out is "No goal set". */
  goals: Record<string, Partial<Record<GoalMeasure, TeamGoalInput>>>;
}

export const TEAM_GOALS_MESSAGES = {
  needsMigration: 'Goals need database update 095. No goal changes have been saved.',
  stale: 'Someone changed the goals. Reopen to see the latest before saving.',
  notAdmin: 'Only an organization admin can change goals.',
  loadFailed: 'Goals could not be loaded. Check your connection and retry.',
  unverified: 'The saved goals could not be verified. Reload before editing.',
  saveFailed: 'Save was not confirmed. Reopen the goals before retrying.',
  localSaveFailed: 'This browser would not store the goals. Nothing was saved.',
  noWorkspace: 'Sign in to a workspace to see goals.',
} as const;

const MISSING_OBJECT_CODES = new Set(['PGRST202', 'PGRST205', '42P01', '42883']);

const COLUMNS = 'organization_id,revision,measure,weekly_target,weekly_weighted_target,effective_from,effective_to,label,updated_by,updated_at';

const PERSON_COLUMNS = 'organization_id,revision,user_id,measure,weekly_target,weekly_weighted_target';

export const localGoalsKey = (orgId: string | null) => `platovue.personGoals.${orgId || 'demo'}`;

// ---- Row checks -----------------------------------------------------------------

const MEASURE_SET = new Set<string>(GOAL_MEASURES);

function numberOrNull(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null;
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= GOAL_TARGET_MAX ? n : undefined;
}

/** A stored row, checked; throws when it is not one migration 094 could have written. */
function verifyRow(value: unknown): TeamGoalRevisionRow {
  const row = value as Record<string, unknown>;
  const weekly = numberOrNull(row?.weekly_target);
  const weighted = numberOrNull(row?.weekly_weighted_target);
  const revision = typeof row?.revision === 'string' ? Number(row.revision) : row?.revision;
  if (
    !row || typeof row.organization_id !== 'string' || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1
    || typeof row.measure !== 'string' || !MEASURE_SET.has(row.measure)
    || weekly === undefined || weighted === undefined || (row.measure === 'outreach' && weighted !== null)
    || typeof row.effective_from !== 'string' || !isMondayKey(row.effective_from)
    || (row.effective_to !== null && (typeof row.effective_to !== 'string' || !isSundayKey(row.effective_to)))
    || (row.label !== null && typeof row.label !== 'string')
    || typeof row.updated_by !== 'string' || typeof row.updated_at !== 'string' || !Number.isFinite(Date.parse(row.updated_at))
  ) {
    throw new Error(TEAM_GOALS_MESSAGES.unverified);
  }
  return {
    organization_id: row.organization_id,
    revision,
    measure: row.measure as GoalMeasure,
    weekly_target: weekly,
    weekly_weighted_target: weighted,
    effective_from: row.effective_from,
    effective_to: row.effective_to as string | null,
    label: row.label as string | null,
    updated_by: row.updated_by,
    updated_at: row.updated_at,
  };
}

/** A stored person target, checked; throws when it is not one migration 095 could have written. */
function verifyPersonRow(value: unknown): PersonGoalTargetRow {
  const row = value as Record<string, unknown>;
  const weekly = numberOrNull(row?.weekly_target);
  const weighted = numberOrNull(row?.weekly_weighted_target);
  const revision = typeof row?.revision === 'string' ? Number(row.revision) : row?.revision;
  if (
    !row || typeof row.organization_id !== 'string' || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1
    || typeof row.user_id !== 'string' || row.user_id.length === 0
    || typeof row.measure !== 'string' || !MEASURE_SET.has(row.measure)
    || weekly === undefined || weighted === undefined || (row.measure === 'outreach' && weighted !== null)
  ) {
    throw new Error(TEAM_GOALS_MESSAGES.unverified);
  }
  return {
    organization_id: row.organization_id,
    revision,
    user_id: row.user_id,
    measure: row.measure as GoalMeasure,
    weekly_target: weekly,
    weekly_weighted_target: weighted,
  };
}

/** The input, checked the way save_person_goals checks it; throws a sentence when it is not valid. */
export function checkSaveInput(input: SaveTeamGoalsInput): void {
  if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0) throw new Error(TEAM_GOALS_MESSAGES.stale);
  if (!isMondayKey(input.effectiveFrom)) throw new Error('Goals start on a Monday. Choose a start week.');
  if (input.effectiveTo !== null && (!isSundayKey(input.effectiveTo) || input.effectiveTo <= input.effectiveFrom)) {
    throw new Error('Goals end on a Sunday after they start. Choose an end week.');
  }
  if (input.label !== null && input.label.trim().length > GOAL_LABEL_MAX) throw new Error(`Keep the label to ${GOAL_LABEL_MAX} characters.`);
  for (const [person, goals] of Object.entries(input.goals)) {
    if (!person || person.length > 200 || !goals) throw new Error('Unknown person.');
    for (const [measure, goal] of Object.entries(goals)) {
      if (!MEASURE_SET.has(measure) || !goal) throw new Error('Unknown goal measure.');
      if (numberOrNull(goal.weekly_target) === undefined || numberOrNull(goal.weekly_weighted_target) === undefined) {
        throw new Error(`Each weekly goal is a number from 0 to ${GOAL_TARGET_MAX.toLocaleString('en-US')}, or blank.`);
      }
      if (measure === 'outreach' && goal.weekly_weighted_target != null) throw new Error('Outreach has no weighted goal.');
    }
  }
}

type GoalPayload = Record<string, Record<string, { weekly_target: number | null; weekly_weighted_target: number | null }>>;

/** The goals as save_person_goals takes them: each person with at least one target, nulls kept. */
function goalsPayload(goals: SaveTeamGoalsInput['goals']): GoalPayload {
  const out: GoalPayload = {};
  for (const [person, byMeasure] of Object.entries(goals)) {
    const entry: GoalPayload[string] = {};
    for (const measure of GOAL_MEASURES) {
      const goal = byMeasure[measure];
      if (!goal) continue;
      const weekly = goal.weekly_target ?? null;
      const weighted = measure === 'outreach' ? null : goal.weekly_weighted_target ?? null;
      if (weekly === null && weighted === null) continue;
      entry[measure] = { weekly_target: weekly, weekly_weighted_target: weighted };
    }
    if (Object.keys(entry).length > 0) out[person] = entry;
  }
  return out;
}

const cleanLabel = (label: string | null) => (label && label.trim() ? label.trim() : null);

// ---- The workspace path ---------------------------------------------------------

/** Every revision of the organization's goals, highest first, and every person's targets. */
export async function fetchTeamGoals(orgId: string): Promise<{ rows: TeamGoalRevisionRow[]; personRows: PersonGoalTargetRow[] }> {
  if (!supabase) throw new Error(TEAM_GOALS_MESSAGES.noWorkspace);
  const [headers, people] = await Promise.all([
    boundedQuery(
      supabase.from('team_goal_versions').select(COLUMNS).eq('organization_id', orgId)
        .order('revision', { ascending: false }).order('measure', { ascending: true }),
      'Load goals',
    ),
    boundedQuery(
      supabase.from('person_goal_targets').select(PERSON_COLUMNS).eq('organization_id', orgId)
        .order('revision', { ascending: false }).order('user_id', { ascending: true }).order('measure', { ascending: true }),
      'Load person goals',
    ),
  ]);
  for (const { error } of [headers, people]) {
    if (error) throw new Error(MISSING_OBJECT_CODES.has(error.code) ? TEAM_GOALS_MESSAGES.needsMigration : TEAM_GOALS_MESSAGES.loadFailed);
  }
  if (!Array.isArray(headers.data) || !Array.isArray(people.data)) throw new Error(TEAM_GOALS_MESSAGES.unverified);
  return { rows: headers.data.map(verifyRow), personRows: people.data.map(verifyPersonRow) };
}

/** Save a revision of everyone's goals; returns the new revision number. */
export async function saveTeamGoals(orgId: string, input: SaveTeamGoalsInput): Promise<number> {
  checkSaveInput(input);
  if (!supabase) throw new Error(TEAM_GOALS_MESSAGES.noWorkspace);
  const { data, error } = await boundedQuery(
    supabase.rpc('save_person_goals', {
      p_org: orgId,
      p_expected_revision: input.expectedRevision,
      p_effective_from: input.effectiveFrom,
      p_effective_to: input.effectiveTo,
      p_label: cleanLabel(input.label),
      p_goals: goalsPayload(input.goals),
    }),
    'Save goals',
  );
  if (error) {
    if (error.code === '40001') throw new Error(TEAM_GOALS_MESSAGES.stale);
    if (error.code === '42501') throw new Error(TEAM_GOALS_MESSAGES.notAdmin);
    if (MISSING_OBJECT_CODES.has(error.code)) throw new Error(TEAM_GOALS_MESSAGES.needsMigration);
    throw new Error(TEAM_GOALS_MESSAGES.saveFailed);
  }
  const revision = typeof data === 'string' ? Number(data) : data;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision !== input.expectedRevision + 1) {
    throw new Error(TEAM_GOALS_MESSAGES.saveFailed);
  }
  return revision;
}

// ---- The local path (demo, or no Supabase) ----------------------------------------

interface LocalGoals { rows: TeamGoalRevisionRow[]; personRows: PersonGoalTargetRow[] }

/** This browser's goals for the scope; a blocked or damaged store reads as none. */
export function readLocalTeamGoals(orgId: string | null): LocalGoals {
  try {
    const raw = window.localStorage.getItem(localGoalsKey(orgId));
    if (!raw) return { rows: [], personRows: [] };
    const parsed = JSON.parse(raw) as { rows?: unknown; personRows?: unknown };
    if (!Array.isArray(parsed?.rows) || !Array.isArray(parsed?.personRows)) return { rows: [], personRows: [] };
    return {
      rows: parsed.rows.map(verifyRow).sort((a, b) => b.revision - a.revision || a.measure.localeCompare(b.measure)),
      personRows: parsed.personRows.map(verifyPersonRow),
    };
  } catch {
    return { rows: [], personRows: [] };
  }
}

/** Save a revision in this browser only; returns the new revision number. */
export function saveLocalTeamGoals(orgId: string | null, input: SaveTeamGoalsInput, now: Date = new Date()): number {
  checkSaveInput(input);
  const stored = readLocalTeamGoals(orgId);
  const current = stored.rows.reduce((max, row) => Math.max(max, row.revision), 0);
  if (current !== input.expectedRevision) throw new Error(TEAM_GOALS_MESSAGES.stale);
  const org = orgId || 'demo';
  const revision = current + 1;
  const headers: TeamGoalRevisionRow[] = GOAL_MEASURES.map(measure => ({
    organization_id: org,
    revision,
    measure,
    weekly_target: null,
    weekly_weighted_target: null,
    effective_from: input.effectiveFrom,
    effective_to: input.effectiveTo,
    label: cleanLabel(input.label),
    updated_by: 'this-browser',
    updated_at: now.toISOString(),
  }));
  const people: PersonGoalTargetRow[] = Object.entries(goalsPayload(input.goals)).flatMap(([user_id, byMeasure]) =>
    Object.entries(byMeasure).map(([measure, goal]) => ({
      organization_id: org, revision, user_id, measure: measure as GoalMeasure, ...goal,
    })));
  try {
    window.localStorage.setItem(localGoalsKey(orgId), JSON.stringify({
      rows: [...headers, ...stored.rows],
      personRows: [...people, ...stored.personRows],
    }));
  } catch {
    throw new Error(TEAM_GOALS_MESSAGES.localSaveFailed);
  }
  return revision;
}

// ---- The store --------------------------------------------------------------------

interface Entry {
  key: string;
  scope: TeamGoalsScope;
  snapshot: TeamGoalsSnapshot;
  generation: number;
  listeners: Set<() => void>;
  inFlight: Promise<void> | null;
}

const entries = new Map<string, Entry>();

const UNAVAILABLE: TeamGoalsSnapshot = { status: 'unavailable', rows: [], personRows: [], message: TEAM_GOALS_MESSAGES.noWorkspace, local: false };

const keyOf = (scope: TeamGoalsScope): string | null => {
  if (scope.local) return `local:${scope.orgId || 'demo'}`;
  return scope.orgId ? `org:${scope.orgId}` : null;
};

function entryFor(key: string, scope: TeamGoalsScope): Entry {
  let entry = entries.get(key);
  if (!entry) {
    entry = {
      key,
      scope: { ...scope },
      snapshot: scope.local
        ? { status: 'ready', ...readLocalTeamGoals(scope.orgId), message: null, local: true }
        : { status: 'loading', rows: [], personRows: [], message: null, local: false },
      generation: 0,
      listeners: new Set(),
      inFlight: null,
    };
    entries.set(key, entry);
  }
  return entry;
}

function publish(entry: Entry, snapshot: TeamGoalsSnapshot): void {
  entry.snapshot = snapshot;
  entry.listeners.forEach(listener => listener());
}

const live = (entry: Entry, generation: number) => entries.get(entry.key) === entry && entry.generation === generation;

/** Read the goals again. One read at a time per scope; the rows on screen stay until the answer lands. */
function load(entry: Entry): Promise<void> {
  if (entry.scope.local) {
    publish(entry, { status: 'ready', ...readLocalTeamGoals(entry.scope.orgId), message: null, local: true });
    return Promise.resolve();
  }
  if (entry.inFlight) return entry.inFlight;
  const generation = entry.generation;
  const orgId = entry.scope.orgId as string;
  const next = (async () => {
    try {
      const { rows, personRows } = await fetchTeamGoals(orgId);
      if (live(entry, generation)) publish(entry, { status: 'ready', rows, personRows, message: null, local: false });
    } catch (err) {
      if (live(entry, generation)) {
        publish(entry, { ...entry.snapshot, status: 'error', message: err instanceof Error ? err.message : TEAM_GOALS_MESSAGES.loadFailed });
      }
    }
  })().finally(() => {
    if (entry.inFlight === next) entry.inFlight = null;
  });
  entry.inFlight = next;
  return next;
}

/** The scope's goals; the same object until something changes. */
export function getTeamGoalsSnapshot(scope: TeamGoalsScope): TeamGoalsSnapshot {
  const key = keyOf(scope);
  return key ? entryFor(key, scope).snapshot : UNAVAILABLE;
}

/** Listen for changes. The first listener after none reads the goals again, so a page opened later sees another admin's save. */
export function subscribeTeamGoals(scope: TeamGoalsScope, listener: () => void): () => void {
  const key = keyOf(scope);
  if (!key) return () => undefined;
  const entry = entryFor(key, scope);
  entry.listeners.add(listener);
  if (entry.listeners.size === 1 && !entry.scope.local) void load(entry);
  return () => { entry.listeners.delete(listener); };
}

/** Read the goals again now (the editor opening). Resolves when the answer has landed. */
export function refreshTeamGoals(scope: TeamGoalsScope): Promise<void> {
  const key = keyOf(scope);
  if (!key) return Promise.resolve();
  const entry = entryFor(key, scope);
  if (entry.inFlight) return entry.inFlight.then(() => load(entry));
  return load(entry);
}

/**
 * Save a revision for the scope, then read the goals again so every screen
 * shows it. A stale save also reads again, so the editor sees what changed.
 */
export async function saveGoals(scope: TeamGoalsScope, input: SaveTeamGoalsInput): Promise<number> {
  const key = keyOf(scope);
  if (!key) throw new Error(TEAM_GOALS_MESSAGES.noWorkspace);
  try {
    const revision = scope.local ? saveLocalTeamGoals(scope.orgId, input) : await saveTeamGoals(scope.orgId as string, input);
    await refreshTeamGoals(scope);
    return revision;
  } catch (err) {
    if (err instanceof Error && err.message === TEAM_GOALS_MESSAGES.stale) await refreshTeamGoals(scope);
    throw err;
  }
}

/** Forget every scope's goals (sign-out, tests). Answers still in flight are dropped. */
export function resetTeamGoals(): void {
  for (const [key, entry] of [...entries]) {
    entry.generation++;
    entry.inFlight = null;
    if (entry.listeners.size === 0) {
      entries.delete(key);
      continue;
    }
    publish(entry, entry.scope.local
      ? { status: 'ready', ...readLocalTeamGoals(entry.scope.orgId), message: null, local: true }
      : { status: 'loading', rows: [], personRows: [], message: null, local: false });
    if (!entry.scope.local) void load(entry);
  }
}
