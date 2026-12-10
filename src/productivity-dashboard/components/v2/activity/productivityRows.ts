/**
 * productivityRows — the Productivity table's rows, from the worker's report
 * and the Juicebox outreach summary. Pure; the data is small (people rows,
 * weekly outreach rows), so it runs on the main thread at mount.
 *
 * The report counts the ATS measures (sourced, screens, HM screens, full
 * loops, offers, hires) and says who each one is credited to. Outreach is not
 * in the report: it is merged here, by person, from the complete Juicebox
 * weeks only (outreachWeekCompleteness === 'complete'). A week never synced,
 * capped at Juicebox's row limit, or read only while it ran is left out and
 * named, never counted as 0.
 *
 * Who gets a row:
 *   - every row the report carries (recruiters, sourcers), in its order;
 *   - a PlatoVue person with outreach in the counted weeks and no report row.
 *     The page passes these people to the metrics run (outreachSourcerIds),
 *     which gives each actionable one a sourcer row; until a report built
 *     with them lands, or for someone departed, their ATS cells are read from
 *     the report's own visits and items by the same credit rules, and taken
 *     out of the Unattributed residual where the residual held them only for
 *     want of a row (the recent weeks get their own people,
 *     recentOutreachSourcerIds, and read only the report's rows);
 *   - a Juicebox user no PlatoVue person matches: outreach only, ATS cells
 *     unknown (there is no PlatoVue identity to credit anything to).
 * Footer rows: Unattributed, Juicebox with no owner, and the team total.
 *
 * One person is one row. PlatoVue records that share an email are one person
 * (samePersonIdsOf), and the report already keys each person's row by their
 * primary record, the id a matched Juicebox person is named by here
 * (primaryUserId). So rows are not merged here: a report row's ids, weights
 * and evidence are the kernel's own, the team total is the kernel's distinct
 * count, and a person's outreach lands on their one row.
 */

import { addWeeks, endOfWeek, format, startOfWeek } from 'date-fns';
import type { User } from '../../../types/entities';
import type { OutreachEnrolledBy, OutreachPerson, OutreachSnapshot, OutreachSummary, OutreachWeekCompleteness } from '../../../types/outreach';
import type { GoalSpan } from '../../../types/teamGoalTypes';
import {
  ATS_MEASURES,
  HELD_MEASURES,
  RECENT_WEEKS,
  UNATTRIBUTED_ROW_KEY,
  type AtsMeasure,
  type PassThrough,
  type ProductivityCell,
  type ProductivityMode,
  type ProductivityRow,
  type RecruiterProductivityReport,
} from '../../../types/recruiterProductivityTypes';
import { buildOutreachSummary, matchOutreachPeople, outreachMeasureOf, outreachShowsNumbers, outreachWeekCompleteness } from '../../../services/outreachService';

// ─────────────────────────────────────────────────────────────
// Outreach, complete weeks only
// ─────────────────────────────────────────────────────────────

export interface OutreachTally {
  contacted: number;
  interested: number;
  /** The stored weekly rows behind the tally (keys of summary.rowIndex). */
  rowIds: string[];
}

export interface OutreachWeekFact {
  /** YYYY-MM-DD, the Monday (UTC). */
  weekStart: string;
  completeness: OutreachWeekCompleteness;
  /** This week, still running: "so far", never in a total. */
  current: boolean;
  /** Null when the week is not synced. */
  contacted: number | null;
  interested: number | null;
  /** People whose replies are not in yet. */
  stillRunning: number | null;
  rowIds: string[];
}

export interface OutreachFacts {
  /** Juicebox has at least one synced week in the window, so counts can be claimed. */
  known: boolean;
  /** Why outreach is unknown, when it is. */
  unknownReason: string | null;
  /** Complete weeks counted, oldest first. */
  countedWeeks: string[];
  /** Weeks of the window left out, with why. */
  leftOutWeeks: Array<{ weekStart: string; reason: Exclude<OutreachWeekCompleteness, 'complete'> }>;
  /** Over the counted weeks; null when outreach is unknown. */
  team: (OutreachTally & { byEnrolledBy: Record<OutreachEnrolledBy, OutreachTally> }) | null;
  /** This week so far; null when the window does not reach it or it is not synced. */
  current: (OutreachTally & { weekStart: string; byEnrolledBy: Record<OutreachEnrolledBy, OutreachTally> }) | null;
  /** Per person key (OutreachPerson.key), over the counted weeks. */
  byPerson: Map<string, OutreachTally>;
  /** Juicebox people with outreach this week so far: who they are counts for identity, never toward a total. */
  currentPeople: Set<string>;
  /** The PlatoVue user each of `currentPeople` is matched to (their recruiter record first). */
  currentUserIds: string[];
  /** Every Juicebox person with outreach in the window, by key. */
  people: Map<string, OutreachPerson>;
  /** PlatoVue user id → the Juicebox person key matched to it (every stored row, not just this window). */
  personOfUser: Map<string, string>;
  /** The window's weeks, oldest first, the running week last. */
  weeks: OutreachWeekFact[];
  /** A Recruiters selection none of whom is in Juicebox: every outreach count for it is unknown, the weekly ones too. */
  selectionNotInJuicebox: boolean;
}

