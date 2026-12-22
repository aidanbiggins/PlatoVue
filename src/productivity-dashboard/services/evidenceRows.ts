/**
 * evidenceRows — build the rows the shared evidence drawer shows.
 *
 * One builder, so every screen's drill-down carries the same columns and the
 * same masking and ATS-link rules: the candidate's ATS name (masked by the
 * drawer) or a truthful id label, the requisition, the recruiter the outcome
 * is attributed to, the hiring manager, the stage, the date that put the row
 * in the count, the source channel, and the ATS's reason when the count is
 * about one.
 *
 * Outreach from a connected tool (Juicebox) has no candidate rows; its
 * drill-downs list the tool's stored weekly rows (`outreachEvidence`), and
 * the measure column adds up to the number on the screen.
 */

import { format } from 'date-fns';
import type { Candidate, Requisition, User } from '../types/entities';
import type { EvidenceAction, EvidenceMeasure, EvidenceRef, EvidenceRequest, EvidenceRow, EvidenceSectionSpec, EvidenceShape, OutreachEvidenceRow, UsageEventEvidenceRow } from '../types/evidence';
import type { OutreachEnrolledBy, OutreachIndexedRow, OutreachMeasure, OutreachSummary } from '../types/outreach';
import { getCandidateRecruiterId, getNormalizedSource } from './enrichment/selectors';
import {
  OUTREACH_LABELS,
  OUTREACH_MEASURE_LABEL,
  OUTREACH_MEASURE_PHRASE,
  asOfLabel,
  outreachCopy,
  outreachMeasureOf,
  readBeforeLastSync,
  weekLabel,
} from './outreachService';

export interface EvidenceLookup {
  reqById: Map<string, Requisition>;
  userNameById: Map<string, string>;
}

export interface RequisitionSectionOptions {
  /** Header of a per-requisition figure ("Days open"); requires `measureOf`. */
  measureHeader?: string;
  /** The figure the count was read from, per requisition (its days open, its days with no activity). */
  measureOf?: (requisition: Requisition | undefined, reqId: string) => EvidenceMeasure;
  /** More figures per requisition, each its own column after the measure (EvidenceSectionSpec.extraMeasures). */
  extraMeasures?: Array<{ key: string; header: string; of: (requisition: Requisition | undefined, reqId: string) => EvidenceMeasure }>;
  initialSort?: EvidenceSectionSpec['initialSort'];
  tieBreak?: EvidenceSectionSpec['tieBreak'];
}

export function requisitionEvidenceSection(
  key: string,
  label: string,
  reqIds: string[],
  lookup: EvidenceLookup,
  rows: EvidenceRow[],
  options: RequisitionSectionOptions = {},
): EvidenceSectionSpec {
  const ids = new Set(reqIds);
  const { measureHeader, measureOf, extraMeasures, initialSort, tieBreak } = options;
  const extras = extraMeasures?.length ? extraMeasures : null;
  return {
    key, label, dateHeader: 'Date', shape: 'reqSummary', countHeader: 'Candidate records',
    ...(measureHeader && measureOf ? { measureHeader } : {}),
    ...(extras ? { extraMeasures: extras.map(({ key: k, header }) => ({ key: k, header })) } : {}),
    ...(initialSort ? { initialSort } : {}),
    ...(tieBreak ? { tieBreak } : {}),
    rows: rows.filter(row => ids.has(row.reqId)),
    requisitions: [...ids].map(reqId => {
      const requisition = lookup.reqById.get(reqId);
      return {
        reqId, reqNumber: requisition?.req_number ?? null, reqTitle: requisition?.req_title ?? null,
        ...(measureHeader && measureOf ? { measure: measureOf(requisition, reqId) } : {}),
        ...(extras ? { extra: Object.fromEntries(extras.map(x => [x.key, x.of(requisition, reqId)])) } : {}),
      };
    }),
  };
}

/** Index the store once per screen; pass the result to `evidenceRowOf`. */
export function evidenceLookup(requisitions: Requisition[] | undefined, users: User[] | undefined): EvidenceLookup {
  // Tolerate a store that is still loading (or a partial test fixture): an
  // empty lookup yields rows with no names, never a crash.
  return {
    reqById: new Map((requisitions ?? []).map(r => [r.req_id, r])),
    userNameById: new Map((users ?? []).map(u => [u.user_id, u.name])),
  };
}

