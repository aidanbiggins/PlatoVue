/**
 * The Ask pack's outreach section: Juicebox outreach over the dashboard's
 * date range, read from the same OutreachSummary every screen shows.
 *
 * What it carries, and what it never carries:
 *   - Counts for the complete UTC weeks of the range; this week so far is
 *     kept apart (week_in_progress) and never added to totals.
 *   - A week not synced has null counts. With nothing to report (not
 *     connected, not loaded, no week synced) the section says why and
 *     carries no counts at all: unknown is never 0.
 *   - Replies are "so far": people still in sequences may yet reply. A
 *     shown week the last sync did not read is named (oldest_week_read):
 *     its replies are as of its own read.
 *   - Only Put into outreach is compared with the weeks before, and only
 *     when every week on both sides is complete: synced, under Juicebox's
 *     100-row limit and read after it ended. Otherwise the change is null
 *     and a note says which week stopped it.
 *   - People are labelled as recruiter_performance labels them ("Recruiter
 *     3" is one person across the pack). No names, no emails, no Juicebox
 *     ids, and no sync error text beyond the known 100-row sentence.
 */
import type { AnonymizationMaps, AskFactPack, OutreachCompanyPackRow, OutreachCompanyPackSection, OutreachPackPerson, OutreachPackSection, OutreachPackWeek } from '../types/askTypes';
import { COMPANY_NOTES, companyLabel, searchCompanies, type CompanyCounts, type CompanyOutreachSummary } from './outreachCompanyService';
import type { OutreachCounts, OutreachStatusKind, OutreachSummary, OutreachWeek } from '../types/outreach';
import { OUTREACH_LABELS, outreachCopy } from './outreachService';

/** Complete weeks the pack lists, newest last. */
const MAX_WEEKS = 13;
/** People the pack names, by people put into outreach. */
const MAX_PEOPLE = 8;

/** States in which there is nothing to count yet. */
const NOTHING_READ: ReadonlySet<OutreachStatusKind> = new Set(['unavailable', 'loading', 'not_connected', 'first_sync', 'first_sync_failed']);

const pct = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 100) : null);

const DEFINITIONS: OutreachPackSection['definitions'] = [
  { term: OUTREACH_LABELS.contacted, definition: 'People Juicebox put into an outreach sequence in the week.' },
  { term: `${OUTREACH_LABELS.replied} so far`, definition: 'Of the people put into outreach that week, those who have replied as of the last sync. People still in sequences may yet reply, so recent weeks keep rising.' },
  { term: `${OUTREACH_LABELS.interested} so far`, definition: 'Replies Juicebox tagged positive. Replies in scheduling are counted apart.' },
  { term: OUTREACH_LABELS.scheduling, definition: 'Replies Juicebox tagged as scheduling a conversation.' },
  { term: OUTREACH_LABELS.agentAuto, definition: 'People a Juicebox sourcing agent put into outreach with no person approving. Juicebox counts them for the owner of the agent\'s project.' },
  { term: OUTREACH_LABELS.stillRunning, definition: 'People whose sequence is still running: their reply, if any, is not in yet.' },
  { term: 'Matched by email', definition: 'A Juicebox user is a PlatoVue person when their emails match. Users who match no one are counted apart, never guessed by name.' },
];

const CAVEATS = [
  'Outreach has no link to requisitions or Greenhouse candidates.',
  'Never divide Greenhouse numbers by outreach numbers: the two are not linked person by person.',
  'Replies are so far: a recent week with people still in sequences is not a drop.',
  'A week not synced is unknown, not zero.',
  'Juicebox weeks run Monday to Sunday in UTC.',
];

function weekRow(week: OutreachWeek): OutreachPackWeek {
  const c = week.counts;
  return {
    week_start: week.weekStart,
    synced: !!c,
    contacted: c ? c.contacted : null,
    replied_so_far: c ? c.replied : null,
    positive_so_far: c ? c.interested : null,
    scheduling_so_far: c ? c.scheduling : null,
    by_agents_no_one_approving: c ? c.byEnrolledBy.agent_auto : null,
    still_in_sequences: c ? c.stillRunning : null,
    may_be_incomplete: week.truncated,
  };
}

