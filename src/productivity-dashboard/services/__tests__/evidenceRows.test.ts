// evidenceRows — the one row builder behind every drill-down.
//
// The rows carry what the drawer shows and nothing it would have to guess at:
// the requisition, the attributed recruiter, the hiring manager, and the
// normalised source channel.

import { evidenceLookup, evidenceRowOf, evidenceRowsForIds, outreachEvidence, scorecardEvidenceRow } from '../evidenceRows';
import { UserRole, type Candidate, type Requisition, type User } from '../../types/entities';
import { asOfLabel, buildOutreachSummary, outreachCopy } from '../outreachService';
import type { OutreachCounts, OutreachEnrolledBy, OutreachMeasure, OutreachSnapshot } from '../../types/outreach';
import type { SourcingActivityRow } from '../juiceboxIntegrationService';

const req = {
  req_id: 'req-1',
  req_number: 'JR100',
  req_title: 'Staff Engineer',
  recruiter_id: 'u-rec',
  hiring_manager_id: 'u-hm',
} as unknown as Requisition;

const users = [
  { user_id: 'u-rec', name: 'Rita Recruiter' },
  { user_id: 'u-hm', name: 'Hal Manager' },
] as unknown as User[];

function candidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: 'c-1',
    req_id: 'req-1',
    name: 'Ada Lovelace',
    current_stage: 'ONSITE',
    ...overrides,
  } as unknown as Candidate;
}

const lookup = evidenceLookup([req], users);

it('carries the normalised source channel on the row', () => {
  const row = evidenceRowOf(candidate({ normalized_source_category: 'Referral', source: 'Employee referral' }), lookup);
  expect(row.source).toBe('Referral');
});

it('falls back to the raw source when enrichment has not run', () => {
  const row = evidenceRowOf(candidate({ source: 'LinkedIn (InMail)' }), lookup);
  expect(row.source).toBe('LinkedIn (InMail)');
});

it('says Unknown rather than guessing a channel when the record has none', () => {
  const row = evidenceRowOf(candidate({ source: undefined }), lookup);
  expect(row.source).toBe('Unknown');
});

it('keeps the existing row fields beside the source', () => {
  const at = new Date(2026, 8, 2);
  const row = evidenceRowOf(candidate({ credited_to_id: 'u-rec', normalized_source_category: 'Agency' }), lookup, { at });
  expect(row).toMatchObject({
    candidateId: 'c-1',
    reqId: 'req-1',
    reqNumber: 'JR100',
    reqTitle: 'Staff Engineer',
    currentStage: 'ONSITE',
    recruiterName: 'Rita Recruiter',
    hiringManagerName: 'Hal Manager',
    source: 'Agency',
    at,
  });
});

it('carries the source through the id builder too', () => {
  const c = candidate({ normalized_source_category: 'Inbound' });
  const rows = evidenceRowsForIds(['c-1', 'missing'], new Map([['c-1', c]]), lookup);
  expect(rows).toHaveLength(1);
  expect(rows[0].source).toBe('Inbound');
});

// ---- Outreach: a connected tool's weekly rows add up to the number shown ----------

