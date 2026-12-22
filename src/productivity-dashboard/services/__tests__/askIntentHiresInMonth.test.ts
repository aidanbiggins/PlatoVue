import { hiresInMonthHandler, resolveMonthKey, resolveMonthRange, matchIntent, ALL_HANDLERS, handleDeterministicQuery } from '../askIntentService';
import { AskFactPack } from '../../types/askTypes';

const NOW = new Date(2026, 8, 7); // 7 Sep 2026

const series = [
  { month: '2025-10', hires: 3 }, { month: '2025-11', hires: 4 }, { month: '2025-12', hires: 2 },
  { month: '2026-01', hires: 5 }, { month: '2026-02', hires: 6 }, { month: '2026-03', hires: 7 },
  { month: '2026-04', hires: 8 }, { month: '2026-05', hires: 9 }, { month: '2026-06', hires: 10 },
  { month: '2026-07', hires: 11 }, { month: '2026-08', hires: 12 }, { month: '2026-09', hires: 1 },
];

const fp = { meta: {}, velocity: { hires_by_month: series, funnel: [] } } as unknown as AskFactPack;

describe('resolveMonthKey', () => {
  it('parses month name with year', () => {
    expect(resolveMonthKey('how many hires did we make in August 2026?', NOW)).toBe('2026-08');
  });
  it('parses abbreviated month without year as the most recent occurrence', () => {
    expect(resolveMonthKey('hires in aug', NOW)).toBe('2026-08');
    expect(resolveMonthKey('hires in nov', NOW)).toBe('2025-11');
  });
  it('parses last month and this month', () => {
    expect(resolveMonthKey('hires last month', NOW)).toBe('2026-08');
    expect(resolveMonthKey('hires this month', NOW)).toBe('2026-09');
  });
  it('parses ISO keys', () => {
    expect(resolveMonthKey('hires 2026-03', NOW)).toBe('2026-03');
  });
  it('returns null when no month is mentioned', () => {
    expect(resolveMonthKey('how many hires total', NOW)).toBeNull();
  });
});

describe('hiresInMonthHandler', () => {
  it('routes month questions to the handler ahead of velocity', () => {
    expect(matchIntent('How many hires did we make in August 2026?', ALL_HANDLERS)?.intent_id).toBe('hires_in_month');
    expect(matchIntent('hires last month', ALL_HANDLERS)?.intent_id).toBe('hires_in_month');
  });
  it('does not steal the plain velocity question', () => {
    expect(matchIntent('what is our velocity?', ALL_HANDLERS)?.intent_id).toBe('velocity_summary');
  });
  it('answers with the month count and a citation into the series', () => {
    const r = hiresInMonthHandler.handler(fp, 'How many hires did we make in August 2026?');
    // Hire dates, not start dates: the answer says hired.
    expect(r.answer_markdown).toContain('**12 people hired** in August 2026 [1]');
    expect(r.answer_markdown).not.toContain('started');
    // A scalar path: the resolver drops a number cited against a whole month row.
    expect(r.citations[0]).toMatchObject({ key_path: 'velocity.hires_by_month[10].hires', value: 12 });
    expect(r.answer_markdown).toContain('Up 1 versus July 2026 (11) [2]');
  });
  it('says so when the month is outside the window', () => {
    const r = hiresInMonthHandler.handler(fp, 'hires in March 2024');
    expect(r.answer_markdown).toContain('outside the window');
    expect(r.citations).toHaveLength(0);
  });
  it('says so when the pack has no series', () => {
    const r = hiresInMonthHandler.handler({ meta: {}, velocity: { funnel: [] } } as unknown as AskFactPack, 'hires in August');
    expect(r.answer_markdown).toContain('no month-by-month');
  });
  it('is reachable through handleDeterministicQuery with the query threaded through', () => {
    const r = handleDeterministicQuery('hires in 2026-05', fp);
    expect(r.answer_markdown).toContain('**9 people hired** in May 2026');
  });
});

describe('resolveMonthRange', () => {
  it('resolves this quarter to date, last quarter, and explicit quarters', () => {
    expect(resolveMonthRange('hires this quarter', NOW)).toEqual({ keys: ['2026-07', '2026-08', '2026-09'], label: 'Q3 2026 to date' });
    expect(resolveMonthRange('hires last quarter', NOW)).toEqual({ keys: ['2026-04', '2026-05', '2026-06'], label: 'Q2 2026' });
    expect(resolveMonthRange('hires in Q1 2026', NOW)?.keys).toEqual(['2026-01', '2026-02', '2026-03']);
  });
  it('resolves year to date, last year, an explicit year, and last N months', () => {
    expect(resolveMonthRange('hires ytd', NOW)?.keys).toHaveLength(9);
    expect(resolveMonthRange('hires last year', NOW)).toEqual({ keys: expect.arrayContaining(['2025-01', '2025-12']), label: '2025' });
    expect(resolveMonthRange('how many hires in 2026', NOW)?.label).toBe('2026 to date');
    expect(resolveMonthRange('hires in the last 3 months', NOW)?.keys).toEqual(['2026-06', '2026-07', '2026-08']);
  });
  it('does not treat a single month as a range', () => {
    expect(resolveMonthRange('hires in August 2026', NOW)).toBeNull();
    expect(resolveMonthRange('hires 2026-08', NOW)).toBeNull();
  });
});

