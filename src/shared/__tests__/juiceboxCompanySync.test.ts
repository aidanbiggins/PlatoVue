/**
 * @jest-environment node
 *
 * Outreach by company (124): the pieces a week is read in so each comes
 * back under Juicebox's 100-row cap, how the rows become company rows
 * (attributed and bucketed as the weekly totals are), and which company
 * weeks a run reads first.
 */
import {
  COMPANY_HISTORY_WEEKS,
  COMPANY_REREAD_MS,
  buildCompanyWeekRows,
  buildWeekRows,
  companyWeeksToRead,
  limited,
  readCompanyWeek,
  splitWindow,
  syncWeeks,
} from '../juiceboxSync';

type Row = Record<string, unknown>;
const week = syncWeeks(new Date('2026-10-08T12:00:00Z'), 1)[0];
const team = new Map([['u1', { email: 'ana@x.com', name: 'Ana' }], ['u2', { email: 'bo@x.com', name: 'Bo' }]]);

/**
 * A fake Juicebox over enrollments: answers grouped queries like get_data,
 * one row per distinct group, cut at 100 rows with truncated set.
 */
function fakeJuicebox(runs: Array<{ at: string; project: string; company: string; owner: string; approvedBy?: string | null; projectOwner: string; status: string; thread?: string | null; noProfile?: boolean }>) {
  const calls: Array<Record<string, unknown>> = [];
  const query = async (args: Record<string, unknown>) => {
    calls.push(args);
    const filters = args.filters as Array<{ field: string; values: string[] }>;
    const [from, to] = filters.find(f => f.field === 'sequence_runs.createdAt')!.values.map(v => Date.parse(v));
    const project = filters.find(f => f.field === 'sequence_runs.projectId')?.values[0];
    const select = args.select as string[];
    const byCompany = select.includes('shortlisted.candidateCompany');
    const byOutcome = select.includes('sequence_runs.ownerId');
    // The shortlist join drops people with no profile on the project.
    const hits = runs.filter(r => Date.parse(r.at) >= from && Date.parse(r.at) <= to && (!project || r.project === project) && !(byCompany && r.noProfile));
    const groups = new Map<string, Row>();
    for (const r of hits) {
      const outcome = { ownerId: r.owner, approvedBy: r.approvedBy ?? null, document_id: r.projectOwner, status: r.status, threadStatus: r.thread ?? null };
      const row: Row = byCompany ? { candidateCompany: r.company, ...outcome } : byOutcome ? outcome : { projectId: r.project };
      const key = JSON.stringify(row);
      const g = groups.get(key) ?? { ...row, sequenceRunCount: 0 };
      g.sequenceRunCount = (g.sequenceRunCount as number) + 1;
      groups.set(key, g);
    }
    const rows = [...groups.values()];
    return { rows: rows.slice(0, 100), truncated: rows.length > 100 };
  };
  return { query, calls };
}

const at = (day: number, hour = 9, minute = 0) => new Date(Date.UTC(2026, 9, 5 + day, hour, minute)).toISOString();

describe('reading a company week', () => {
  it('reads each project once when every project is under the cap', async () => {
    const jb = fakeJuicebox([
      { at: at(0), project: 'p1', company: 'Soylent', owner: 'u1', projectOwner: 'u1', status: 'active' },
      { at: at(1), project: 'p2', company: 'Hooli', owner: 'agent', projectOwner: 'u2', status: 'finished_no_reply' },
    ]);
    const res = await readCompanyWeek(week, jb.query);
    expect(res.truncated).toBe(false);
    expect(res.reads).toBe(3);
    expect(res.rows).toHaveLength(2);
  });

  it('reads a busy project day by day, and a burst inside a day in quarter days, so no piece is cut', async () => {
    // 150 distinct companies on one project: 120 on Monday morning (one burst), 30 on Tuesday.
    const runs = Array.from({ length: 150 }, (_, i) => ({
      at: i < 120 ? at(0, i < 60 ? 3 : 15, i % 60) : at(1, 9, i - 120), project: 'p1', company: `Co ${i}`, owner: 'u1', projectOwner: 'u1', status: 'active',
    }));
    const jb = fakeJuicebox(runs);
    const res = await readCompanyWeek(week, jb.query, limited(4));
    expect(res.truncated).toBe(false);
    expect(buildCompanyWeekRows(week, res.rows, team).reduce((n, r) => n + r.contacted, 0)).toBe(150);
  });

  it('keeps people with no shortlist profile, with their outcomes, under no company, so the week adds up', async () => {
    const jb = fakeJuicebox([
      { at: at(0), project: 'p1', company: 'Soylent', owner: 'u1', projectOwner: 'u1', status: 'finished_reply', thread: 'positive_response' },
      { at: at(0, 10), project: 'p1', company: 'x', owner: 'u1', projectOwner: 'u1', status: 'finished_reply', thread: 'negative_response', noProfile: true },
      { at: at(1), project: 'p1', company: 'x', owner: 'agent', projectOwner: 'u2', status: 'active', noProfile: true },
      { at: at(1), project: 'p2', company: 'Apple', owner: 'u2', projectOwner: 'u2', status: 'active' },
    ]);
    const res = await readCompanyWeek(week, jb.query);
    const rows = buildCompanyWeekRows(week, res.rows, team);
    expect(rows.reduce((n, r) => n + r.contacted, 0)).toBe(4);
    const none = rows.filter(r => r.company === '');
    expect(none.map(r => [r.recruiter_key, r.enrolled_by, r.contacted, r.not_interested, r.still_running]).sort()).toEqual([['u1', 'recruiter', 1, 1, 0], ['u2', 'agent_auto', 1, 0, 1]]);
    // Only the project that came up short is read again.
    expect(jb.calls.filter(c => !(c.select as string[]).includes('shortlisted.candidateCompany') && (c.select as string[]).includes('sequence_runs.ownerId'))).toHaveLength(1);
  });

  it('says the week may be incomplete when a quarter day still passes the cap', async () => {
    const runs = Array.from({ length: 130 }, (_, i) => ({ at: at(2, 10, i % 60), project: 'p1', company: `Co ${i}`, owner: 'u1', projectOwner: 'u1', status: 'active' }));
    const res = await readCompanyWeek(week, fakeJuicebox(runs).query);
    expect(res.truncated).toBe(true);
  });

  it('cuts a window into equal pieces that cover it exactly', () => {
    const days = splitWindow(week, 7);
    expect(days).toHaveLength(7);
    expect(days[0].from).toBe(week.from);
    expect(days[6].to).toBe(week.to);
    expect(Date.parse(days[1].from) - Date.parse(days[0].to)).toBe(1);
  });
});