export interface EvidenceRowOptions {
  /** The timestamp that put this candidate in the count. Omit when the count is not dated. */
  at?: Date | null;
  /** Override the stage column (the count's stage rather than the candidate's current stage). */
  stage?: string | null;
  /** Override the reason column; defaults to the candidate's ATS rejection reason. */
  reason?: string | null;
}

export function evidenceRowOf(c: Candidate, lookup: EvidenceLookup, options: EvidenceRowOptions = {}): EvidenceRow {
  const req = lookup.reqById.get(c.req_id);
  const recruiterId = req ? getCandidateRecruiterId(c, req) : (c.attributed_recruiter_id ?? c.credited_to_id ?? null);
  return {
    candidateId: c.candidate_id,
    atsCandidateId: c.ats_candidate_id ?? null,
    reqId: c.req_id,
    reqNumber: req?.req_number ?? null,
    reqTitle: req?.req_title ?? null,
    currentStage: options.stage !== undefined ? options.stage : (c.current_stage ?? null),
    reason: options.reason !== undefined ? options.reason : (c.rejection_reason ?? null),
    at: options.at ?? null,
    // The channel the ATS recorded, normalised. `getNormalizedSource` answers
    // 'Unknown' when the record carries none — it never guesses a channel.
    source: getNormalizedSource(c) || null,
    recruiterName: recruiterId ? (lookup.userNameById.get(recruiterId) ?? null) : null,
    hiringManagerName: req?.hiring_manager_id ? (lookup.userNameById.get(req.hiring_manager_id) ?? null) : null,
  };
}

/** Rows for a set of candidate ids, in the order given; ids with no row are skipped, never invented. */
export function evidenceRowsForIds(
  ids: Iterable<string>,
  candidateById: Map<string, Candidate>,
  lookup: EvidenceLookup,
  at?: (c: Candidate) => Date | null,
  options: Omit<EvidenceRowOptions, 'at'> = {}
): EvidenceRow[] {
  const rows: EvidenceRow[] = [];
  for (const id of ids) {
    const c = candidateById.get(id);
    if (!c) continue;
    rows.push(evidenceRowOf(c, lookup, { ...options, at: at ? at(c) : null }));
  }
  return rows;
}

/**
 * Rows for refs a service left beside its count (candidate + the timestamp
 * that put them there), in the order given. A ref's own `stage` / `reason`
 * override `options`; refs whose candidate is not in the store are skipped,
 * never invented.
 */
export function evidenceRowsForRefs(
  refs: Iterable<EvidenceRef>,
  candidateById: Map<string, Candidate>,
  lookup: EvidenceLookup,
  options: Omit<EvidenceRowOptions, 'at'> = {}
): EvidenceRow[] {
  const rows: EvidenceRow[] = [];
  for (const ref of refs) {
    const c = candidateById.get(ref.candidateId);
    if (!c) continue;
    rows.push(evidenceRowOf(c, lookup, {
      ...options,
      ...(ref.stage !== undefined ? { stage: ref.stage } : {}),
      ...(ref.reason !== undefined ? { reason: ref.reason } : {}),
      at: ref.at,
    }));
  }
  return rows;
}

/** What a reschedule row reads from the reschedule report (services/rescheduleReportService RescheduleItem). */
export interface RescheduleEvidenceSource {
  candidateId: string;
  atsCandidateId: string | null;
  reqId: string;
  reqNumber: string | null;
  reqTitle: string | null;
  recruiterName: string | null;
  hiringManagerName: string | null;
  stageLabel: string;
  kit: string | null;
  startedAt: Date;
  endedAt: Date | null;
  statusLabel: string;
  scheduledByName: string | null;
  interviewers: Array<{ name: string | null }>;
  moves: number;
  rebooked: boolean;
  originalStartedAt: Date | null;
  afterDecline: boolean | null;
}