describe('outreach evidence', () => {
  const SYNCED_AT = '2026-09-30T13:00:00Z';
  const orow = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
    week_start: '2026-09-21', recruiter_key: 'jb-juno', recruiter_email: 'juno@example.test', recruiter_name: 'Juno N', enrolled_by: 'recruiter',
    contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
    searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
  });
  const rows = [
    orow({ contacted: 12, replied: 3, interested: 1, scheduling: 1, still_running: 5 }),
    orow({ enrolled_by: 'agent_approved', contacted: 30, replied: 4, interested: 2, still_running: 10 }),
    orow({ enrolled_by: 'agent_auto', contacted: 80, replied: 6, scheduling: 2, still_running: 40 }),
    orow({ week_start: '2026-09-14', enrolled_by: 'agent_auto', contacted: 50, replied: 9, interested: 3 }),
    orow({ week_start: '2026-09-14', recruiter_key: 'jb-silas', recruiter_email: 'silas@example.test', recruiter_name: 'Silas', contacted: 9, replied: 1 }),
    orow({ week_start: '2026-09-14', recruiter_key: '', recruiter_email: null, recruiter_name: null, enrolled_by: 'agent_auto', contacted: 4 }),
    orow({ enrolled_by: 'n/a', searches: 5, profiles_viewed: 40 }),
    orow({ week_start: '2026-09-28', contacted: 70, replied: 1, still_running: 60 }),
  ];
  const snapshot: OutreachSnapshot = {
    orgId: 'org-1', available: true, connection: { connected: true, status: 'connected', last_synced_at: SYNCED_AT }, connectionError: null,
    // The week of Sep 7 was never read.
    rows, weeks: ['2026-08-31', '2026-09-14', '2026-09-21', '2026-09-28'].map(week_start => ({ week_start, synced_at: SYNCED_AT, truncated: false })),
    rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT,
  };
  const users = [{ user_id: 'gh-recruiter-7', name: 'Juno Noreno', role: UserRole.Recruiter, email: 'juno@example.test' }] as unknown as User[];
  const summary = buildOutreachSummary({ snapshot, window: { kind: 'recent', count: 4 }, filters: null, users, now: new Date('2026-09-30T15:00:00Z') });
  const KEY: Record<OutreachMeasure, keyof OutreachCounts> = { contacted: 'contacted', replied: 'replied', interested: 'interested', scheduling: 'scheduling', stillRunning: 'stillRunning' };
  const MEASURES = Object.keys(KEY) as OutreachMeasure[];
  const section = (req: ReturnType<typeof outreachEvidence>) => req.sections[0].outreach!;
  const sum = (req: ReturnType<typeof outreachEvidence>) => section(req).rows.reduce((s, r) => s + r.value, 0);

  it.each(MEASURES)('%s: the rows add up to the section total, which is the summary total', measure => {
    const req = outreachEvidence(summary, { measure, title: 'x' });
    expect(req.sections[0]).toMatchObject({ shape: 'outreach', dateHeader: 'Week of', rows: [] });
    expect(sum(req)).toBe(section(req).total);
    expect(section(req).total).toBe(summary.totals![KEY[measure]]);
  });

  it.each(['recruiter', 'agent_approved', 'agent_auto'] as OutreachEnrolledBy[])('%s: put into outreach adds up to that split of the total', by => {
    const req = outreachEvidence(summary, { measure: 'contacted', enrolledBy: by, title: 'x' });
    expect(sum(req)).toBe(section(req).total);
    expect(section(req).total).toBe(summary.totals!.byEnrolledBy[by]);
    expect(section(req).rows.every(r => r.enrolledBy === ({ recruiter: 'By a person', agent_approved: 'By an agent, approved', agent_auto: 'By an agent, no one approving' })[by])).toBe(true);
  });

  it('adds up for one person and for one week, and never lists this week in the window\'s rows', () => {
    for (const person of summary.people) {
      const req = outreachEvidence(summary, { measure: 'contacted', personKey: person.key, title: 'x' });
      expect(section(req).total).toBe(person.totals.contacted);
    }
    for (const week of summary.weeks) {
      const req = outreachEvidence(summary, { measure: 'replied', weekStart: week.weekStart, title: 'x' });
      expect(req.sections.length ? section(req).total : null).toBe(week.counts ? week.counts.replied : null);
    }
    expect(section(outreachEvidence(summary, { measure: 'contacted', title: 'x' })).rows.some(r => r.weekStart === '2026-09-28')).toBe(false);
    const current = outreachEvidence(summary, { measure: 'contacted', weekStart: '2026-09-28', title: 'x' });
    expect(section(current).total).toBe(70);
    expect(section(current).rows[0].weekNote).toBe('This week so far');
    expect(current.description).toContain('week of Sep 28 so far (UTC)');
  });

  it('opens nothing for a week never synced, and says it is unknown, not zero', () => {
    const req = outreachEvidence(summary, { measure: 'contacted', weekStart: '2026-09-07', title: 'x' });
    expect(req.sections).toEqual([]);
    expect(req.description).toBe('Nothing is synced from Juicebox for the week of Sep 7 (UTC), so there are no rows to show. The count is unknown, not zero.');
    const synced = outreachEvidence(summary, { measure: 'contacted', weekStart: '2026-08-31', title: 'x' });
    expect(section(synced).total).toBe(0);
    expect(synced.description).toContain('add up to 0 put into outreach, week of Aug 31 (UTC)');
  });

  it('names people by PlatoVue name or a label, says why a Juicebox user has no match, and carries no email', () => {
    const req = outreachEvidence(summary, { measure: 'contacted', title: 'Put into outreach' });
    const rowsOut = section(req).rows;
    expect(rowsOut.find(r => r.person === 'Juno Noreno' && r.enrolledBy === 'By an agent, no one approving')?.personNote).toBe('Owns the agent\'s project');
    expect(rowsOut.find(r => r.person === 'Silas')?.personNote).toBe('No PlatoVue person has this email');
    expect(rowsOut.find(r => r.person === null)?.personLabel).toBe('No owner recorded');
    expect(JSON.stringify(req)).not.toContain('@');
    expect(req.subtitle).toBe('Juicebox');
    expect(req.description).toMatch(/^Juicebox weekly rows that add up to 185 put into outreach, weeks of Aug 31 – Sep 21 \(UTC\), as of /);
    expect(req.note).toBe('Each row is one person\'s Juicebox week as Juicebox counted it at that week\'s last read. The people behind these counts stay in Juicebox.');
    // Every week shown was read by the last sync: one time, and no row names its own.
    expect(req.description).toBe(`Juicebox weekly rows that add up to 185 put into outreach, weeks of Aug 31 – Sep 21 (UTC), as of ${asOfLabel(new Date(SYNCED_AT))}.`);
    expect(rowsOut.every(r => r.readNote === null)).toBe(true);
  });

  it('dates a week the last sync did not read to its own read, in the description and on its rows', () => {
    // The last sync (Sep 30) read Sep 21 and this week; Sep 14 was last read on Sep 22.
    const OLDER = '2026-09-22T09:00:00Z';
    const older = buildOutreachSummary({
      snapshot: {
        ...snapshot,
        rows: rows.map(r => (r.week_start === '2026-09-14' ? { ...r, synced_at: OLDER } : r)),
        weeks: snapshot.weeks!.map(w => (w.week_start === '2026-09-14' ? { ...w, synced_at: OLDER } : w)),
      },
      window: { kind: 'recent', count: 4 }, filters: null, users, now: new Date('2026-09-30T15:00:00Z'),
    });
    const lastSync = asOfLabel(new Date(SYNCED_AT));
    const oldRead = asOfLabel(new Date(OLDER));
    const req = outreachEvidence(older, { measure: 'replied', title: 'Replied' });
    expect(req.description).toBe(`Juicebox weekly rows that add up to 23 replied so far, weeks of Aug 31 – Sep 21 (UTC), as of ${lastSync}; replies for the week of Sep 14 as of ${oldRead}.`);
    expect(req.description).toContain(outreachCopy.footer(older)!.replace(`Juicebox · as of ${lastSync} · `, ''));
    const byWeek = (weekStart: string) => section(req).rows.filter(r => r.weekStart === weekStart);
    expect(byWeek('2026-09-14').length).toBeGreaterThan(0);
    expect(byWeek('2026-09-14').every(r => r.readNote === `As of ${oldRead}`)).toBe(true);
    expect(byWeek('2026-09-21').every(r => r.readNote === null)).toBe(true);
    expect(req.note).toContain('at that week\'s last read');
    // One week the last sync read says only the last sync; the old week says its own read.
    expect(outreachEvidence(older, { measure: 'replied', weekStart: '2026-09-21', title: 'x' }).description).toBe(`Juicebox weekly rows that add up to 13 replied so far, week of Sep 21 (UTC), as of ${lastSync}.`);
    expect(outreachEvidence(older, { measure: 'replied', weekStart: '2026-09-14', title: 'x' }).description).toBe(`Juicebox weekly rows that add up to 10 replied so far, week of Sep 14 (UTC), as of ${lastSync}; replies for the week of Sep 14 as of ${oldRead}.`);
  });

  it('names a stale week whose rows add nothing to the measure, as the footer does', () => {
    // Sep 14 was last read on Sep 22 and had no replies then: the drawer's
    // rows for "replied" leave it out, but its replies are still as of Sep 22.
    const OLDER = '2026-09-22T09:00:00Z';
    const quiet = buildOutreachSummary({
      snapshot: {
        ...snapshot,
        rows: rows.map(r => (r.week_start === '2026-09-14' ? { ...r, synced_at: OLDER, replied: 0, interested: 0 } : r)),
        weeks: snapshot.weeks!.map(w => (w.week_start === '2026-09-14' ? { ...w, synced_at: OLDER } : w)),
      },
      window: { kind: 'recent', count: 4 }, filters: null, users, now: new Date('2026-09-30T15:00:00Z'),
    });
    const lastSync = asOfLabel(new Date(SYNCED_AT));
    const oldRead = asOfLabel(new Date(OLDER));
    const tail = `as of ${lastSync}; replies for the week of Sep 14 as of ${oldRead}.`;
    expect(outreachCopy.footer(quiet)).toContain(`replies for the week of Sep 14 as of ${oldRead}`);
    expect(outreachEvidence(quiet, { measure: 'replied', title: 'Replied' }).description.endsWith(tail)).toBe(true);
    expect(outreachEvidence(quiet, { measure: 'replied', weekStart: '2026-09-14', title: 'x' }).description).toBe(`Juicebox weekly rows that add up to 0 replied so far, week of Sep 14 (UTC), ${tail}`);
    // Every drawer over the same weeks words it the same, whatever the measure.
    expect(outreachEvidence(quiet, { measure: 'contacted', title: 'x' }).description.endsWith(tail)).toBe(true);
  });
});