const emptyTally = (): OutreachTally => ({ contacted: 0, interested: 0, rowIds: [] });

export const LEFT_OUT_REASON: Record<Exclude<OutreachWeekCompleteness, 'complete'>, string> = {
  not_synced: 'not synced',
  truncated: 'capped at Juicebox’s 100-row limit',
  not_final: 'read only while it ran',
};

export const NONE_SELECTED_IN_JUICEBOX = 'None of the selected people is in Juicebox';

/**
 * What outreach the page can claim for the window: per person and for the
 * team, over the complete weeks only. `snapshot` carries the read times that
 * decide completeness; `users` are every PlatoVue user (departed included),
 * so a person's match does not depend on the window. `selection` is the
 * Recruiters selection the summary was narrowed to: when none of them is in
 * Juicebox, outreach is unknown for them, not 0.
 */
export function buildOutreachFacts(summary: OutreachSummary, snapshot: OutreachSnapshot, users: User[], selection: readonly string[] | null = null): OutreachFacts {
  const people = new Map(summary.people.map(p => [p.key, p]));
  const personOfUser = new Map<string, string>();
  const match = matchOutreachPeople(snapshot.rows ?? [], users);
  for (const person of match.people.values()) {
    if (person.kind !== 'matched') continue;
    for (const id of person.userIds) personOfUser.set(id, person.key);
  }
  const noneSelectedInJuicebox = !!selection?.length && !selection.some(id => personOfUser.has(id));

  const weeks: OutreachWeekFact[] = [];
  const countedWeeks: string[] = [];
  const leftOutWeeks: OutreachFacts['leftOutWeeks'] = [];
  const byPerson = new Map<string, OutreachTally>();
  const byKind = () => ({ recruiter: emptyTally(), agent_approved: emptyTally(), agent_auto: emptyTally() }) as Record<OutreachEnrolledBy, OutreachTally>;
  const team = { ...emptyTally(), byEnrolledBy: byKind() };

  const tallyRows = (rowIds: string[], into: (personKey: string, enrolledBy: string, contacted: number, interested: number, id: string) => void) => {
    for (const id of rowIds) {
      const indexed = summary.rowIndex.get(id);
      if (!indexed) continue;
      into(indexed.personKey, indexed.row.enrolled_by, outreachMeasureOf(indexed.row, 'contacted'), outreachMeasureOf(indexed.row, 'interested'), id);
    }
  };

  for (const week of summary.weeks) {
    const completeness = outreachWeekCompleteness(week, snapshot);
    const counts = week.counts;
    weeks.push({
      weekStart: week.weekStart,
      completeness,
      current: false,
      contacted: counts ? counts.contacted : null,
      interested: counts ? counts.interested : null,
      stillRunning: counts ? counts.stillRunning : null,
      rowIds: counts ? counts.rowIds : [],
    });
    if (completeness !== 'complete' || !counts) {
      leftOutWeeks.push({ weekStart: week.weekStart, reason: completeness === 'complete' ? 'not_synced' : completeness });
      continue;
    }
    countedWeeks.push(week.weekStart);
    tallyRows(counts.rowIds, (personKey, enrolledBy, contacted, interested, id) => {
      const person = byPerson.get(personKey) ?? emptyTally();
      person.contacted += contacted;
      person.interested += interested;
      if (contacted > 0 || interested > 0) person.rowIds.push(id);
      byPerson.set(personKey, person);
      team.contacted += contacted;
      team.interested += interested;
      if (contacted > 0 || interested > 0) team.rowIds.push(id);
      const by = team.byEnrolledBy[enrolledBy as OutreachEnrolledBy];
      if (by && contacted > 0) { by.contacted += contacted; by.interested += interested; by.rowIds.push(id); }
    });
  }

  let current: OutreachFacts['current'] = null;
  const currentPeople = new Set<string>();
  if (summary.currentWeek) {
    const counts = summary.currentWeek.counts;
    weeks.push({
      weekStart: summary.currentWeek.weekStart,
      completeness: outreachWeekCompleteness(summary.currentWeek, snapshot),
      current: true,
      contacted: counts ? counts.contacted : null,
      interested: counts ? counts.interested : null,
      stillRunning: counts ? counts.stillRunning : null,
      rowIds: counts ? counts.rowIds : [],
    });
    if (counts && !noneSelectedInJuicebox) {
      const tally = { ...emptyTally(), byEnrolledBy: byKind() };
      tallyRows(counts.rowIds, (personKey, enrolledBy, contacted, interested, id) => {
        if (contacted > 0) currentPeople.add(personKey);
        tally.contacted += contacted;
        tally.interested += interested;
        if (contacted > 0) tally.rowIds.push(id);
        const by = tally.byEnrolledBy[enrolledBy as OutreachEnrolledBy];
        if (by && contacted > 0) { by.contacted += contacted; by.interested += interested; by.rowIds.push(id); }
      });
      current = { ...tally, weekStart: summary.currentWeek.weekStart };
    }
  }

  // Matched over every stored row, not only the counted weeks', so someone
  // whose only outreach is this week's is still known as who they are.
  const currentUserIds: string[] = [];
  for (const key of currentPeople) {
    const person = match.people.get(key);
    if (person?.kind !== 'matched') continue;
    const id = person.primaryUserId ?? person.userIds[0];
    if (id) currentUserIds.push(id);
  }

  const known = outreachShowsNumbers(summary) && countedWeeks.length > 0 && !noneSelectedInJuicebox;
  let unknownReason: string | null = null;
  if (!known) {
    const kind = summary.status.kind;
    unknownReason = kind === 'not_connected' || kind === 'unavailable'
      ? 'Juicebox is not connected'
      : kind === 'loading'
        ? 'Reading Juicebox outreach'
        : noneSelectedInJuicebox
          ? NONE_SELECTED_IN_JUICEBOX
          : summary.weeks.length === 0
            ? 'No complete Juicebox week in this range'
            : 'No complete, synced Juicebox week in this range';
  }

  return {
    known,
    unknownReason,
    countedWeeks,
    leftOutWeeks,
    team: known ? team : null,
    current,
    byPerson,
    currentPeople,
    currentUserIds,
    people,
    personOfUser,
    weeks,
    selectionNotInJuicebox: noneSelectedInJuicebox,
  };
}