/** One interview in a reschedule count: the candidate, the role, the step, when it is now and was first, the moves and who scheduled it. */
export function rescheduleEvidenceRow(item: RescheduleEvidenceSource): EvidenceRow {
  return {
    candidateId: item.candidateId,
    atsCandidateId: item.atsCandidateId,
    reqId: item.reqId,
    reqNumber: item.reqNumber,
    reqTitle: item.reqTitle,
    currentStage: item.stageLabel,
    reason: null,
    at: item.startedAt,
    recruiterName: item.recruiterName,
    hiringManagerName: item.hiringManagerName,
    interview: {
      stage: item.stageLabel,
      kits: item.kit ? [item.kit] : [],
      interviewers: item.interviewers.map(p => p.name),
      endsAt: item.endedAt,
      days: [{ startedAt: item.startedAt, endedAt: item.endedAt }],
      status: item.statusLabel,
      scheduledBy: item.scheduledByName,
      reschedule: {
        moves: item.moves,
        rebooked: item.rebooked,
        originalStartedAt: item.originalStartedAt,
        afterDecline: item.afterDecline,
      },
    },
  };
}

export interface ScorecardEvidenceSource {
  candidateId: string;
  atsCandidateId: string | null;
  reqId: string;
  reqNumber: string | null;
  reqTitle: string | null;
  recruiterName: string | null;
  hiringManagerName: string | null;
  /** The interview the scorecard answers. */
  stageLabel: string;
  kit: string | null;
  startedAt: Date;
  endedAt: Date | null;
  statusLabel: string;
  /** The scorecard: who filed it, when, and the recommendation recorded (null when none was). */
  interviewerName: string | null;
  submittedAt: Date;
  recommendation: string | null;
  /** The date the row is listed under when the count is not dated by filing (a recorded sitting lists the day the card names). Defaults to `submittedAt`. */
  at?: Date;
  /** The interview's start is a day, not a time (recorded by scorecard only): the drawer prints no clock. */
  dateOnly?: boolean;
}

/** One filed scorecard in a scorecard count: the candidate, the interview it answers, who filed it, when, and their recommendation. */
export function scorecardEvidenceRow(item: ScorecardEvidenceSource): EvidenceRow {
  return {
    candidateId: item.candidateId,
    atsCandidateId: item.atsCandidateId,
    reqId: item.reqId,
    reqNumber: item.reqNumber,
    reqTitle: item.reqTitle,
    currentStage: item.stageLabel,
    reason: null,
    at: item.at ?? item.submittedAt,
    recruiterName: item.recruiterName,
    hiringManagerName: item.hiringManagerName,
    interview: {
      stage: item.stageLabel,
      kits: item.kit ? [item.kit] : [],
      interviewers: [item.interviewerName],
      endsAt: item.endedAt,
      days: [{ startedAt: item.startedAt, endedAt: item.endedAt }],
      status: item.statusLabel,
      ...(item.dateOnly ? { dateOnly: true } : {}),
    },
    scorecard: { interviewer: item.interviewerName, recommendation: item.recommendation },
  };
}

// ---- Rebalance moves: the decisions behind a follow-through count ----------------

/** One accepted rebalance move, as a follow-through count lists it. Mask the names before passing them. */
export interface RebalanceMoveEvidenceSource {
  reqId: string;
  /** The title the move was decided under; shown when the req is no longer in the store. */
  reqTitle: string | null;
  from: string;
  to: string;
  /** Who owns the follow-through, as typed on the move; null when no one is set. */
  owner: string | null;
  /** The due date set on the move (YYYY-MM-DD); null when none is. */
  dueDate: string | null;
}

/**
 * A follow-through count's section: one requisition per accepted move, in
 * the order given (a req moved twice is listed twice), so the section's count
 * is the number on the screen. Each carries the move, its owner and its due
 * date, soonest due first; `rows` are the candidates still in play on those
 * reqs, for context.
 */
export function rebalanceMoveEvidenceSection(
  key: string,
  label: string,
  moves: RebalanceMoveEvidenceSource[],
  lookup: EvidenceLookup,
  rows: EvidenceRow[],
): EvidenceSectionSpec {
  return {
    key, label, dateHeader: 'Date', shape: 'reqSummary', countHeader: 'Candidates in play',
    extraMeasures: [{ key: 'move', header: 'Move' }, { key: 'owner', header: 'Owner' }, { key: 'due', header: 'Due' }],
    initialSort: { column: 'due', direction: 'asc' },
    rows,
    requisitions: moves.map(move => {
      const requisition = lookup.reqById.get(move.reqId);
      // A calendar day, read at noon so no reader's clock moves it.
      const parsed = move.dueDate ? new Date(`${move.dueDate}T12:00:00`) : null;
      const due = parsed && Number.isFinite(parsed.getTime()) ? parsed : null;
      return {
        reqId: move.reqId,
        reqNumber: requisition?.req_number ?? null,
        reqTitle: requisition?.req_title ?? move.reqTitle,
        extra: {
          move: { value: null, text: `${move.from} → ${move.to}` },
          owner: { value: null, text: move.owner ?? 'Not set' },
          due: due ? { value: due.getTime(), text: format(due, 'MMM d, yyyy') } : { value: null, text: 'Not set' },
        },
      };
    }),
  };
}