function personRow(label: string, totals: OutreachCounts, departed: boolean): OutreachPackPerson {
  return {
    anonymized_label: label,
    contacted: totals.contacted,
    by_agents_no_one_approving: totals.byEnrolledBy.agent_auto,
    replied_so_far: totals.replied,
    positive_so_far: totals.interested,
    scheduling_so_far: totals.scheduling,
    still_in_sequences: totals.stillRunning,
    no_longer_active: departed,
  };
}

/** Build the section. `anonMaps` must be the pack's own, so labels match its other sections. */
export function buildOutreachPackSection(summary: OutreachSummary, anonMaps: AnonymizationMaps): OutreachPackSection {
  const kind = summary.status.kind;
  // The neutral audience: the pack does not know who is asking, and an
  // admin reading "an organization admin can…" is still told the truth.
  const statusLine = outreachCopy.status(summary, { isAdmin: false })?.text ?? null;
  const coverageLines = outreachCopy.coverage(summary);
  const scopeLines = outreachCopy.scope(summary);
  const complete = summary.weeks.map(week => week.weekStart);

  const base = {
    status: (kind === 'ready' ? 'ok' : kind) as OutreachPackSection['status'],
    last_synced_at: summary.asOf ? summary.asOf.toISOString() : null,
    oldest_week_read: summary.oldestRead ? { week_start: summary.oldestRead.weekStart, read_at: summary.oldestRead.at.toISOString() } : null,
    window: {
      first_week: complete[0] ?? null,
      last_week: complete[complete.length - 1] ?? null,
      complete_weeks: complete.length,
      note: 'Weeks run Monday to Sunday in UTC. Totals cover the complete weeks of the date range; this week so far is kept apart and never added to them.',
    },
    coverage: {
      history_starts: summary.coverage.firstWeek,
      synced_through: summary.coverage.syncedThrough,
      weeks_not_synced: summary.coverage.notSyncedWeeks,
      weeks_not_synced_before_history: summary.coverage.notSyncedBeforeHistory,
      weeks_may_be_incomplete: summary.coverage.truncatedWeeks,
      note: coverageLines.length ? coverageLines.join(' ') : null,
    },
    filters_applied: summary.scope.narrowedBy,
    filters_not_applied: summary.scope.notNarrowedBy,
    filter_note: scopeLines.length ? scopeLines.join(' ') : null,
    definitions: DEFINITIONS,
    caveats: CAVEATS,
  };

  const hasNumbers = !!summary.totals || !!summary.currentWeek?.counts;
  if (NOTHING_READ.has(kind) || !hasNumbers) {
    const reason = kind === 'loading'
      ? 'Juicebox outreach has not loaded yet.'
      : NOTHING_READ.has(kind)
        ? statusLine ?? 'Juicebox outreach is not available here.'
        : [statusLine, ...coverageLines].filter(Boolean).join(' ') || 'No week in this date range is synced from Juicebox, so its outreach is unknown, not zero.';
    return {
      ...base,
      // Nothing to define or qualify: the reason is the whole answer.
      definitions: [],
      caveats: [],
      available: false,
      unavailable_reason: reason,
      status_note: null,
      totals: null,
      last_complete_week: null,
      this_week_so_far: null,
      weekly: [],
      people: [],
      people_total: 0,
      not_matched: null,
      no_owner: null,
    };
  }

  const t = summary.totals;
  const totals: OutreachPackSection['totals'] = t ? {
    contacted: t.contacted,
    replied_so_far: t.replied,
    replied_so_far_pct: pct(t.replied, t.contacted),
    positive_so_far: t.interested,
    scheduling_so_far: t.scheduling,
    still_in_sequences: t.stillRunning,
    by_enrolled_by: {
      by_a_person: t.byEnrolledBy.recruiter,
      by_an_agent_approved: t.byEnrolledBy.agent_approved,
      by_an_agent_no_one_approving: t.byEnrolledBy.agent_auto,
    },
    agent_auto_share_pct: pct(t.byEnrolledBy.agent_auto, t.contacted),
    prior_contacted: summary.prior ? summary.prior.contacted : null,
    change_vs_prior_pct: summary.prior && summary.prior.contacted > 0
      ? Math.round(((t.contacted - summary.prior.contacted) / summary.prior.contacted) * 100)
      : null,
    change_vs_prior_note: outreachCopy.comparison(summary),
  } : null;

  // Everyone the rows belong to, with outreach in the range. PlatoVue people
  // carry the pack's label for their Recruiter-role id; the rest are counts.
  const withOutreach = summary.people.filter(person => person.totals.contacted > 0);
  const matched = withOutreach.filter(person => person.kind === 'matched');
  const people = matched.slice(0, MAX_PEOPLE).map(person => personRow(
    (person.primaryUserId && anonMaps.recruiters.get(person.primaryUserId)) || 'Recruiter',
    person.totals,
    person.departed,
  ));
  const notMatched = withOutreach.filter(person => person.kind === 'not_matched');
  const noOwner = withOutreach.filter(person => person.kind === 'no_owner');
  const sum = (list: typeof withOutreach, pick: (c: OutreachCounts) => number) => list.reduce((n, person) => n + pick(person.totals), 0);

  const current = summary.currentWeek;
  return {
    ...base,
    available: true,
    status_note: statusLine,
    totals,
    last_complete_week: summary.weeks.length ? weekRow(summary.weeks[summary.weeks.length - 1]) : null,
    this_week_so_far: current ? { ...weekRow(current), week_in_progress: true } : null,
    weekly: summary.weeks.slice(-MAX_WEEKS).map(weekRow),
    people,
    people_total: matched.length,
    not_matched: {
      people: notMatched.length,
      contacted: sum(notMatched, c => c.contacted),
      by_agents_no_one_approving: sum(notMatched, c => c.byEnrolledBy.agent_auto),
      // No name, email or key: only whether one of them out-did every PlatoVue person.
      most_by_one_user: notMatched.reduce((n, person) => Math.max(n, person.totals.contacted), 0),
    },
    no_owner: { contacted: sum(noOwner, c => c.contacted), by_agents_no_one_approving: sum(noOwner, c => c.byEnrolledBy.agent_auto) },
  };
}

