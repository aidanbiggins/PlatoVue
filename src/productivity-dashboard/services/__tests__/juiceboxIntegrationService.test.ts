/**
 * Reading the stored Juicebox weeks from the browser: every row once, paged
 * by key (never OFFSET, never an exact count), a failure thrown rather than
 * answered with an empty list, and a missing week ledger (migration 092 not
 * applied) answered with null so the outreach layer can fall back.
 */
import { SOURCING_PAGE_ROWS, loadSourcingActivity, loadSourcingWeeks } from '../juiceboxIntegrationService';

type Row = Record<string, unknown>;
interface Call { method: string; args: unknown[] }

const mockTables: Record<string, Row[]> = {};
const mockCalls: Call[] = [];
let mockError: { table: string; error: { code?: string; message: string } } | null = null;

/** A PostgREST query builder over in-memory rows: filters, order, limit, awaited like the real one. */
function mockFrom(table: string) {
  const filters: Array<(row: Row) => boolean> = [];
  const orders: string[] = [];
  let limit = Infinity;
  const record = (method: string, args: unknown[]) => mockCalls.push({ method, args });
  const builder = {
    select: (...args: unknown[]) => { record('select', args); return builder; },
    eq: (field: string, value: unknown) => { record('eq', [field, value]); filters.push(row => row[field] === value); return builder; },
    gte: (field: string, value: string) => { record('gte', [field, value]); filters.push(row => String(row[field]) >= value); return builder; },
    gt: (field: string, value: string) => { record('gt', [field, value]); filters.push(row => String(row[field]) > value); return builder; },
    order: (field: string) => { record('order', [field]); orders.push(field); return builder; },
    limit: (n: number) => { record('limit', [n]); limit = n; return builder; },
    range: (...args: unknown[]) => { record('range', args); return builder; },
    then: (resolve: (value: { data: Row[] | null; error: unknown }) => unknown) => {
      if (mockError?.table === table) return Promise.resolve({ data: null, error: mockError.error }).then(resolve);
      const rows = (mockTables[table] ?? []).filter(row => filters.every(f => f(row)));
      rows.sort((a, b) => {
        for (const field of orders) {
          const cmp = String(a[field]).localeCompare(String(b[field]));
          if (cmp) return cmp;
        }
        return 0;
      });
      return Promise.resolve({ data: rows.slice(0, limit), error: null }).then(resolve);
    },
  };
  return builder;
}

jest.mock('../../../lib/supabase', () => ({ supabase: { from: (table: string) => mockFrom(table) } }));

const ORG = 'org-1';
const BY = ['agent_approved', 'agent_auto', 'n/a', 'recruiter'];

/** 2,600 rows over 9 weeks (289 or 288 a week), plus another org's and another source's rows. */
function weeklyRows(): Row[] {
  const rows: Row[] = [];
  for (let i = 0; i < 2600; i++) {
    const week = Math.floor(i / 289);
    const inWeek = i % 289;
    rows.push({
      organization_id: ORG, source: 'juicebox',
      week_start: new Date(Date.UTC(2026, 6, 6 + week * 7)).toISOString().slice(0, 10),
      recruiter_key: `jb-${String(Math.floor(inWeek / 4)).padStart(3, '0')}`,
      enrolled_by: BY[inWeek % 4],
      contacted: 1,
    });
  }
  rows.push({ organization_id: 'org-2', source: 'juicebox', week_start: '2026-07-06', recruiter_key: 'jb-x', enrolled_by: 'recruiter', contacted: 5 });
  rows.push({ organization_id: ORG, source: 'other-tool', week_start: '2026-07-06', recruiter_key: 'jb-y', enrolled_by: 'recruiter', contacted: 5 });
  return rows;
}

const keyOf = (row: Row) => `${row.week_start}|${row.recruiter_key}|${row.enrolled_by}`;

beforeEach(() => {
  for (const key of Object.keys(mockTables)) delete mockTables[key];
  mockCalls.length = 0;
  mockError = null;
});

describe('loadSourcingActivity', () => {
  it('returns 2,600 rows across 9 weeks exactly once each, with nothing lost or doubled at page edges', async () => {
    mockTables.sourcing_activity_weekly = weeklyRows();
    const rows = await loadSourcingActivity(ORG);
    expect(rows).toHaveLength(2600);
    expect(new Set(rows.map(keyOf)).size).toBe(2600);
    expect(new Set(rows.map(r => r.week_start)).size).toBe(9);
    expect(rows.every(r => (r as unknown as Row).organization_id === ORG && (r as unknown as Row).source === 'juicebox')).toBe(true);
    // Oldest first, and in key order inside a week.
    expect(rows.map(keyOf)).toEqual([...rows.map(keyOf)].sort());
    // Several pages, each starting at a week, never by OFFSET or range, and no exact count.
    const limits = mockCalls.filter(c => c.method === 'limit');
    expect(limits.length).toBeGreaterThan(2);
    expect(limits.every(c => c.args[0] === SOURCING_PAGE_ROWS)).toBe(true);
    expect(mockCalls.some(c => c.method === 'range')).toBe(false);
    expect(mockCalls.filter(c => c.method === 'select').every(c => c.args[1] === undefined)).toBe(true);
    expect(mockCalls.filter(c => c.method === 'gte').every(c => c.args[0] === 'week_start')).toBe(true);
    expect(mockCalls.filter(c => c.method === 'select').every(c => String(c.args[0]).includes('synced_at'))).toBe(true);
  });

  it('reads a small history in one page', async () => {
    mockTables.sourcing_activity_weekly = weeklyRows().slice(0, 300);
    expect(await loadSourcingActivity(ORG)).toHaveLength(300);
    expect(mockCalls.filter(c => c.method === 'limit')).toHaveLength(1);
  });

  it('throws on a PostgREST error rather than answering with no rows', async () => {
    mockTables.sourcing_activity_weekly = weeklyRows();
    mockError = { table: 'sourcing_activity_weekly', error: { code: '42501', message: 'permission denied for table sourcing_activity_weekly' } };
    await expect(loadSourcingActivity(ORG)).rejects.toThrow('permission denied');
  });
});

describe('loadSourcingWeeks', () => {
  it('reads the ledger oldest first', async () => {
    mockTables.sourcing_activity_weeks = [
      { organization_id: ORG, source: 'juicebox', week_start: '2026-09-21', synced_at: '2026-09-28T13:00:00Z', truncated: false },
      { organization_id: ORG, source: 'juicebox', week_start: '2026-09-14', synced_at: '2026-09-28T13:00:00Z', truncated: true },
      { organization_id: 'org-2', source: 'juicebox', week_start: '2026-09-14', synced_at: '2026-09-28T13:00:00Z', truncated: false },
    ];
    const weeks = await loadSourcingWeeks(ORG);
    expect(weeks?.map(w => [w.week_start, w.truncated])).toEqual([['2026-09-14', true], ['2026-09-21', false]]);
  });

  it('gives null when the ledger table is missing, so the layer can fall back', async () => {
    mockError = { table: 'sourcing_activity_weeks', error: { code: '42P01', message: 'relation "sourcing_activity_weeks" does not exist' } };
    await expect(loadSourcingWeeks(ORG)).resolves.toBeNull();
    mockError = { table: 'sourcing_activity_weeks', error: { code: 'PGRST205', message: 'Could not find the table in the schema cache' } };
    await expect(loadSourcingWeeks(ORG)).resolves.toBeNull();
  });

  it('throws on any other error', async () => {
    mockError = { table: 'sourcing_activity_weeks', error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    await expect(loadSourcingWeeks(ORG)).rejects.toThrow('statement timeout');
  });
});