describe('hiresInMonthHandler ranges', () => {
  // The handler reads the clock; the fixture's months are fixed around NOW,
  // so the clock is pinned there (it broke when the real month rolled over).
  beforeEach(() => { jest.useFakeTimers(); jest.setSystemTime(NOW); });
  afterEach(() => { jest.useRealTimers(); });
  it('routes quarter, year and last-N-months questions to the handler', () => {
    expect(matchIntent('How many hires did we make this quarter?', ALL_HANDLERS)?.intent_id).toBe('hires_in_month');
    expect(matchIntent('hires in the last 3 months', ALL_HANDLERS)?.intent_id).toBe('hires_in_month');
    expect(matchIntent('how many hires ytd', ALL_HANDLERS)?.intent_id).toBe('hires_in_month');
  });
  it('sums the months in the window and cites every month it summed', () => {
    // A total is not a value in hires_by_month, so citing one month for it
    // pointed a reader at 10 when the answer said 33. Cite the months added.
    const r = hiresInMonthHandler.handler(fp, 'How many hires did we make in the last 3 months?');
    expect(r.answer_markdown).toContain('**33 people hired** in the last 3 months, the sum of the months below');
    expect(r.citations).toHaveLength(3);
    expect(r.citations.map(c => ({ key_path: c.key_path, value: c.value }))).toEqual([
      { key_path: 'velocity.hires_by_month[8].hires', value: 10 },
      { key_path: 'velocity.hires_by_month[9].hires', value: 11 },
      { key_path: 'velocity.hires_by_month[10].hires', value: 12 },
    ]);
    expect(r.answer_markdown).toContain('| June 2026 | 10 [1] |');
  });

  it('cites the precomputed window when one covers exactly the months asked for', () => {
    const range = resolveMonthRange('How many hires did we make this quarter?');
    expect(range).not.toBeNull();
    const keys = (range as { keys: string[] }).keys;
    const monthly = keys.map((m, i) => ({ month: m, hires: i + 1 }));
    const total = monthly.reduce((a, r) => a + r.hires, 0);
    const packed = {
      meta: {},
      velocity: {
        hires_by_month: monthly,
        hires_windows: { this_quarter_to_date: { label: 'QTD', months: keys, hires: total } },
        funnel: [],
      },
    } as unknown as AskFactPack;
    const r = hiresInMonthHandler.handler(packed, 'How many hires did we make this quarter?');
    expect(r.citations).toHaveLength(1);
    expect(r.citations[0]).toMatchObject({
      key_path: 'velocity.hires_windows.this_quarter_to_date.hires',
      value: total,
    });
    expect(r.answer_markdown).toContain(`**${total} ${total === 1 ? 'person' : 'people'} hired** in`);
  });
  it('says so when part of the window is outside the series', () => {
    const r = hiresInMonthHandler.handler(fp, 'hires last year');
    expect(r.answer_markdown).toContain('outside what I can see');
    expect(r.citations).toHaveLength(0);
  });
});

describe('fact pack hires_windows', () => {
  it('sums the same monthly series into quarter, year-to-date and 12-month totals', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { buildSimpleFactPack } = require('../askFactPackService');
    const now = new Date();
    const mk = (monthsAgo: number, id: string) => {
      const d = new Date(now.getFullYear(), now.getMonth() - monthsAgo, 15);
      return { candidate_id: id, req_id: 'r1', current_stage: 'HIRED', disposition: 'Hired', hired_at: d, applied_at: new Date(d.getTime() - 30 * 86400000), source: 'Referral' };
    };
    const candidates = [mk(0, 'a'), mk(0, 'b'), mk(1, 'c'), mk(4, 'd'), mk(13, 'e')];
    const pack = buildSimpleFactPack({ requisitions: [{ req_id: 'r1', req_title: 'T', status: 'Open', opened_at: new Date(now.getFullYear() - 1, 0, 1) }], candidates, events: [], users: [], aiEnabled: false, dataHealthScore: 80 });
    const w = pack.velocity.hires_windows;
    expect(w.last_12_months.hires).toBe(4);
    expect(w.last_12_months.months).toHaveLength(12);
    const inQuarter = [0, 1, 4].filter(ago => Math.floor(new Date(now.getFullYear(), now.getMonth() - ago, 1).getMonth() / 3) === Math.floor(now.getMonth() / 3) && new Date(now.getFullYear(), now.getMonth() - ago, 1).getFullYear() === now.getFullYear());
    expect(w.this_quarter_to_date.hires).toBe(2 + (inQuarter.includes(1) ? 1 : 0) + (inQuarter.includes(4) ? 1 : 0));
    expect(w.this_quarter_to_date.months[w.this_quarter_to_date.months.length - 1]).toBe(pack.velocity.hires_by_month[11].month);
    expect(w.year_to_date.months[0]).toBe(`${now.getFullYear()}-01`);
  });
});