describe('company rows', () => {
  const rows: Row[] = [
    { candidateCompany: 'Soylent ', ownerId: 'u1', approvedBy: null, document_id: 'u1', status: 'finished_reply', threadStatus: 'question_or_clarification', sequenceRunCount: 2 },
    { candidateCompany: 'Soylent', ownerId: 'agent', approvedBy: 'u2', document_id: 'u1', status: 'finished_reply', threadStatus: 'negative_response', sequenceRunCount: 1 },
    { candidateCompany: 'Soylent', ownerId: 'agent', approvedBy: null, document_id: 'u1', status: 'cancelled_by_user', threadStatus: null, sequenceRunCount: 1 },
    { candidateCompany: null, ownerId: 'u1', approvedBy: null, document_id: 'u1', status: 'active', threadStatus: null, sequenceRunCount: 3 },
  ];

  it('credits and buckets like the weekly totals, adds questions and cancelled runs, and keeps no-profile people under ""', () => {
    const out = buildCompanyWeekRows(week, rows, team);
    const soylent = out.filter(r => r.company === 'Soylent');
    expect(soylent.map(r => [r.recruiter_key, r.enrolled_by, r.contacted]).sort()).toEqual([['u1', 'agent_auto', 1], ['u1', 'recruiter', 2], ['u2', 'agent_approved', 1]]);
    expect(soylent.find(r => r.enrolled_by === 'recruiter')).toMatchObject({ replied: 2, question: 2, recruiter_email: 'ana@x.com' });
    expect(soylent.find(r => r.enrolled_by === 'agent_approved')).toMatchObject({ replied: 1, not_interested: 1 });
    expect(soylent.find(r => r.enrolled_by === 'agent_auto')).toMatchObject({ cancelled: 1 });
    expect(out.find(r => r.company === '')).toMatchObject({ contacted: 3, still_running: 3 });
  });

  it('adds up, per recruiter, to the weekly outreach rows for the same enrollments', () => {
    const weekly = buildWeekRows(week, rows, [], [], team);
    const company = buildCompanyWeekRows(week, rows, team);
    for (const w of weekly) {
      const mine = company.filter(c => c.recruiter_key === w.recruiter_key && c.enrolled_by === w.enrolled_by);
      for (const k of ['contacted', 'replied', 'interested', 'scheduling', 'not_interested', 'meetings_booked', 'no_reply', 'still_running', 'bounced'] as const) {
        expect(mine.reduce((n, c) => n + c[k], 0)).toBe(w[k]);
      }
    }
  });
});

describe('which company weeks a run reads', () => {
  const now = new Date('2026-10-17T02:00:00Z');
  const weeks = syncWeeks(now, COMPANY_HISTORY_WEEKS).map(w => w.weekStart);
  const thisWeek = weeks[weeks.length - 1];
  const lastWeek = weeks[weeks.length - 2];

  it('a first run reads this week, last week, then every other week newest first', () => {
    const plan = companyWeeksToRead(now, [], []).map(w => w.weekStart);
    expect(plan.slice(0, 3)).toEqual([thisWeek, lastWeek, weeks[weeks.length - 3]]);
    expect(plan).toHaveLength(COMPANY_HISTORY_WEEKS);
  });

  it('then re-reads only older weeks still settling and read over a day ago, the longest ago first', () => {
    const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
    const ledger = weeks.map((w, i) => ({ week_start: w, synced_at: ago(i === 3 ? COMPANY_REREAD_MS * 3 : i === 5 ? COMPANY_REREAD_MS * 2 : 1000) }));
    const plan = companyWeeksToRead(now, ledger, [weeks[3], weeks[5], weeks[7]]).map(w => w.weekStart);
    // This week and last week were read a second ago: not again yet.
    expect(plan).toEqual([weeks[3], weeks[5]]);
    const hourOld = ledger.map(w => (w.week_start === thisWeek || w.week_start === lastWeek ? { ...w, synced_at: ago(2 * 60 * 60 * 1000) } : w));
    expect(companyWeeksToRead(now, hourOld, []).map(w => w.weekStart)).toEqual([thisWeek, lastWeek]);
  });
});
