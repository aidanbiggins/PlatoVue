/**
 * Outreach by company: Juicebox outreach over a window, by the company on
 * each person's shortlist profile (migration 124), for the Sourcers page,
 * Ask PlatoVue and the Claude connector.
 *
 * The rules, which every reader of these numbers keeps:
 *   - Companies are named exactly as Juicebox spells them. "Soylent" and
 *     "Soylent Systems" are two lines; a search adds together every name
 *     containing a term (any case), and says which names it added.
 *   - "Put into outreach" counts enrollments, as everywhere else in the
 *     app: one person put into two sequences counts twice.
 *   - Only the window's complete weeks are counted, as the outreach totals
 *     are. A week the company pass has not read is unknown, never 0, and a
 *     share is taken only over the weeks read, against all companies in
 *     the same weeks and scope.
 *   - The master Recruiters filter narrows the rows exactly as it narrows
 *     outreach (matchOutreachPeople, by email). Other master filters cannot
 *     narrow outreach and are named, as outreach names them.
 *   - The company is the person's company when they were shortlisted.
 *     Past employers are not in Juicebox's analytics.
 */
import type { User } from '../types/entities';
import type { EvidenceRequest, EvidenceSectionSpec, OutreachEvidenceRow } from '../types/evidence';
import type { MetricFilters } from '../types/metrics';
import type { OutreachEnrolledBy, OutreachWindow } from '../types/outreach';
import type { SourcingActivityRow } from './juiceboxIntegrationService';
import { OUTREACH_LABELS, asOfLabel, matchOutreachPeople, outreachFilterScope, outreachWindowWeeks, weeksSpanLabel, type OutreachPeopleMatch } from './outreachService';

/** A stored row of sourcing_outreach_company_weekly. */
export interface CompanyOutreachRow {
  week_start: string;
  company: string;
  recruiter_key: string;
  recruiter_email: string | null;
  recruiter_name: string | null;
  enrolled_by: string;
  contacted: number;
  replied: number;
  interested: number;
  scheduling: number;
  question: number;
  not_interested: number;
  meetings_booked: number;
  no_reply: number;
  still_running: number;
  bounced: number;
  cancelled: number;
  synced_at: string;
}

/** A row of sourcing_outreach_company_weeks: a company week the sync has read. */
export interface CompanyWeekRead {
  week_start: string;
  synced_at: string;
  truncated: boolean;
}

export interface CompanyCounts {
  contacted: number;
  replied: number;
  interested: number;
  scheduling: number;
  question: number;
  notInterested: number;
  meetingsBooked: number;
  noReply: number;
  stillRunning: number;
  bounced: number;
  cancelled: number;
  /** The stored rows these counts add up (companyRowId). */
  rowIds: string[];
}

export type CompanyMeasure = Exclude<keyof CompanyCounts, 'rowIds'>;

export interface CompanyLine {
  /** The name as Juicebox spells it; '' for people with no profile. */
  company: string;
  label: string;
  counts: CompanyCounts;
  /** Share of everyone put into outreach in the same weeks and scope, 0–1; null with nothing put into outreach. */
  share: number | null;
}

export interface CompanyOutreachSummary {
  /** The window's complete weeks, oldest first, with whether the company pass has read each. */
  weeks: Array<{ weekStart: string; read: boolean; truncated: boolean; readAt: Date | null }>;
  /** Weeks counted (read), oldest first. */
  readWeeks: string[];
  notReadWeeks: string[];
  /** The first week the company pass has read (any window), and the window's weeks before it: never read, not "yet". */
  historyStarts: string | null;
  notReadBeforeHistory: string[];
  truncatedWeeks: string[];
  /** Everyone in scope over the read weeks; null when no week is read. */
  total: CompanyCounts | null;
  /** Every company with outreach in scope, most put into outreach first. */
  companies: CompanyLine[];
  rowIndex: Map<string, CompanyOutreachRow>;
  /** The newest and oldest reads among the counted weeks. */
  asOf: Date | null;
  oldestRead: Date | null;
  /** Master filters applied, and active ones outreach cannot be narrowed by. */
  narrowedBy: string[];
  notNarrowedBy: string[];
  /** Juicebox users to PlatoVue people, as outreach matches them. */
  match: OutreachPeopleMatch;
}

export const NO_PROFILE_LABEL = 'No Juicebox profile';

export const COMPANY_LABELS: Record<CompanyMeasure, string> = {
  contacted: 'Put into outreach',
  replied: 'Replied',
  interested: 'Positive replies',
  scheduling: 'Scheduling',
  question: 'Questions',
  notInterested: 'Not interested',
  meetingsBooked: 'Meetings booked',
  noReply: 'No reply',
  stillRunning: 'Still in sequences',
  bounced: 'Bounced',
  cancelled: 'Cancelled',
};

