/**
 * Outreach — the weekly counts a connected sourcing tool (Juicebox) keeps
 * for the team: people put into outreach, their replies so far, and how
 * they were put in (by a person, by an agent a person approved, by an agent
 * with no one approving).
 *
 * One path feeds every screen: services/outreachStore.ts holds what was
 * read per organization (OutreachSnapshot), services/outreachService.ts
 * turns it into an OutreachSummary for a window and the master filters, and
 * hooks/useOutreach.ts serves both. Unknown is never 0: a week PlatoVue has
 * not read, this week (still running), and people still in sequences are
 * said as such, never counted as nothing.
 */
import type { JuiceboxConnection, SourcingActivityRow, SourcingWeekRow } from '../services/juiceboxIntegrationService';

/** How a person was put into outreach ('n/a' rows carry searches and profile views only). */
export type OutreachEnrolledBy = 'recruiter' | 'agent_approved' | 'agent_auto';

/** What the outreach store holds for one organization. */
export interface OutreachSnapshot {
  orgId: string | null;
  /** False when there is no Supabase to read from: nothing is read, nothing is claimed. */
  available: boolean;
  /** The function's status answer; null until it lands. */
  connection: JuiceboxConnection | null;
  connectionError: string | null;
  /** Every stored weekly row; null until the first read lands. */
  rows: SourcingActivityRow[] | null;
  /** The week ledger (migration 092); null while it is not applied, or before the first read. */
  weeks: SourcingWeekRow[] | null;
  rowsError: string | null;
  /** When the status was last checked (ms since epoch). */
  checkedAt: number | null;
  /** When the rows were last read (ms since epoch). */
  loadedAt: number | null;
  /** The connection's last_synced_at when the rows were read: a newer one means read them again. */
  rowsSyncedAt: string | null;
}

export type OutreachStatusKind =
  | 'unavailable'
  | 'loading'
  | 'not_connected'
  | 'disconnected'
  | 'first_sync'
  | 'first_sync_failed'
  | 'reauth_required'
  | 'no_analytics'
  | 'status_unreadable'
  | 'rows_unreadable'
  | 'ready';

export interface OutreachStatus {
  kind: OutreachStatusKind;
  lastSyncedAt: Date | null;
  reauthDueAt: Date | null;
  /** The next sign-in falls due within the warning window (or has passed). */
  reauthSoon: boolean;
  /** A sync holds the connection now. */
  syncing: boolean;
  /** A sync started and was held past its lease: it stopped before it finished. */
  stalled: boolean;
  /** Why something could not be read or did not finish, in the words it came with. */
  error: string | null;
}

/** The weeks a screen asks about: the master date range, or the last few complete weeks. */
export type OutreachWindow =
  | { kind: 'range'; dateRange: { startDate: Date; endDate: Date } }
  | { kind: 'recent'; count: number };

export interface OutreachCounts {
  /** Put into outreach. */
  contacted: number;
  /** Replied so far. */
  replied: number;
  /** Positive replies so far (Juicebox tagged the thread positive). */
  interested: number;
  /** Replies in scheduling so far. */
  scheduling: number;
  meetingsBooked: number;
  /** Still in sequences: their replies are not in yet. */
  stillRunning: number;
  /** Put into outreach, by how. */
  byEnrolledBy: Record<OutreachEnrolledBy, number>;
  searches: number;
  profilesViewed: number;
  exported: number;
  /** The stored rows these counts add up from (keys of OutreachSummary.rowIndex). */
  rowIds: string[];
}

export interface OutreachWeek {
  /** YYYY-MM-DD, the Monday (UTC). */
  weekStart: string;
  /** 'not_synced' is unknown, never zero. */
  state: 'synced' | 'not_synced';
  /** This week, still running: never added to totals. */
  current: boolean;
  /** A read of this week hit Juicebox's 100-row cap. */
  truncated: boolean;
  /** Null when the week is not synced. */
  counts: OutreachCounts | null;
}

export type OutreachPersonKind = 'matched' | 'not_matched' | 'no_owner';