/**
 * The PlatoVue people Juicebox matched with outreach in the counted weeks or
 * this week so far, one id each (the person's recruiter record first): what
 * the page passes back to the metrics run so each can get a sourcer row of
 * their own (DashboardContextType.setProductivitySourcerIds). This week's
 * outreach makes a person known; it is still not added to any total until
 * its week is complete.
 */
export function outreachSourcerIds(facts: OutreachFacts): string[] {
  const ids = new Set<string>(facts.currentUserIds ?? []);
  for (const [key, tally] of facts.byPerson) {
    if (tally.contacted <= 0) continue;
    const person = facts.people.get(key);
    if (person?.kind !== 'matched') continue;
    const id = person.primaryUserId ?? person.userIds[0];
    if (id) ids.add(id);
  }
  return [...ids].sort();
}

/**
 * The same people for the week-to-week view's window (the RECENT_WEEKS weeks
 * ending the clock's week), read from every stored row whatever the master
 * range or Recruiters filter: the recent weeks' rows take these, never the
 * range's, so last week's credit does not move when only the range does.
 * The rules are outreachSourcerIds' (complete weeks; this week's outreach
 * names a person and adds to no total).
 */
export function recentOutreachSourcerIds(snapshot: OutreachSnapshot, users: User[], now: Date): string[] {
  const dateRange = { startDate: addWeeks(startOfWeek(now), -(RECENT_WEEKS - 1)), endDate: endOfWeek(now) };
  const summary = buildOutreachSummary({ snapshot, window: { kind: 'range', dateRange }, filters: null, users, now });
  return outreachSourcerIds(buildOutreachFacts(summary, snapshot, users));
}

// ─────────────────────────────────────────────────────────────
// Table rows
// ─────────────────────────────────────────────────────────────

export type TableRowKind = 'recruiter' | 'sourcer' | 'juicebox' | 'unattributed' | 'no_owner' | 'total';