export const COMPANY_NOTES = {
  source: 'Company is the one on each person\'s Juicebox shortlist profile, their company when shortlisted, spelled as Juicebox has it. Past employers are not in Juicebox\'s analytics.',
  enrollments: 'Put into outreach counts enrollments: someone put into two sequences counts twice.',
  share: 'Share is of everyone put into outreach in the same weeks and scope.',
  replies: 'Replies are so far: people still in sequences may yet reply.',
} as const;

export function companyRowId(row: Pick<CompanyOutreachRow, 'week_start' | 'company' | 'recruiter_key' | 'enrolled_by'>): string {
  return `${row.week_start}|${row.company}|${row.recruiter_key}|${row.enrolled_by}`;
}

export function emptyCompanyCounts(): CompanyCounts {
  return { contacted: 0, replied: 0, interested: 0, scheduling: 0, question: 0, notInterested: 0, meetingsBooked: 0, noReply: 0, stillRunning: 0, bounced: 0, cancelled: 0, rowIds: [] };
}

function addRow(counts: CompanyCounts, row: CompanyOutreachRow, id: string): void {
  counts.contacted += row.contacted;
  counts.replied += row.replied;
  counts.interested += row.interested;
  counts.scheduling += row.scheduling;
  counts.question += row.question;
  counts.notInterested += row.not_interested;
  counts.meetingsBooked += row.meetings_booked;
  counts.noReply += row.no_reply;
  counts.stillRunning += row.still_running;
  counts.bounced += row.bounced;
  counts.cancelled += row.cancelled;
  counts.rowIds.push(id);
}

export function addCompanyCounts(into: CompanyCounts, from: CompanyCounts): void {
  for (const key of Object.keys(COMPANY_LABELS) as CompanyMeasure[]) into[key] += from[key];
  into.rowIds.push(...from.rowIds);
}

export const companyLabel = (company: string): string => company || NO_PROFILE_LABEL;

export interface CompanyOutreachInput {
  rows: CompanyOutreachRow[];
  weeks: CompanyWeekRead[];
  window: OutreachWindow;
  filters: MetricFilters | null;
  users: User[];
  now: Date;
}

export function buildCompanyOutreach({ rows, weeks, window, filters, users, now }: CompanyOutreachInput): CompanyOutreachSummary {
  const read = new Map(weeks.map(w => [w.week_start, w]));
  const { complete } = outreachWindowWeeks(window, now);
  const shownWeeks = complete.map(weekStart => {
    const w = read.get(weekStart);
    const ms = w ? Date.parse(w.synced_at) : NaN;
    return { weekStart, read: !!w, truncated: !!w?.truncated, readAt: Number.isFinite(ms) ? new Date(ms) : null };
  });
  const readWeeks = shownWeeks.filter(w => w.read).map(w => w.weekStart);
  const counted = new Set(readWeeks);

  const match = matchOutreachPeople(rows as unknown as SourcingActivityRow[], users);
  const selected = filters?.recruiterIds?.length ? new Set(filters.recruiterIds) : null;
  const inScope = (row: CompanyOutreachRow) => {
    if (!selected) return true;
    const person = match.people.get(match.personOf(row));
    return person?.kind === 'matched' && person.userIds.some(id => selected.has(id));
  };

  const byCompany = new Map<string, CompanyCounts>();
  const rowIndex = new Map<string, CompanyOutreachRow>();
  let total: CompanyCounts | null = readWeeks.length ? emptyCompanyCounts() : null;
  for (const row of rows) {
    if (!counted.has(row.week_start) || !inScope(row)) continue;
    const id = companyRowId(row);
    rowIndex.set(id, row);
    const counts = byCompany.get(row.company) ?? emptyCompanyCounts();
    addRow(counts, row, id);
    byCompany.set(row.company, counts);
    if (total) addRow(total, row, id);
  }
  const whole = total?.contacted ?? 0;
  const companies: CompanyLine[] = [...byCompany.entries()]
    .filter(([, counts]) => counts.contacted > 0)
    .map(([company, counts]) => ({ company, label: companyLabel(company), counts, share: whole > 0 ? counts.contacted / whole : null }))
    .sort((a, b) => b.counts.contacted - a.counts.contacted || a.label.localeCompare(b.label));

  const readTimes = shownWeeks.filter(w => w.read && w.readAt).map(w => w.readAt!.getTime());
  const historyStarts = weeks.map(w => w.week_start).sort()[0] ?? null;
  const scope = outreachFilterScope(filters, window);
  return {
    weeks: shownWeeks,
    readWeeks,
    notReadWeeks: shownWeeks.filter(w => !w.read).map(w => w.weekStart),
    historyStarts,
    notReadBeforeHistory: shownWeeks.filter(w => !w.read && (!historyStarts || w.weekStart < historyStarts)).map(w => w.weekStart),
    truncatedWeeks: shownWeeks.filter(w => w.truncated).map(w => w.weekStart),
    total,
    companies,
    rowIndex,
    asOf: readTimes.length ? new Date(Math.max(...readTimes)) : null,
    oldestRead: readTimes.length ? new Date(Math.min(...readTimes)) : null,
    narrowedBy: scope.narrowedBy,
    notNarrowedBy: scope.notNarrowedBy,
    match,
  };
}

