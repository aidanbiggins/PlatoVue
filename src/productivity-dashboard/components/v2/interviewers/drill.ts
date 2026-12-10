/**
 * What a click on the interviewer load screen opens: the ledger rows behind
 * a tile or line, a list of people, or this week's breaks.
 */
import { isEstimatedLength, type HostedSittingRow, type InterviewLedgerRow, type InterviewerLength, type InterviewerRow } from '../../../services/interviewerLoadService';
import { CALENDAR_STAGE_LABEL, HOSTED_SITTING_LABEL } from '../../../services/interviewCalendarService';
import type { EvidenceRequest, EvidenceRow } from '../../../types/evidence';

export type LedgerEmphasis = 'hours' | 'scorecards' | 'latency' | 'booked';

export type Drill =
  | {
      kind: 'ledger';
      title: string;
      description?: string;
      rows: InterviewLedgerRow[];
      /** When set, the scorecard column shows this person's card, not the panel's. */
      interviewerId?: string;
      emphasis?: LedgerEmphasis;
    }
  | { kind: 'people'; title: string; description?: string; rows: InterviewerRow[] }
  | { kind: 'breaks'; title: string; description?: string };

const dayMs = 86400000;

export const inRange = (d: Date, start: Date, end: Date) => d >= start && d <= end;
export const endOf = (r: InterviewLedgerRow) => r.endedAt ?? r.startedAt;

/** Completed rows whose end falls in the report's date range. */
export function periodRows(ledger: InterviewLedgerRow[], period: { start: Date; end: Date }): InterviewLedgerRow[] {
  return ledger.filter(r => r.status === 'completed' && inRange(endOf(r), period.start, period.end));
}

/** Completed rows in the last `days` days, ending now. */
export function trailingRows(ledger: InterviewLedgerRow[], days: number, now: Date): InterviewLedgerRow[] {
  const start = new Date(now.getTime() - days * dayMs);
  return ledger.filter(r => r.status === 'completed' && inRange(endOf(r), start, now));
}

/** Booked rows starting within `days` days of now. */
export function bookedRows(ledger: InterviewLedgerRow[], days: number, now: Date): InterviewLedgerRow[] {
  const end = new Date(now.getTime() + days * dayMs);
  return ledger.filter(r => r.status === 'upcoming' && r.startedAt > now && r.startedAt <= end);
}

export const forInterviewer = (rows: InterviewLedgerRow[], id: string) => rows.filter(r => r.interviewerIds.includes(id));

/**
 * The rows a scorecard figure (owed, submitted, latency, recommendations)
 * was measured from: an interview recorded by scorecard alone owes no card,
 * so it is behind none of those numbers and opens from none of them.
 */
export const owedRows = (rows: InterviewLedgerRow[]) => rows.filter(r => !r.recordedByScorecard);

/** The person's scorecard on a row, when they sat it. */
export function cardFor(row: InterviewLedgerRow, interviewerId: string | undefined) {
  if (!interviewerId) return null;
  return row.scorecards.find(c => c.interviewerId === interviewerId) ?? null;
}

/** The person's length on a row (the hours figures' rule: slot, else a median estimate, else unknown). */
export function lengthFor(row: InterviewLedgerRow, interviewerId: string): InterviewerLength | null {
  return row.lengths.find(l => l.interviewerId === interviewerId) ?? null;
}

/**
 * A row's length for the drawer: one person's (interviewerId set) or the
 * panel's interviewer-minutes summed. Null minutes when nothing on it has a
 * known length; `estimated` when any part of it is an estimate.
 */
export function rowLength(row: InterviewLedgerRow, interviewerId?: string): { minutes: number | null; estimated: boolean; unknown: number } {
  const ls = interviewerId === undefined ? row.lengths : [lengthFor(row, interviewerId)].filter((l): l is InterviewerLength => !!l);
  let minutes: number | null = null;
  let estimated = false;
  let unknown = 0;
  for (const l of ls) {
    if (l.minutes === null) { unknown++; continue; }
    minutes = (minutes ?? 0) + l.minutes;
    if (isEstimatedLength(l)) estimated = true;
  }
  return { minutes, estimated, unknown };
}