export interface OutreachCell {
  /** Put into outreach over the counted weeks; null = unknown. */
  count: number | null;
  /** Positive replies so far over the same weeks; null = unknown. */
  interested: number | null;
  /** Why the count is unknown. */
  unknownReason: string | null;
  /** The stored weekly rows behind the count. */
  rowIds: string[];
  /** The Juicebox person, for the drawer filter; null for the team. */
  personKey: string | null;
}

export interface ProductivityTableRow {
  key: string;
  kind: TableRowKind;
  /** The PlatoVue user the row is, when it is one. */
  userId: string | null;
  /** Unmasked; the component masks person names. */
  name: string;
  /** Whether `name` is a person's name (masked) or a label (never masked). */
  nameIsPerson: boolean;
  hint: string | null;
  /** Every PlatoVue record of the person is departed (disabled in the ATS): the row stays, marked "No longer active". */
  departed?: boolean;
  /** Null = unknown (a Juicebox user with no PlatoVue identity). */
  cells: Record<AtsMeasure, ProductivityCell> | null;
  outreach: OutreachCell;
  passThrough: PassThrough | null;
  openReqsOwned: number | null;
  /** The reqs behind openReqsOwned; null when the count has none to show (a report stored before they were kept). */
  openReqIds: string[] | null;
}

const emptyPassThrough = (): PassThrough => ({ matured: 0, advanced: 0, pending: 0, advancedIds: [], missedIds: [], pendingIds: [] });

function cellOf(ids: number[], weightOf: (id: number) => number): ProductivityCell {
  let weighted = 0;
  for (const id of ids) weighted += weightOf(id);
  return { count: ids.length, weighted, ids };
}

/** The team's screen pass-through, over the range's weeks (each held screen sits in one week). */
export function teamPassThrough(report: RecruiterProductivityReport): PassThrough {
  const out = emptyPassThrough();
  for (const week of report.weeks) {
    const pt = week.screenPassThrough;
    out.matured += pt.matured;
    out.advanced += pt.advanced;
    out.pending += pt.pending;
    out.advancedIds.push(...pt.advancedIds);
    out.missedIds.push(...pt.missedIds);
    out.pendingIds.push(...pt.pendingIds);
  }
  return out;
}

function passThroughOf(pt: PassThrough, keep: (visitId: number) => boolean): PassThrough {
  const advancedIds = pt.advancedIds.filter(keep);
  const missedIds = pt.missedIds.filter(keep);
  const pendingIds = pt.pendingIds.filter(keep);
  return {
    matured: advancedIds.length + missedIds.length,
    advanced: advancedIds.length,
    pending: pendingIds.length,
    advancedIds,
    missedIds,
    pendingIds,
  };
}

/**
 * A PlatoVue person's ATS cells read from the report's own visits and items,
 * by the report's rules for a sourcer row: screens by whoever sat them,
 * sourced adds by source credit, and HM screens, full loops, offers and hires
 * by the application's source credit.
 */
export function cellsForPerson(report: RecruiterProductivityReport, ids: Set<string>): { cells: Record<AtsMeasure, ProductivityCell>; passThrough: PassThrough } {
  const visitWeight = (i: number) => report.visits[i]?.weight ?? 1;
  const bySourceVisit = (i: number) => {
    const v = report.visits[i];
    return !!v?.sourceCreditId && ids.has(v.sourceCreditId);
  };
  const byScreenCredit = (i: number) => (report.visits[i]?.creditIds ?? []).some(id => ids.has(id));
  const itemWeight = (list: 'sourced' | 'offers' | 'hires') => (i: number) => report.items[list][i]?.weight ?? 1;
  const bySourceItem = (list: 'offers' | 'hires') => (i: number) => {
    const item = report.items[list][i];
    return !!item?.sourceCreditId && ids.has(item.sourceCreditId);
  };
  const sourcedIds = report.team.sourced.ids.filter(i => {
    const item = report.items.sourced[i];
    return !!item?.creditId && ids.has(item.creditId);
  });
  const cells: Record<AtsMeasure, ProductivityCell> = {
    sourced: cellOf(sourcedIds, itemWeight('sourced')),
    screens: cellOf(report.team.screens.ids.filter(byScreenCredit), visitWeight),
    hm_screens: cellOf(report.team.hm_screens.ids.filter(bySourceVisit), visitWeight),
    full_loops: cellOf(report.team.full_loops.ids.filter(bySourceVisit), visitWeight),
    offers: cellOf(report.team.offers.ids.filter(bySourceItem('offers')), itemWeight('offers')),
    hires: cellOf(report.team.hires.ids.filter(bySourceItem('hires')), itemWeight('hires')),
  };
  return { cells, passThrough: passThroughOf(teamPassThrough(report), byScreenCredit) };
}