describe('scorecard evidence rows', () => {
  const source = {
    candidateId: 'c-1', atsCandidateId: null, reqId: 'req-1', reqNumber: 'JR100', reqTitle: 'Staff Engineer',
    recruiterName: 'Rita Recruiter', hiringManagerName: 'Hal Manager',
    stageLabel: 'Recruiter screen', kit: 'Recruiter Screen',
    startedAt: new Date('2026-10-08T19:00:00Z'), endedAt: null,
    statusLabel: 'Recorded by scorecard, not scheduled in Greenhouse',
    interviewerName: 'Ivy Interviewer', submittedAt: new Date('2026-10-08T22:30:00Z'), recommendation: 'yes',
  };

  it('is dated by the filing unless the count used another date', () => {
    expect(scorecardEvidenceRow(source).at).toEqual(source.submittedAt);
    const byDay = scorecardEvidenceRow({ ...source, at: source.startedAt });
    expect(byDay.at).toEqual(source.startedAt);
    // The interview and the scorecard facts are the same either way.
    expect(byDay.interview).toMatchObject({ stage: 'Recruiter screen', kits: ['Recruiter Screen'], interviewers: ['Ivy Interviewer'], endsAt: null, status: source.statusLabel });
    expect(byDay.scorecard).toEqual({ interviewer: 'Ivy Interviewer', recommendation: 'yes' });
  });

  it('marks the start as a day, not a time, only when asked', () => {
    // A booking has a clock; a recorded sitting has a placeholder noon the drawer must not print.
    expect(scorecardEvidenceRow(source).interview?.dateOnly).toBeUndefined();
    expect(scorecardEvidenceRow({ ...source, at: source.startedAt, dateOnly: true }).interview?.dateOnly).toBe(true);
  });
});
