/**
 * Type a title, get the job info: matched to past req titles, each field read
 * from what those reqs recorded, never from the words themselves.
 */
import { buildTitleIndex, distinctTitles, inferRole, matchTitle, titleTokens } from '../titleMatch';
import type { Requisition } from '../../../types/entities';

const req = (id: string, title: string, fn: string, level: string, family: string, office: string | null): Requisition => ({
  req_id: id, req_title: title, function: fn, level, job_family: family, raw_data: office ? { offices: [office] } : { offices: [] },
} as unknown as Requisition);

const REQS = [
  req('c1', 'Controls Engineer ', 'Engineering & Product', 'P2 - Band B', 'Exempt', 'Lakeside, OR'),
  req('c2', 'Controls Engineer', 'Engineering & Product', 'P2 - Band B', 'Exempt', 'Lakeside, OR'),
  req('c3', 'Controls Engineer', 'Engineering & Product', 'P3 - Band C', 'Exempt', 'Lakeside, OR'),
  req('m1', 'Controls Engineering Manager', 'Engineering & Product', 'M2 - Manager', 'Exempt', 'San Francisco, CA'),
  req('d1', 'Class A Driver', 'Operations & Logistics', 'Individual Contributor', 'Non-Exempt', 'Lakeside, OR'),
  req('a1', 'Accounts Payable Specialist', 'G & A', 'S2 - II', 'Non-Exempt', 'Salem, OR'),
  req('s1', 'Senior Mechanical Engineer', 'Engineering & Product', 'P3 - Band C', 'Exempt', 'San Francisco, CA'),
  req('s2', 'Mechanical Engineer', 'Engineering & Product', 'P2 - Band B', 'Exempt', null),
];
const INDEX = buildTitleIndex(REQS);

describe('titleMatch', () => {
  test('normalizes case, punctuation, stray spaces and common abbreviations', () => {
    expect(titleTokens('Sr. Mech. Eng  ')).toEqual(['senior', 'mechanical', 'engineer']);
    expect(titleTokens('Director of Finance')).toEqual(['director', 'finance']);
  });

  test('the typed title itself ranks first, and only those reqs decide the fields', () => {
    const matches = matchTitle(INDEX, 'controls engineer');
    expect(matches.slice(0, 3).every(m => m.exact)).toBe(true);
    const role = inferRole(matches);
    expect(role.exact).toBe(true);
    expect(role.function).toEqual({ value: 'Engineering & Product', agree: 3, of: 3 });
    expect(role.level).toEqual({ value: 'P2 - Band B', agree: 2, of: 3 });
    expect(role.office).toEqual({ value: 'Lakeside, OR', agree: 3, of: 3 });
  });

  test('a half-typed last word still matches', () => {
    expect(matchTitle(INDEX, 'class a dri')[0].title).toBe('Class A Driver');
  });

  test('a level is never read from the words: "Senior" alone does not pick a senior level', () => {
    const role = inferRole(matchTitle(INDEX, 'Sr Mechanical Engineer'));
    // Two mechanical engineer reqs: the senior one is P3 by its own record, and that is what counts.
    expect(role.matches[0].reqId).toBe('s1');
    expect(role.level?.value).toBe('P3 - Band C');
    const plain = inferRole(matchTitle(INDEX, 'Mechanical Engineer'));
    expect(plain.matches[0].reqId).toBe('s2');
    expect(plain.office).toBeNull(); // its one req has no office on record: nothing is guessed
  });

  test('past titles are listed once each, with how many reqs carried them', () => {
    const titles = distinctTitles(matchTitle(INDEX, 'controls engineer'));
    expect(titles[0]).toMatchObject({ title: 'Controls Engineer', reqIds: ['c1', 'c2', 'c3'] });
  });

  test('nothing to match returns nothing', () => {
    expect(matchTitle(INDEX, '   ')).toEqual([]);
    expect(matchTitle(INDEX, 'astronaut')).toEqual([]);
  });
});