/** One section, the common case. */
export function evidenceSection(key: string, label: string, rows: EvidenceRow[], dateHeader = 'Date', shape: EvidenceShape = 'people'): EvidenceSectionSpec {
  return { key, label, dateHeader, shape, rows };
}

// ---- Product events: an organization's own usage (staff readouts) -----------------

/** A product event as a staff readout returns it: its fixed codes only, never free text. */
export interface UsageEventSource {
  id: string;
  type: string;
  at: Date;
  codes: Record<string, string | number | boolean>;
}

/**
 * One section of product events (shape 'usageEvent'): exactly the events a
 * readout counted, so the section's count is the number on the screen.
 * `labelOf` names an event type as the screen does.
 */
export function usageEventSection(key: string, label: string, events: UsageEventSource[], labelOf: (type: string) => string): EvidenceSectionSpec {
  const usageEvents: UsageEventEvidenceRow[] = events.map(event => ({
    id: event.id,
    at: event.at,
    label: labelOf(event.type),
    codes: Object.entries(event.codes).map(([code, value]) => ({ key: code, value: String(value) })),
  }));
  return { key, label, dateHeader: 'Recorded', shape: 'usageEvent', rows: [], usageEvents };
}

// ---- Outreach: a connected tool's weekly rows -------------------------------------

export interface OutreachRowFilter {
  /** One person (OutreachPerson.key). */
  personKey?: string;
  /** One way of being put into outreach. */
  enrolledBy?: OutreachEnrolledBy;
}

function outreachEvidenceRowOf(indexed: OutreachIndexedRow, value: number, asOf: Date | null): OutreachEvidenceRow {
  const { row, person } = indexed;
  const enrolledBy = row.enrolled_by as OutreachEnrolledBy;
  return {
    id: indexed.id,
    weekStart: row.week_start,
    weekNote: indexed.current ? 'This week so far' : indexed.truncated ? 'May be incomplete' : null,
    readNote: indexed.readAt && readBeforeLastSync(asOf, indexed.readAt) ? `As of ${asOfLabel(indexed.readAt)}` : null,
    person: person.kind === 'no_owner' ? null : person.name,
    personLabel: person.fallbackLabel,
    personNote: person.kind === 'not_matched' && person.why
      ? OUTREACH_LABELS.why[person.why]
      : person.departed ? OUTREACH_LABELS.departed
      // Juicebox credits an agent's unapproved lead to the owner of the agent's project.
      : enrolledBy === 'agent_auto' && person.kind === 'matched' ? 'Owns the agent\'s project' : null,
    enrolledBy: OUTREACH_LABELS.enrolledBy[enrolledBy] ?? enrolledBy,
    value,
    contacted: row.contacted,
    replied: row.replied,
    interested: row.interested,
    stillRunning: row.still_running,
  };
}

/**
 * One outreach section: the stored rows behind a count, read from the
 * summary's index with the predicate that produced the count (the ids it
 * counted, narrowed to a person or a way of enrolling), keeping every row
 * that adds to the measure. `total` is their sum, which is the number shown.
 */
export function outreachEvidenceSection(
  key: string,
  label: string,
  rowIds: string[],
  summary: OutreachSummary,
  measure: OutreachMeasure,
  filter: OutreachRowFilter = {},
): EvidenceSectionSpec {
  const rows: OutreachEvidenceRow[] = [];
  let total = 0;
  for (const id of rowIds) {
    const indexed = summary.rowIndex.get(id);
    if (!indexed) continue;
    if (filter.personKey && indexed.personKey !== filter.personKey) continue;
    if (filter.enrolledBy && indexed.row.enrolled_by !== filter.enrolledBy) continue;
    const value = outreachMeasureOf(indexed.row, measure);
    if (value <= 0) continue;
    total += value;
    rows.push(outreachEvidenceRowOf(indexed, value, summary.asOf));
  }
  return {
    key, label, dateHeader: 'Week of', shape: 'outreach', rows: [],
    outreach: { measure, measureLabel: OUTREACH_MEASURE_LABEL[measure], total, rows },
  };
}