// ---- Outreach by company -----------------------------------------------------

/** Companies the pack lists by default. */
const MAX_TOP_COMPANIES = 10;
/** A company name this short, or one of these words, is never read as a company the question names. */
const MIN_ASKED_NAME = 4;
const NOT_COMPANIES = new Set([
  'people', 'person', 'team', 'work', 'working', 'employees', 'employee', 'company', 'companies', 'outreach', 'share', 'percent',
  'percentage', 'reach', 'week', 'weeks', 'month', 'months', 'agent', 'agents', 'recruiter', 'recruiters', 'replies', 'reply',
  'sequence', 'sequences', 'juicebox', 'contacted', 'many', 'much', 'what', 'which', 'were', 'went', 'from', 'with', 'their',
]);

const share1 = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

export function companyRow(company: string, c: CompanyCounts, whole: number): OutreachCompanyPackRow {
  return {
    company,
    contacted: c.contacted,
    share_pct: share1(c.contacted, whole),
    replied_so_far: c.replied,
    replied_so_far_pct: pct(c.replied, c.contacted),
    positive_so_far: c.interested,
    scheduling_so_far: c.scheduling,
    questions_so_far: c.question,
    not_interested_so_far: c.notInterested,
    no_reply: c.noReply,
    still_in_sequences: c.stillRunning,
    bounced: c.bounced,
    cancelled: c.cancelled,
  };
}