export interface OutreachPerson {
  /** 'person:<email>' for a PlatoVue person, 'jb:<juicebox id>' for an unmatched Juicebox user, 'none' for no owner. */
  key: string;
  kind: OutreachPersonKind;
  /** The PlatoVue name, or the name Juicebox sent for an unmatched user. Mask before rendering. */
  name: string | null;
  /** What to show when there is no name ('Juicebox user …a1b2', 'No owner recorded'). */
  fallbackLabel: string;
  /** Every PlatoVue user id with this email (a recruiter and a hiring-manager record of one person). */
  userIds: string[];
  /** An active record first, then the Recruiter-role one, then the lowest id: the id other lists, Ask and the Productivity row label this person by. */
  primaryUserId: string | null;
  /** Every one of the person's PlatoVue records is departed (disabled in the ATS). */
  departed: boolean;
  /** Why an unmatched Juicebox user has no PlatoVue person. */
  why: 'no_email' | 'not_in_platovue' | null;
  /** The email the match was made on (never rendered except to admins, masked). */
  email: string | null;
  /** The newest week with outreach in the window, or null. */
  lastActiveWeek: string | null;
  totals: OutreachCounts;
}

/** One stored row in the summary's scope, with what the drawer needs to say about it. */
export interface OutreachIndexedRow {
  id: string;
  row: SourcingActivityRow;
  personKey: string;
  /** Who the row belongs to, as the drawer names them. */
  person: Pick<OutreachPerson, 'kind' | 'name' | 'fallbackLabel' | 'why' | 'departed'>;
  /** The row is this week's, so far. */
  current: boolean;
  /** The row's week hit Juicebox's 100-row cap. */
  truncated: boolean;
  /** When Juicebox's counts for the row were read: its week's ledger synced_at or, with no ledger row, its own. */
  readAt: Date | null;
}

export interface OutreachScope {
  /** The master filters that narrow outreach ('Date range', 'Recruiters'). */
  narrowedBy: string[];
  /** Active master filters outreach cannot follow, because it has no role. */
  notNarrowedBy: string[];
  /** Outreach the Recruiters filter leaves out because no PlatoVue person owns it; null when that filter is off. */
  leftOut: OutreachCounts | null;
}

export interface OutreachCoverage {
  /** The earliest week read, or null. */
  firstWeek: string | null;
  /** The latest week read, or null. */
  syncedThrough: string | null;
  /** Complete weeks in the window that are not synced. */
  notSyncedWeeks: number;
  /** Of those, the ones before the history starts. */
  notSyncedBeforeHistory: number;
  /** Complete weeks in the window whose read hit Juicebox's 100-row cap. */
  truncatedWeeks: number;
  /** The week ledger is there; without it, synced weeks are inferred from the rows. */
  ledger: boolean;
}

export interface OutreachSummary {
  status: OutreachStatus;
  window: OutreachWindow;
  /** Complete weeks in the window, oldest first. */
  weeks: OutreachWeek[];
  /** This week, so far, kept apart; null when the window does not reach it. */
  currentWeek: OutreachWeek | null;
  /** Over the complete synced weeks; null when none is synced. */
  totals: OutreachCounts | null;
  /**
   * The same number of complete weeks just before; null unless every week on
   * both sides is complete (outreachWeekCompleteness): never a change against
   * a count that is only a floor.
   */
  prior: OutreachCounts | null;
  /** Why the window is not compared with the weeks before: the first week, on either side, that is not complete. Null when compared or there is no week to compare. */
  comparisonGap: OutreachComparisonGap | null;
  /** Everyone with outreach in the window, matched people first; adds up to totals. */
  people: OutreachPerson[];
  coverage: OutreachCoverage;
  scope: OutreachScope;
  /** Every stored row in scope (the window's weeks, this week included), by id. */
  rowIndex: Map<string, OutreachIndexedRow>;
  /** When Juicebox's counts were read (the last sync), or null. */
  asOf: Date | null;
  /**
   * The shown week read longest ago, when it was not read by the last sync:
   * its replies and meetings are as of that read, not asOf. Null when every
   * shown week was read by the last sync.
   */
  oldestRead: { weekStart: string; at: Date } | null;
  /** When each shown week with counts was last read (its ledger row, else its rows). */
  weekReadAt: Map<string, Date>;
}

/**
 * Whether a week's counts are whole, the one rule every outreach comparison
 * uses: 'complete' (synced, under Juicebox's 100-row limit, and read after
 * it ended), 'not_synced' (never read: unknown), 'truncated' (a read passed
 * the 100-row limit: its count is a floor) or 'not_final' (read only while
 * it ran: its count is as far as it had got).
 */
export type OutreachWeekCompleteness = 'complete' | 'not_synced' | 'truncated' | 'not_final';

export interface OutreachComparisonGap {
  /** 'window': a week of the window itself; 'prior': one of the weeks just before. */
  side: 'window' | 'prior';
  weekStart: string;
  reason: Exclude<OutreachWeekCompleteness, 'complete'>;
}

/** Which count a drill-down adds up. */
export type OutreachMeasure = 'contacted' | 'replied' | 'interested' | 'scheduling' | 'stillRunning';