/**
 * Header totals for a ledger drill. Team drills count panel interviewer-hours
 * (each panelist's length, summed) and every panel scorecard. A person's
 * drill (interviewerId set) matches the tile that opened it: that person's
 * lengths, and only the cards that person owes on held interviews they sat.
 * panelHours is the panel figure in both modes. Hours include estimated
 * lengths (hoursEstimated of them); an unknown length is counted in
 * `unknown`, never as 0 h. An interview recorded by scorecard alone owes no
 * card in either mode.
 */
export function ledgerTotals(rows: InterviewLedgerRow[], interviewerId?: string) {
  let minutes = 0;
  let estimatedMinutes = 0;
  let known = 0;
  let unknown = 0;
  let panelMinutes = 0;
  let panelUnknown = 0;
  let owed = 0;
  let submitted = 0;
  for (const r of rows) {
    for (const l of r.lengths) if (l.minutes !== null) panelMinutes += l.minutes; else panelUnknown++;
    const ls = interviewerId === undefined ? r.lengths : [lengthFor(r, interviewerId)].filter((l): l is InterviewerLength => !!l);
    for (const l of ls) {
      if (l.minutes === null) { unknown++; continue; }
      known++;
      minutes += l.minutes;
      if (isEstimatedLength(l)) estimatedMinutes += l.minutes;
    }
    if (interviewerId === undefined) {
      if (r.recordedByScorecard) continue;
      owed += r.scorecards.length;
      submitted += r.scorecards.filter(c => c.submittedAt).length;
      continue;
    }
    if (r.status === 'completed' && !r.recordedByScorecard && r.interviewerIds.includes(interviewerId)) {
      owed += 1;
      if (cardFor(r, interviewerId)?.submittedAt) submitted += 1;
    }
  }
  const round = (m: number) => Math.round((m / 60) * 10) / 10;
  return {
    interviews: rows.length,
    hours: round(minutes),
    /** The part of `hours` that is estimated. */
    hoursEstimated: round(estimatedMinutes),
    /** Lengths behind `hours` that are known (booked or estimated). */
    hoursKnown: known,
    /** Lengths that are unknown: counted here, left out of `hours`. */
    hoursUnknown: unknown,
    owed,
    submitted,
    panelHours: round(panelMinutes),
    /** Panel lengths that are known, and unknown (left out of panelHours). */
    panelKnown: rows.reduce((n, r) => n + r.lengths.length, 0) - panelUnknown,
    panelUnknown,
  };
}

/**
 * The hosted sittings (a lunch, a meet and greet, a walk-out) behind a
 * Hosted count, as the shared evidence drawer lists interviews: the
 * candidate, the role, the day, the step and who covered it. `rows` are the
 * count's own rows (HostedSittingRow, already narrowed to the window and the
 * person), so the section's length is the number clicked.
 */
export function hostedEvidenceRequest(title: string, description: string, rows: HostedSittingRow[]): EvidenceRequest {
  const rowOf = (r: HostedSittingRow): EvidenceRow => ({
    candidateId: r.candidateId,
    atsCandidateId: r.atsCandidateId,
    reqId: r.reqId,
    reqNumber: r.reqNumber,
    reqTitle: r.reqTitle,
    currentStage: CALENDAR_STAGE_LABEL[r.stage],
    reason: null,
    at: r.startedAt,
    recruiterName: r.recruiterName,
    hiringManagerName: r.hiringManagerName,
    interview: {
      stage: CALENDAR_STAGE_LABEL[r.stage],
      kits: r.kit ? [r.kit] : [],
      interviewers: r.interviewerNames,
      endsAt: r.endedAt,
      days: [{ startedAt: r.startedAt, endedAt: r.endedAt }],
      status: HOSTED_SITTING_LABEL,
    },
  });
  return { title, description, sections: [{ key: 'hosted', label: 'Hosted', dateHeader: 'Held', shape: 'interview', rows: rows.map(rowOf) }] };
}

/** One person's hosted sittings in a window: the rows their Hosted count read. */
export const hostedFor = (rows: HostedSittingRow[], interviewerId: string, start: Date, end: Date) =>
  rows.filter(r => r.interviewerIds.includes(interviewerId) && inRange(r.at, start, end));