export interface MergeInput {
  report: RecruiterProductivityReport;
  outreach: OutreachFacts;
  users: User[];
}

export interface MergedRows {
  /** People rows, report order first, then outreach-only people. */
  people: ProductivityTableRow[];
  /** Pinned under the body: Unattributed, Juicebox with no owner. */
  residual: ProductivityTableRow[];
  /** Team (or selected) total. */
  total: ProductivityTableRow;
  /** People with a row only in the recent weeks (no activity in the range), for the week-to-week view. */
  recentOnly: ProductivityTableRow[];
}

function outreachCellFor(facts: OutreachFacts, personKey: string | null): OutreachCell {
  if (!facts.known) return { count: null, interested: null, unknownReason: facts.unknownReason, rowIds: [], personKey };
  if (!personKey) return { count: null, interested: null, unknownReason: 'Not in Juicebox: no Juicebox user has this person’s email', rowIds: [], personKey: null };
  const tally = facts.byPerson.get(personKey) ?? emptyTally();
  return { count: tally.contacted, interested: tally.interested, unknownReason: null, rowIds: tally.rowIds, personKey };
}

const isPersonRow = (row: ProductivityRow) => row.key !== UNATTRIBUTED_ROW_KEY && row.kind !== 'unattributed';

/**
 * Merge outreach into the report's rows. Every outreach count lands on one
 * row (a person, a Juicebox user, or no owner), and every ATS column except
 * Screens (and the source-credited downstream columns on sourcer rows) adds up
 * to the total.
 */