/**
 * The drawer behind a company number (a table row, a search total): one
 * section per company, each listing the stored weekly rows (one person's
 * week at that company) that add up to its count. `mask` hides names the
 * way the screen does.
 */
export function companyEvidence(summary: CompanyOutreachSummary, lines: CompanyLine[], title: string, mask: (name: string) => string = n => n): EvidenceRequest {
  const truncated = new Set(summary.truncatedWeeks);
  const readAt = new Map(summary.weeks.map(w => [w.weekStart, w.readAt]));
  const sections: EvidenceSectionSpec[] = lines.map(line => {
    const rows: OutreachEvidenceRow[] = [];
    for (const id of line.counts.rowIds) {
      const row = summary.rowIndex.get(id);
      if (!row || row.contacted <= 0) continue;
      const person = summary.match.people.get(summary.match.personOf(row));
      const at = readAt.get(row.week_start) ?? null;
      rows.push({
        id,
        weekStart: row.week_start,
        weekNote: truncated.has(row.week_start) ? 'May be incomplete' : null,
        readNote: at && summary.asOf && summary.asOf.getTime() - at.getTime() > 60_000 ? `As of ${asOfLabel(at)}` : null,
        person: person && person.kind !== 'no_owner' && person.name ? mask(person.name) : null,
        personLabel: person?.fallbackLabel ?? OUTREACH_LABELS.noOwner,
        personNote: person?.kind === 'not_matched' && person.why ? OUTREACH_LABELS.why[person.why] : person?.departed ? OUTREACH_LABELS.departed : null,
        enrolledBy: OUTREACH_LABELS.enrolledBy[row.enrolled_by as OutreachEnrolledBy] ?? row.enrolled_by,
        value: row.contacted,
        contacted: row.contacted,
        replied: row.replied,
        interested: row.interested,
        stillRunning: row.still_running,
      });
    }
    rows.sort((a, b) => b.weekStart.localeCompare(a.weekStart) || b.value - a.value);
    return {
      key: `company:${line.company}`, label: line.label, dateHeader: 'Week of', shape: 'outreach', rows: [],
      outreach: { measure: 'contacted', measureLabel: COMPANY_LABELS.contacted, total: line.counts.contacted, rows },
    };
  });
  const total = lines.reduce((n, line) => n + line.counts.contacted, 0);
  const span = weeksSpanLabel(summary.readWeeks);
  return {
    title,
    description: `${total.toLocaleString()} put into outreach${span ? ` in the ${span}` : ''}${summary.asOf ? `, as of ${asOfLabel(summary.asOf)}` : ''}. Each row is one person's Juicebox week at that company.`,
    sections,
    note: `${COMPANY_NOTES.source} ${COMPANY_NOTES.enrollments} The people behind these counts stay in Juicebox.`,
  };
}

/** Search terms from what a reader typed: split on commas and " or ", trimmed, lower-case, no blanks. */
export function companySearchTerms(query: string): string[] {
  return [...new Set(query.split(/,|\bor\b|\+|&/i).map(t => t.trim().toLowerCase()).filter(t => t.length > 0))];
}

export interface CompanySearch {
  terms: string[];
  /** Every company whose name contains a term, most put into outreach first. */
  companies: CompanyLine[];
  /** The matched companies added together. */
  counts: CompanyCounts;
  share: number | null;
  /** Terms that matched no company. */
  unmatched: string[];
}

/** The companies whose names contain any of the terms (any case), added together. */
export function searchCompanies(summary: CompanyOutreachSummary, terms: string[]): CompanySearch {
  const lower = terms.map(t => t.toLowerCase());
  const companies = summary.companies.filter(line => line.company && lower.some(t => line.company.toLowerCase().includes(t)));
  const counts = emptyCompanyCounts();
  for (const line of companies) addCompanyCounts(counts, line.counts);
  const whole = summary.total?.contacted ?? 0;
  return {
    terms: lower,
    companies,
    counts,
    share: whole > 0 ? counts.contacted / whole : null,
    unmatched: lower.filter(t => !companies.some(line => line.company.toLowerCase().includes(t))),
  };
}

/** "9.4%", one decimal under 10%, whole above; "<0.1%" for a sliver; "–" for none. */
export function formatShare(share: number | null): string {
  if (share === null) return '–';
  const pct = share * 100;
  if (pct > 0 && pct < 0.1) return '<0.1%';
  return `${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%`;
}