/** The pack's company section for the window and scope, with no question applied (asked: null). */
export function buildCompanyPackSection(summary: CompanyOutreachSummary): OutreachCompanyPackSection {
  const whole = summary.total?.contacted ?? 0;
  const note = `${COMPANY_NOTES.source} ${COMPANY_NOTES.enrollments} ${COMPANY_NOTES.share} ${COMPANY_NOTES.replies}`
    + (summary.notReadBeforeHistory.length ? ` ${summary.notReadBeforeHistory.length} week(s) of the range are before outreach by company starts${summary.historyStarts ? ` (week of ${summary.historyStarts})` : ''} and are left out, unknown, not zero.` : '')
    + (summary.notReadWeeks.length > summary.notReadBeforeHistory.length ? ` ${summary.notReadWeeks.length - summary.notReadBeforeHistory.length} week(s) of the range are not read by company yet and are left out, unknown, not zero.` : '');
  const base = {
    first_week: summary.readWeeks[0] ?? null,
    last_week: summary.readWeeks[summary.readWeeks.length - 1] ?? null,
    weeks_read: summary.readWeeks.length,
    weeks_not_read: summary.notReadWeeks.length,
    weeks_may_be_incomplete: summary.truncatedWeeks.length,
    as_of: summary.asOf ? summary.asOf.toISOString() : null,
    total_contacted: whole,
    companies_total: summary.companies.length,
    asked: null,
    note,
  };
  if (!summary.total) {
    return { ...base, available: false, unavailable_reason: 'No week of this date range is read by company yet, so outreach by company is unknown, not zero.', top: [] };
  }
  return { ...base, available: true, top: summary.companies.slice(0, MAX_TOP_COMPANIES).map(line => companyRow(companyLabel(line.company), line.counts, whole)) };
}

/** Each pack's full company summary, kept beside it (never in it) for the question it is asked. */
const companySummaries = new WeakMap<AskFactPack, CompanyOutreachSummary>();

/** The pack with its company section; the full summary is kept for withCompanyQuestion. */
export function withCompanySection(pack: AskFactPack, summary: CompanyOutreachSummary | null | undefined): AskFactPack {
  if (!summary || !pack.outreach) return pack;
  const next = { ...pack, outreach: { ...pack.outreach, by_company: buildCompanyPackSection(summary) } };
  companySummaries.set(next, summary);
  return next;
}

/**
 * The company names a question uses: every company in the summary whose
 * name appears in the question as whole words (any case), at least four
 * letters and not an everyday word of an outreach question.
 */
export function companyTermsInQuestion(question: string, summary: CompanyOutreachSummary): string[] {
  const q = ` ${question.toLowerCase().replace(/[^a-z0-9&.\- ]+/g, ' ')} `;
  const found: Array<{ name: string; at: number }> = [];
  for (const line of summary.companies) {
    const name = line.company.trim().toLowerCase();
    if (name.length < MIN_ASKED_NAME || NOT_COMPANIES.has(name)) continue;
    const at = q.indexOf(name);
    if (at < 0) continue;
    if (/[a-z0-9]/.test(q[at - 1] ?? '') || /[a-z0-9]/.test(q[at + name.length] ?? '')) continue;
    found.push({ name, at });
  }
  // The longest name the question uses wins: "soylent systems" asks for Soylent
  // Systems, not every Soylent. A name inside a longer one found is dropped.
  const inside = (a: { name: string; at: number }, b: { name: string; at: number }) =>
    a !== b && b.name.length > a.name.length && q.indexOf(a.name, b.at) >= b.at && q.indexOf(a.name, b.at) + a.name.length <= b.at + b.name.length;
  return [...new Set(found.filter(a => !found.some(b => inside(a, b))).map(f => f.name))];
}

/**
 * The pack for one question: when the question names companies, its
 * company section gains `asked` with those companies (every name containing
 * a named one, so "Soylent" adds "Soylent Systems") added together and one by
 * one. Any other pack is returned as it is.
 */
export function withCompanyQuestion(pack: AskFactPack, question: string | undefined): AskFactPack {
  const summary = companySummaries.get(pack);
  const section = pack.outreach?.by_company;
  if (!summary || !section?.available || !question) return pack;
  const terms = companyTermsInQuestion(question, summary);
  if (!terms.length) return pack;
  const found = searchCompanies(summary, terms);
  const whole = summary.total?.contacted ?? 0;
  const asked = {
    terms: found.terms,
    names_added: found.companies.map(line => companyLabel(line.company)),
    unmatched_terms: found.unmatched,
    combined: companyRow(found.companies.map(line => companyLabel(line.company)).join(' + '), found.counts, whole),
    companies: found.companies.map(line => companyRow(companyLabel(line.company), line.counts, whole)),
  };
  const next = { ...pack, outreach: { ...pack.outreach!, by_company: { ...section, asked } } };
  companySummaries.set(next, summary);
  return next;
}
