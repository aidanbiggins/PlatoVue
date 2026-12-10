import { buildHiringManagerTree, NO_HIRING_MANAGERS, toggleManagerBranch } from '../hiringManagerTree';
import type { OrgStructurePayload, OrgStructureNode } from '../../types/orgStructure';
import type { User } from '../../types';

const node = (id: string, parentId: string | null): OrgStructureNode => ({ id, parentId, name: id, title: null, location: null, employeeId: null, email: null, kind: 'person' });
const payload: OrgStructurePayload = { schemaVersion: 2, asOf: '2026-09-12', sourceName: 'test', nodes: [node('Odile', null), node('Tilda', 'Odile'), node('Otto', 'Odile'), node('Engineer', 'Tilda')], matches: { Odile: ['odile'], Tilda: ['tilda', 'tilda-old'], Otto: ['otto'], Engineer: ['engineer'] } };

it('selects an entire reporting chain and excludes a subleader with all their accounts and descendants', () => {
  const tree = buildHiringManagerTree(payload, []);
  const odile = tree.rows.find(row => row.id === 'Odile')!;
  const tilda = tree.rows.find(row => row.id === 'Tilda')!;
  const selected = toggleManagerBranch(undefined, tree.accounts.slice(odile.start, odile.end));
  expect(new Set(selected)).toEqual(new Set(['odile', 'tilda', 'tilda-old', 'otto', 'engineer']));
  const excluded = toggleManagerBranch(selected, tree.accounts.slice(tilda.start, tilda.end));
  expect(new Set(excluded)).toEqual(new Set(['odile', 'otto']));
  expect(new Set(toggleManagerBranch(excluded, tree.accounts.slice(tilda.start, tilda.end)))).toEqual(new Set(selected));
});

it('does not turn an empty selection back into all managers', () => {
  expect(toggleManagerBranch(['odile'], ['odile'])).toEqual([NO_HIRING_MANAGERS]);
  expect(toggleManagerBranch([NO_HIRING_MANAGERS], ['tilda'])).toEqual(['tilda']);
});

it('retains unmatched ancestors, groups duplicate accounts, and includes unlinked managers separately', () => {
  const tree = buildHiringManagerTree({ ...payload, matches: { Tilda: ['tilda', 'tilda-old'] } }, [{ user_id: 'tilda', name: 'Tilda' }, { user_id: 'unlinked', name: 'Other' }] as User[]);
  expect(tree.rows.map(row => row.id)).toEqual(['Odile', 'Tilda', 'account:unlinked']);
  expect(tree.accounts).toEqual(['tilda', 'tilda-old', 'unlinked']);
});

it('builds bounded interval indexes for ten thousand people with twenty thousand linked accounts', () => {
  const nodes = Array.from({ length: 10000 }, (_, index) => node(`person-${index}`, index ? 'person-0' : null));
  const matches = Object.fromEntries(nodes.map(person => [person.id, [`${person.id}-a`, `${person.id}-b`]]));
  const tree = buildHiringManagerTree({ ...payload, nodes, matches }, []);
  expect(tree.rows).toHaveLength(10000);
  expect(tree.accounts).toHaveLength(20000);
  expect(tree.rows[0].end).toBe(20000);
  expect(tree.rows.every(row => row.ownIds.length === 2)).toBe(true);
});