export function mergeProductivityRows({ report, outreach, users }: MergeInput): MergedRows {
  const userById = new Map(users.map(u => [u.user_id, u]));
  const nameOf = (id: string) => userById.get(id)?.name || id;
  const selection = report.selection ? new Set(report.selection) : null;
  // A person without a report row: the open reqs they own (none is 0), when the report kept them.
  const ownedOutsideRows = (ids: string[]): Pick<ProductivityTableRow, 'openReqsOwned' | 'openReqIds'> => {
    if (!report.openReqIdsByOwner) return { openReqsOwned: null, openReqIds: null };
    const owned = [...new Set(ids.flatMap(id => report.openReqIdsByOwner?.[id] ?? []))];
    return { openReqsOwned: owned.length, openReqIds: owned };
  };

  const reportPeople = report.rows.filter(isPersonRow);
  const rowUserIds = new Set(reportPeople.map(r => r.key));
  const people: ProductivityTableRow[] = reportPeople.map(r => ({
    key: r.key,
    kind: r.kind === 'sourcer' ? 'sourcer' : 'recruiter',
    userId: r.key,
    name: nameOf(r.key),
    nameIsPerson: true,
    hint: userById.get(r.key)?.team ?? null,
    cells: r.cells,
    outreach: outreachCellFor(outreach, outreach.personOfUser.get(r.key) ?? null),
    passThrough: r.screenPassThrough,
    openReqsOwned: r.openReqsOwned,
    openReqIds: r.openReqIds ?? null,
  }));

  // People with outreach and no report row: a sourcer row by outreach.
  const extraIds = new Set<string>();
  const juiceboxOnly: ProductivityTableRow[] = [];
  let noOwner: ProductivityTableRow | null = null;
  if (outreach.known) {
    const personKeys = [...outreach.byPerson.keys()].filter(key => (outreach.byPerson.get(key)?.contacted ?? 0) > 0);
    for (const key of personKeys) {
      const person = outreach.people.get(key);
      if (!person) continue;
      if (person.kind === 'matched') {
        if (person.userIds.some(id => rowUserIds.has(id))) continue;
        if (selection && !person.userIds.some(id => selection.has(id))) continue;
        const ids = new Set(person.userIds);
        person.userIds.forEach(id => extraIds.add(id));
        const { cells, passThrough } = cellsForPerson(report, ids);
        const userId = person.primaryUserId ?? person.userIds[0];
        people.push({
          key: userId,
          kind: 'sourcer',
          userId,
          name: person.name ?? nameOf(userId),
          nameIsPerson: true,
          hint: person.departed ? 'No longer active in Greenhouse' : (userById.get(userId)?.team ?? null),
          departed: person.departed,
          cells,
          outreach: outreachCellFor(outreach, key),
          passThrough,
          ...ownedOutsideRows(person.userIds),
        });
      } else if (person.kind === 'not_matched') {
        juiceboxOnly.push({
          key: person.key,
          kind: 'juicebox',
          userId: null,
          name: person.name ?? person.fallbackLabel,
          nameIsPerson: !!person.name,
          hint: 'Juicebox only: no PlatoVue person has this email',
          cells: null,
          outreach: outreachCellFor(outreach, key),
          passThrough: null,
          openReqsOwned: null,
          openReqIds: null,
        });
      } else {
        noOwner = {
          key: 'juicebox-no-owner',
          kind: 'no_owner',
          userId: null,
          name: 'Juicebox, no owner',
          nameIsPerson: false,
          hint: 'Outreach Juicebox recorded with no owner',
          cells: null,
          outreach: outreachCellFor(outreach, key),
          passThrough: null,
          openReqsOwned: null,
          openReqIds: null,
        };
      }
    }
  }

  // The residual: what the report credited to no row, less what the
  // outreach-only rows now hold (sourced adds and screens; the downstream
  // columns on a sourcer row are counted on top of the recruiter's, so the
  // residual never held them for a sourcer).
  const residual: ProductivityTableRow[] = [];
  const unattributed = report.rows.find(r => !isPersonRow(r));
  if (unattributed) {
    const cells = { ...unattributed.cells };
    let passThrough = unattributed.screenPassThrough;
    if (extraIds.size > 0) {
      const keepSourced = (i: number) => {
        const item = report.items.sourced[i];
        return !(item?.creditId && extraIds.has(item.creditId));
      };
      const keepScreen = (i: number) => !(report.visits[i]?.creditIds ?? []).some(id => extraIds.has(id));
      cells.sourced = cellOf(unattributed.cells.sourced.ids.filter(keepSourced), i => report.items.sourced[i]?.weight ?? 1);
      cells.screens = cellOf(unattributed.cells.screens.ids.filter(keepScreen), i => report.visits[i]?.weight ?? 1);
      passThrough = passThroughOf(unattributed.screenPassThrough, keepScreen);
    }
    residual.push({
      key: UNATTRIBUTED_ROW_KEY,
      kind: 'unattributed',
      userId: null,
      name: 'Unattributed',
      nameIsPerson: false,
      hint: 'Credited to someone without a row, or to no one',
      cells,
      outreach: { count: null, interested: null, unknownReason: 'Outreach without a PlatoVue person is on its own rows', rowIds: [], personKey: null },
      passThrough,
      // Open reqs whose owner has no row on the table.
      openReqsOwned: unattributed.openReqsOwned,
      openReqIds: unattributed.openReqIds ?? null,
    });
  }
  if (noOwner) residual.push(noOwner);

  const team = outreach.team;
  const total: ProductivityTableRow = {
    key: 'team-total',
    kind: 'total',
    userId: null,
    name: report.selection ? 'Selected total' : 'Team total',
    nameIsPerson: false,
    hint: null,
    cells: report.team,
    outreach: team
      ? { count: team.contacted, interested: team.interested, unknownReason: null, rowIds: team.rowIds, personKey: null }
      : { count: null, interested: null, unknownReason: outreach.unknownReason, rowIds: [], personKey: null },
    passThrough: teamPassThrough(report),
    // Every open req with an owner, on whichever row holds it.
    openReqsOwned: report.rows.reduce((n, r) => n + r.openReqsOwned, 0),
    openReqIds: report.rows.every(r => r.openReqIds) ? report.rows.flatMap(r => r.openReqIds ?? []) : null,
  };

  // Credited in the recent weeks but quiet in the range: the week-to-week
  // view still lists them, so last week's work never vanishes with the range.
  const listed = new Set(people.map(p => p.key));
  const emptyCells = Object.fromEntries(ATS_MEASURES.map(m => [m, { count: 0, weighted: 0, ids: [] as number[] }])) as Record<AtsMeasure, ProductivityCell>;
  const recentOnly: ProductivityTableRow[] = Object.entries(report.recentRowKinds ?? {})
    .filter(([id]) => !listed.has(id))
    .map(([id, kind]) => ({
      key: id,
      kind,
      userId: id,
      name: nameOf(id),
      nameIsPerson: true,
      hint: userById.get(id)?.team ?? null,
      cells: emptyCells,
      outreach: outreachCellFor(outreach, outreach.personOfUser.get(id) ?? null),
      passThrough: null,
      ...ownedOutsideRows([id]),
    }));
  return { people: [...people, ...juiceboxOnly], residual, total, recentOnly };
}

// ─────────────────────────────────────────────────────────────
// Values and sorting
// ─────────────────────────────────────────────────────────────

