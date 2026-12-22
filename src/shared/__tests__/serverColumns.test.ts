// The server projections (tableColumns.ts serverSelectFor): what a job running
// outside the browser may read. Codex's adversarial review (2026-10-08) found
// the benchmark loaders selecting `*` on users, so staff names and emails left
// the database for a job that needs ids and dates.

import * as fs from 'fs';
import * as path from 'path';
import { CANDIDATE_COLUMNS, CANDIDATE_PAY_COLUMNS, REQUISITION_PAY_COLUMNS, SERVER_COLUMNS, selectFor, serverColumns, serverSelectFor } from '../../productivity-dashboard/services/tableColumns';

// The pay-access rule (owner decision 2026-10-18): money columns may appear only in the
// `connector` purpose, which the snapshot builder splits (src/shared/payRows.ts) before anything
// else reads the rows, and the connector hands out only behind server/mcpAccess.mjs maySeePay.
// Benchmark and assistant (the fact pack, readable by every member) stay free of money.
// A person or money in a column name. `comp_band`, not `comp`: `interview_completed_at` is a date.
const PERSON_OR_MONEY = /(^|_)name($|_)|email|phone|comp_band|salary|currency|equity|bonus|sign_on/i;

const MONEY = /comp_band|salary|currency|equity|bonus|sign_on/i;

describe('server column projections', () => {
  it('money columns appear only in the connector purpose, and the connector adds exactly the pay columns', () => {
    for (const purpose of ['benchmark', 'assistant'] as const) {
      for (const [table, columns] of Object.entries(SERVER_COLUMNS[purpose])) {
        expect({ purpose, table, money: columns.filter(c => MONEY.test(c)) }).toEqual({ purpose, table, money: [] });
      }
    }
    const added = (table: string) => serverColumns(table, 'connector').filter(c => !serverColumns(table, 'assistant').includes(c));
    expect(added('requisitions')).toEqual([...REQUISITION_PAY_COLUMNS]);
    expect(added('candidates')).toEqual([...CANDIDATE_PAY_COLUMNS]);
    expect(added('events')).toEqual([]);
    expect(added('users')).toEqual([]);
    // Every money column the connector reads is one of the named pay columns.
    for (const [table, columns] of Object.entries(SERVER_COLUMNS.connector)) {
      const money = columns.filter(c => MONEY.test(c));
      expect(money.every(c => [...REQUISITION_PAY_COLUMNS, ...CANDIDATE_PAY_COLUMNS].includes(c))).toBe(true);
      expect(table === 'events' || table === 'users' ? money : []).toEqual([]);
    }
  });

  // The connector purpose carries pay; both its callers lift it off before any build reads the rows.
  it('only the snapshot builder and the weekly digest builder ask for the connector purpose', () => {
    const root = path.resolve(__dirname, '../../..');
    const users: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) { if (!['node_modules', '__tests__', 'build', '.git', '.claude', 'untitledui-nextjs-starter-kit', '.temp'].includes(entry.name)) walk(full); continue; }
        if (!/\.(ts|tsx|js|mjs)$/.test(entry.name) || entry.name === 'assistant.bundle.mjs' || entry.name === 'metrics.bundle.mjs') continue;
        if (/purpose: 'connector'/.test(fs.readFileSync(full, 'utf8'))) users.push(path.relative(root, full));
      }
    };
    for (const dir of ['src', 'api', 'server', 'supabase/functions', 'scripts']) if (fs.existsSync(path.join(root, dir))) walk(path.join(root, dir));
    expect(users.sort()).toEqual(['api/mcp-build.mjs', 'api/weekly-digest-build.mjs']);
  });

  it('the benchmark purpose selects no person, title or compensation column on any table', () => {
    for (const [table, columns] of Object.entries(SERVER_COLUMNS.benchmark)) {
      const offending = columns.filter(c => PERSON_OR_MONEY.test(c) || c === 'req_title' || c === 'req_number' || c === 'raw_data');
      expect({ table, offending }).toEqual({ table, offending: [] });
    }
  });

  it('users for benchmarks: ids, role, team, reporting line and activity only', () => {
    expect(serverColumns('users', 'benchmark')).toEqual(['user_id', 'organization_id', 'role', 'team', 'manager_user_id', 'recruiter_status', 'last_activity_at', 'ats_created_at']);
  });

  it('candidates never carry offer terms for benchmark or assistant, and carry every other client column', () => {
    for (const purpose of ['benchmark', 'assistant'] as const) {
      const columns = serverColumns('candidates', purpose);
      expect(columns.some(c => /offer_(base_salary|currency|equity|sign_on)/.test(c))).toBe(false);
      expect(columns).toContain('offer_extended_at');
      expect(columns).toContain('offer_accepted_at');
      expect(columns).toContain('removed_in_ats_at');
      expect(columns).not.toContain('name');
      expect(columns).not.toContain('raw_data');
      const dropped = CANDIDATE_COLUMNS.filter(c => !columns.includes(c));
      expect(dropped.every(c => c.startsWith('offer_') && /salary|currency|equity|sign_on/.test(c))).toBe(true);
    }
  });

  it('the connector purpose carries every client candidate column except raw_data, and no name', () => {
    const columns = serverColumns('candidates', 'connector');
    expect(CANDIDATE_COLUMNS.filter(c => !columns.includes(c))).toEqual([]);
    expect(columns).not.toContain('name');
    expect(columns).not.toContain('raw_data');
    expect(serverColumns('users', 'connector').filter(c => /email|name/.test(c)).sort()).toEqual(['email', 'name']);
  });

  it('the assistant may see staff names and emails and requisition titles, which the pack redacts', () => {
    expect(serverColumns('users', 'assistant')).toEqual(expect.arrayContaining(['name', 'email']));
    expect(serverColumns('requisitions', 'assistant')).toEqual(expect.arrayContaining(['req_title', 'req_number', 'raw_data']));
    expect(serverColumns('requisitions', 'benchmark')).not.toContain('req_title');
  });

  it('a server select is never *, and a table without a projection is refused', () => {
    for (const purpose of ['benchmark', 'assistant', 'connector'] as const) {
      for (const table of ['requisitions', 'candidates', 'events', 'users']) {
        const select = serverSelectFor(table, purpose);
        expect(select).not.toContain('*');
        expect(select.split(',')).toEqual(serverColumns(table, purpose));
      }
    }
    expect(() => serverSelectFor('candidate_names', 'assistant')).toThrow(/no server projection/);
    expect(() => serverSelectFor('organizations', 'benchmark')).toThrow(/no server projection/);
  });

  it('the client projection is untouched', () => {
    expect(selectFor('users')).toBe('*');
    expect(selectFor('candidates')).toBe(CANDIDATE_COLUMNS.join(','));
  });
});
