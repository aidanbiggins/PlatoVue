import { reportingLines } from '../orgReportingLine';
import type { User } from '../../types';
import type { OrgStructureNode, OrgStructurePayload } from '../../types/orgStructure';

const node = (id: string, parentId: string | null, name: string, title: string | null = null, kind: OrgStructureNode['kind'] = 'person'): OrgStructureNode =>
  ({ id, parentId, name, title, location: null, employeeId: null, email: null, kind });
const chart = (nodes: OrgStructureNode[], matches: OrgStructurePayload['matches']): OrgStructurePayload =>
  ({ schemaVersion: 2, asOf: '2026-10-12', sourceName: 'chart.xlsx', nodes, matches });

describe('reportingLines', () => {
  it('is null with no published chart', () => {
    expect(reportingLines(null)).toBeNull();
    expect(reportingLines(undefined)).toBeNull();
  });

  it('walks from the account up to the top of the chart, nearest manager first, with the chart date', () => {
    const lines = reportingLines(chart([
      node('ceo', null, 'Ana', 'Chief Executive Officer'),
      node('vp', 'ceo', 'Bo', 'VP, Operations'),
      node('dir', 'vp', 'Cy', 'Director, Supply Chain'),
      node('hm', 'dir', 'Dee', 'Senior Manager'),
    ], { hm: 'user-hm', vp: ['user-vp'] }))!;
    expect(lines.asOf).toBe('2026-10-12');
    expect(lines.lineFor('user-hm')).toEqual({
      person: { name: 'Dee', title: 'Senior Manager', vacancy: false },
      managers: [
        { name: 'Cy', title: 'Director, Supply Chain', vacancy: false },
        { name: 'Bo', title: 'VP, Operations', vacancy: false },
        { name: 'Ana', title: 'Chief Executive Officer', vacancy: false },
      ],
    });
    expect(lines.lineFor('user-vp')!.managers.map(m => m.name)).toEqual(['Ana']);
  });

  it('answers null for an account matched to nobody in the chart', () => {
    expect(reportingLines(chart([node('ceo', null, 'Ana')], { ceo: 'user-ceo' }))!.lineFor('someone-else')).toBeNull();
  });

  it('stops at a manager missing from the chart and marks an empty position as a vacancy', () => {
    const lines = reportingLines(chart([
      node('open', 'gone', '(Unfilled)', 'Director', 'vacancy'),
      node('hm', 'open', 'Dee'),
    ], { hm: 'user-hm' }))!;
    expect(lines.lineFor('user-hm')!.managers).toEqual([{ name: '(Unfilled)', title: 'Director', vacancy: true }]);
  });

  it('never loops on a cycle in the chart', () => {
    const lines = reportingLines(chart([
      node('root', null, 'Ana'),
      node('a', 'root', 'Bo'),
      node('b', 'c', 'Cy'),
      node('c', 'b', 'Dee'),
    ], { a: 'user-a', b: 'user-b' }))!;
    expect(lines.lineFor('user-a')!.managers.map(m => m.name)).toEqual(['Ana']);
    // A position only reachable through a loop sits under no root, so it is not placed.
    expect(lines.lineFor('user-b')).toBeNull();
  });

  it('places an account matched to two positions where the Hiring manager filter does: the first in the tree', () => {
    const lines = reportingLines(chart([
      node('root', null, 'Ana'),
      node('z', 'root', 'Zed'),
      node('b', 'root', 'Bea'),
      node('x', 'z', 'Dee (second row)'),
      node('y', 'b', 'Dee'),
    ], { x: 'user-dee', y: 'user-dee' }))!;
    expect(lines.lineFor('user-dee')!.managers.map(m => m.name)).toEqual(['Bea', 'Ana']);
  });
});

describe('reportingLines for everyone, not only the reviewed hiring managers', () => {
  const user = (user_id: string, name: string, email: string | null = null) => ({ user_id, name, email, role: 'Interviewer' }) as unknown as User;
  const withEmail = (n: OrgStructureNode, email: string): OrgStructureNode => ({ ...n, email });

  it('matches an interviewer by work email, and by a unique chart name', () => {
    const lines = reportingLines(chart([
      node('ceo', null, 'Ana', 'CEO'),
      withEmail(node('eng', 'ceo', 'Bo Chan', 'Engineer'), 'bo@co.com'),
      node('ops', 'ceo', 'Cy Diaz', 'Operator'),
    ], {}), [user('int-1', 'Robert Chan', 'BO@co.com'), user('int-2', 'Cy Diaz')])!;
    expect(lines.lineFor('int-1')!.managers.map(m => m.name)).toEqual(['Ana']);
    expect(lines.lineFor('int-2')!.person.name).toBe('Cy Diaz');
  });

  it('leaves a name the chart has twice unmatched', () => {
    const lines = reportingLines(chart([node('a', null, 'Dee Ray'), node('b', null, 'Dee Ray')], {}), [user('int-1', 'Dee Ray')])!;
    expect(lines.lineFor('int-1')).toBeNull();
  });

  it('never re-matches a reviewed account the admin left out', () => {
    const lines = reportingLines(chart([
      node('ceo', null, 'Ana'),
      node('hm', 'ceo', 'Eve Fox'),
    ], {}), [user('hm-1', 'Eve Fox')], new Set(['hm-1']))!;
    expect(lines.lineFor('hm-1')).toBeNull();
  });

  it("joins a person's second account to the entry their reviewed account holds (a recruiter's other login)", () => {
    const lines = reportingLines(chart([
      node('ceo', null, 'Ana'),
      node('lead', 'ceo', 'Gus Hale'),
    ], { lead: 'hm-2' }), [user('hm-2', 'Gus Hale'), user('gh-rec-9', 'Gus Hale')], new Set(['hm-2']))!;
    expect(lines.lineFor('hm-2')!.person.name).toBe('Gus Hale');
    expect(lines.lineFor('gh-rec-9')!.managers.map(m => m.name)).toEqual(['Ana']);
  });

  it('keeps a second account off a reviewed entry whose name the chart holds twice', () => {
    const lines = reportingLines(chart([
      node('ceo', null, 'Ana'),
      node('js1', 'ceo', 'John Smith'),
      node('js2', 'ceo', 'John Smith'),
    ], { js1: 'hm-1' }), [user('hm-1', 'John Smith'), user('gh-rec-2', 'John Smith')], new Set(['hm-1']))!;
    expect(lines.lineFor('hm-1')).not.toBeNull();
    expect(lines.lineFor('gh-rec-2')).toBeNull();
  });

  it('keeps a second account off the entry when its work email says it is someone else', () => {
    const lines = reportingLines(chart([
      node('ceo', null, 'Ana'),
      withEmail(node('lead', 'ceo', 'Gus Hale'), 'gus@co.com'),
    ], { lead: 'hm-2' }), [user('hm-2', 'Gus Hale', 'gus@co.com'), user('gh-rec-9', 'Gus Hale', 'other.gus@co.com')], new Set(['hm-2']))!;
    expect(lines.lineFor('gh-rec-9')).toBeNull();
  });
});