export type ProductivityColumn = 'name' | 'openReqs' | 'outreach' | AtsMeasure | 'positive' | 'passThrough';

/**
 * A held measure the data does not record is unknown for everyone, and so is
 * Sourced when no application in the data carries a source credit.
 */
export function measureKnown(report: RecruiterProductivityReport, measure: AtsMeasure): boolean {
  if (measure === 'sourced') return report.notes.sourceCreditRecorded !== false;
  return measure === 'offers' || measure === 'hires' ? true : report.recorded[measure];
}

export const SOURCED_UNKNOWN_REASON = 'Sourced is unknown: no application in this data records who sourced it (a source credit).';

/** Why a measure reads "—" for everyone; null when it is known. */
export function measureUnknownReason(report: RecruiterProductivityReport, measure: AtsMeasure): string | null {
  if (measureKnown(report, measure)) return null;
  return measure === 'sourced' ? SOURCED_UNKNOWN_REASON : (report.unknownNote ?? 'The data records no interviews at this stage.');
}

/** A cell's number in the current mode; null = unknown. */
export function cellValue(row: Pick<ProductivityTableRow, 'cells'>, measure: AtsMeasure, mode: ProductivityMode, known = true): number | null {
  if (!known || !row.cells) return null;
  const cell = row.cells[measure];
  return mode === 'weighted' ? cell.weighted : cell.count;
}

/** Share with a positive reply over the counted weeks; null with nothing to divide. */
export function positiveRate(row: Pick<ProductivityTableRow, 'outreach'>): number | null {
  const { count, interested } = row.outreach;
  if (count === null || interested === null || count <= 0) return null;
  return interested / count;
}

/** Share of matured screens that advanced; null until one has matured. */
export function passThroughRate(pt: PassThrough | null): number | null {
  if (!pt || pt.matured <= 0) return null;
  return pt.advanced / pt.matured;
}

export function columnValue(report: RecruiterProductivityReport, row: ProductivityTableRow, column: ProductivityColumn, mode: ProductivityMode): number | null {
  switch (column) {
    case 'name': return null;
    case 'openReqs': return row.openReqsOwned;
    case 'outreach': return row.outreach.count;
    case 'positive': return positiveRate(row);
    case 'passThrough': return report.maturityDays === null ? null : passThroughRate(row.passThrough);
    default: return cellValue(row, column, mode, measureKnown(report, column));
  }
}

/**
 * The ranking. Unknown ("—") sorts last in both directions; ties break down
 * the funnel (hires, offers, full loops, HM screens, screens, sourced,
 * outreach; each descending), then name (ascending). `nameOf` is the
 * displayed name, so a masked table sorts as it reads.
 */
/** Ties break down the funnel, the furthest stage first. */
const TIE_BREAK_COLUMNS: readonly ProductivityColumn[] = ['hires', 'offers', 'full_loops', 'hm_screens', 'screens', 'sourced', 'outreach'];

export function sortProductivityRows(
  report: RecruiterProductivityReport,
  rows: ProductivityTableRow[],
  column: ProductivityColumn,
  direction: 'asc' | 'desc',
  mode: ProductivityMode,
  nameOf: (row: ProductivityTableRow) => string,
): ProductivityTableRow[] {
  const dir = direction === 'asc' ? 1 : -1;
  const byName = (a: ProductivityTableRow, b: ProductivityTableRow) => nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true });
  return [...rows].sort((a, b) => {
    if (column === 'name') return dir * byName(a, b);
    const av = columnValue(report, a, column, mode);
    const bv = columnValue(report, b, column, mode);
    if (av === null && bv !== null) return 1;
    if (bv === null && av !== null) return -1;
    if (av !== null && bv !== null && av !== bv) return dir * (av - bv);
    for (const tie of TIE_BREAK_COLUMNS) {
      const at = columnValue(report, a, tie, mode) ?? -1;
      const bt = columnValue(report, b, tie, mode) ?? -1;
      if (at !== bt) return bt - at;
    }
    return byName(a, b);
  });
}

// ─────────────────────────────────────────────────────────────
// By week
// ─────────────────────────────────────────────────────────────

export interface ProductivityWeekRow {
  key: string;
  start: number;
  end: number;
  daysInRange: number;
  cells: Record<AtsMeasure, ProductivityCell>;
  passThrough: PassThrough;
  /** The Juicebox week with the same Monday; null when there is none in the window. */
  outreach: OutreachWeekFact | null;
}

/** "2026-09-21": a local date as the Juicebox week key reads it. */
export const localDayKey = (ms: number) => format(new Date(ms), 'yyyy-MM-dd');