export interface OutreachEvidenceOptions extends OutreachRowFilter {
  measure: OutreachMeasure;
  /** One week (a complete week, or this week so far); by default the window's complete weeks. */
  weekStart?: string;
  /** The number's name as it reads on the screen. Mask a person's name before passing it. */
  title: string;
  actions?: EvidenceAction[];
}

const OUTREACH_EVIDENCE_NOTE = 'Each row is one person\'s Juicebox week as Juicebox counted it at that week\'s last read. The people behind these counts stay in Juicebox.';

/**
 * ", as of Sep 28, 2:17 PM", worded as the footer is (outreachCopy.footer):
 * each week is as of its own read. One week: that week's read, when the last
 * sync did not read it. The window: the shown week read longest ago
 * (summary.oldestRead), whether or not its rows add to the measure, so a
 * stale week with no replies yet is named as the footer names it. Empty with
 * no sync.
 */
export function outreachRowsAsOf(summary: OutreachSummary, weekStart?: string): string {
  if (!summary.asOf) return '';
  let older: { weekStart: string; at: Date } | null = null;
  if (weekStart) {
    const at = summary.weekReadAt.get(weekStart) ?? null;
    if (at && readBeforeLastSync(summary.asOf, at)) older = { weekStart, at };
  } else {
    older = summary.oldestRead;
  }
  return `, as of ${asOfLabel(summary.asOf)}${older ? `; ${outreachCopy.olderRead(older)}` : ''}`;
}

/**
 * The drawer request behind an outreach number: a tile, a table row, a
 * week's bar. A week that was never synced opens no rows and says so; it is
 * unknown, not zero.
 */
export function outreachEvidence(summary: OutreachSummary, options: OutreachEvidenceOptions): EvidenceRequest {
  const { measure, weekStart, personKey, enrolledBy, title, actions } = options;
  const week = weekStart
    ? summary.weeks.find(w => w.weekStart === weekStart) ?? (summary.currentWeek?.weekStart === weekStart ? summary.currentWeek : null)
    : null;
  const rowIds = weekStart ? (week?.counts?.rowIds ?? []) : (summary.totals?.rowIds ?? []);
  const label = enrolledBy === 'agent_auto' && measure === 'contacted' ? OUTREACH_LABELS.agentAuto : OUTREACH_MEASURE_LABEL[measure];
  const section = outreachEvidenceSection('outreach', label, rowIds, summary, measure, { personKey, enrolledBy });
  const total = section.outreach!.total;
  const phrase = enrolledBy === 'agent_auto' && measure === 'contacted'
    ? 'put into outreach by agents with no one approving'
    : enrolledBy ? `${OUTREACH_MEASURE_PHRASE[measure]} (${OUTREACH_LABELS.enrolledBy[enrolledBy].toLowerCase()})` : OUTREACH_MEASURE_PHRASE[measure];
  // "weeks of Aug 31 – Sep 21 (UTC)", "week of Sep 21 (UTC)", "week of Sep 28 so far (UTC)".
  const span = weekStart
    ? `week of ${weekLabel(weekStart)}${week?.current ? ' so far' : ''} (UTC)`
    : outreachCopy.period(summary);
  const asOf = outreachRowsAsOf(summary, weekStart);
  const unsynced = weekStart ? !week?.counts : !summary.totals;
  const description = unsynced
    ? `Nothing is synced from Juicebox for ${span ? `the ${span}` : 'this range'}, so there are no rows to show. The count is unknown, not zero.`
    : `Juicebox weekly rows that add up to ${total.toLocaleString()} ${phrase}, ${span}${asOf}.`;
  return {
    title,
    subtitle: 'Juicebox',
    description,
    sections: unsynced ? [] : [section],
    note: OUTREACH_EVIDENCE_NOTE,
    actions,
  };
}