/** One row per local Monday week overlapping the range, newest first; outreach joined by Monday date. */
export function productivityWeekRows(report: RecruiterProductivityReport, outreach: OutreachFacts): ProductivityWeekRow[] {
  const outreachByWeek = new Map(outreach.weeks.map(w => [w.weekStart, w]));
  return [...report.weeks]
    .sort((a, b) => b.start - a.start)
    .map(week => ({
      key: String(week.start),
      start: week.start,
      end: week.end,
      daysInRange: week.daysInRange,
      cells: week.cells,
      passThrough: week.screenPassThrough,
      outreach: outreachByWeek.get(localDayKey(week.start)) ?? null,
    }));
}

// ─────────────────────────────────────────────────────────────
// The count under a goal
// ─────────────────────────────────────────────────────────────

/** A goal's covered runs as local YYYY-MM-DD bounds, inclusive. */
const spanBounds = (spans: GoalSpan[]) => spans.map(s => [localDayKey(s.from.getTime()), localDayKey(s.to.getTime())] as const);
const coveredBy = (bounds: ReadonlyArray<readonly [string, string]>, day: string) => bounds.some(([from, to]) => from <= day && day <= to);

/**
 * The team count a goal is compared with: only what is dated on a day the
 * goal covers (`GoalFigure.spans`, local calendar days), so a goal set for
 * part of the range is put against that part alone. A week the goal covers
 * whole counts its whole cell; a week it covers in part counts only the days
 * covered, the same days the goal is prorated over. `whole` is true when that
 * is everything the headline counts (an offer or hire dated after the clock
 * is in the headline and under no goal span).
 */
export function teamCellUnderGoal(report: RecruiterProductivityReport, measure: AtsMeasure, spans: GoalSpan[]): { cell: ProductivityCell; whole: boolean } {
  return cellUnderGoal(report, measure, report.team[measure], spans);
}

/** Any cell (a person's, the team's) narrowed to what is dated inside a goal's spans. */
export function cellUnderGoal(report: RecruiterProductivityReport, measure: AtsMeasure, full: ProductivityCell, spans: GoalSpan[]): { cell: ProductivityCell; whole: boolean } {
  const bounds = spanBounds(spans);
  const held = (HELD_MEASURES as readonly AtsMeasure[]).includes(measure);
  const ids: number[] = [];
  let weighted = 0;
  for (const i of full.ids) {
    const visit = held ? report.visits[i] : undefined;
    const item = held ? undefined : report.items[measure as 'sourced' | 'offers' | 'hires'][i];
    const at = visit ? visit.startedAt : item?.at ?? null;
    if (at === null || !coveredBy(bounds, localDayKey(at))) continue;
    ids.push(i);
    weighted += visit?.weight ?? item?.weight ?? 1;
  }
  return { cell: { count: ids.length, weighted, ids }, whole: ids.length === full.count };
}

/** A person's outreach rows narrowed to the counted weeks a goal covers. */
export function personOutreachUnderGoal(summary: OutreachSummary, rowIds: string[], spans: GoalSpan[]): { contacted: number; rowIds: string[] } {
  const bounds = spanBounds(spans);
  let contacted = 0;
  const kept: string[] = [];
  for (const id of rowIds) {
    const indexed = summary.rowIndex.get(id);
    if (!indexed || indexed.current || !coveredBy(bounds, indexed.row.week_start)) continue;
    contacted += outreachMeasureOf(indexed.row, 'contacted');
    kept.push(id);
  }
  return { contacted, rowIds: kept };
}

/**
 * The team's outreach over the counted weeks a goal covers (the outreach
 * goal is a weekly target × those weeks), with the Juicebox rows behind it.
 * `whole` is true when the goal covers every counted week.
 */
export function outreachUnderGoal(outreach: OutreachFacts, spans: GoalSpan[]): { contacted: number; rowIds: string[]; weeks: string[]; whole: boolean } {
  const bounds = spanBounds(spans);
  const weeks = outreach.countedWeeks.filter(week => coveredBy(bounds, week));
  const byWeek = new Map(outreach.weeks.filter(w => !w.current).map(w => [w.weekStart, w]));
  let contacted = 0;
  const rowIds: string[] = [];
  for (const week of weeks) {
    const fact = byWeek.get(week);
    contacted += fact?.contacted ?? 0;
    rowIds.push(...(fact?.rowIds ?? []));
  }
  return { contacted, rowIds, weeks, whole: weeks.length === outreach.countedWeeks.length };
}
