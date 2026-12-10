import { matchOrgIdentities } from '../orgIdentityMatching';
import type { OrgStructureNode } from '../../types/orgStructure';
import type { User } from '../../types/entities';

const person = (id: string, name: string, email: string | null = null): OrgStructureNode => ({ id, name, email, kind: 'person', parentId: null, title: null, location: null, employeeId: null });
const user = (id: string, name: string, email: string | null = null) => ({ user_id: id, name, email }) as User;

describe('automatic organization identity review', () => {
  it('ignores only a trailing On Leave suffix and preserves the source name', () => {
    const node = person('root', 'Leader Alpha (On Leave)');
    const result = matchOrgIdentities([node], [user('hm-1', 'Leader Alpha'), user('hm-2', 'Leader Alpha (on leave)')]);
    expect(result.matches).toEqual({ root: ['hm-1', 'hm-2'] });
    expect(result.reasons.root).toBe('Unique name · employment labels ignored');
    expect(node.name).toBe('Leader Alpha (On Leave)');
  });
  it('supports the suffix on either side with casing and whitespace variations', () => {
    expect(matchOrgIdentities([person('root', 'Leader Alpha')], [user('hm-1', 'Leader Alpha ( ON   LEAVE ) ')]).matches).toEqual({ root: ['hm-1'] });
    expect(matchOrgIdentities([person('root', 'Leader Alpha (On Leave)')], [user('hm-1', 'Leader Alpha')], { root: [] }).matches).toEqual({});
  });
  it.each(['(C)', '[C]', '(Contractor)', '[Contractor]', '[C] (On Leave)', '(On Leave) (C)'])('matches contractor labels across Workday and Greenhouse: %s', suffix => {
    const node = person('gamma', 'Employee Gamma [C]');
    const result = matchOrgIdentities([node], [user('hm-1', `Employee Gamma ${suffix}`), user('hm-2', 'Employee Gamma')]);
    expect(result.matches).toEqual({ gamma: ['hm-1', 'hm-2'] });
    expect(result.reasons.gamma).toBe('Unique name · employment labels ignored');
    expect(node.name).toBe('Employee Gamma [C]');
  });
  it('does not collapse distinct chart people or conflicting emails when contractor labels are present', () => {
    expect(matchOrgIdentities([person('one', 'Employee Gamma [C]'), person('two', 'Employee Gamma')], [user('hm-1', 'Employee Gamma (C)')]).matches).toEqual({});
    expect(matchOrgIdentities([person('one', 'Employee Gamma [C]', 'first@example.test')], [user('hm-1', 'Employee Gamma (C)', 'second@example.test')]).matches).toEqual({});
    expect(matchOrgIdentities([person('one', 'Employee Gamma [Finance]')], [user('hm-1', 'Employee Gamma')]).matches).toEqual({});
  });
  it('does not use leave-label removal to override ambiguous names or conflicting emails', () => {
    expect(matchOrgIdentities([person('first', 'Leader Alpha'), person('second', 'Leader Alpha (On Leave)')], [user('hm-1', 'Leader Alpha')]).matches).toEqual({});
    expect(matchOrgIdentities([person('root', 'Leader Alpha (On Leave)', 'first@example.test')], [user('hm-1', 'Leader Alpha', 'other@example.test')]).matches).toEqual({});
    expect(matchOrgIdentities([person('root', 'Leader Alpha (Finance)')], [user('hm-1', 'Leader Alpha')]).matches).toEqual({});
    expect(matchOrgIdentities([person('root', '(On Leave) Leader Alpha')], [user('hm-1', 'Leader Alpha')]).matches).toEqual({});
  });
  it('prefills unique exact names despite casing and whitespace', () => {
    expect(matchOrgIdentities([person('root', '  Jamie   Chen ')], [user('hm-1', 'JAMIE CHEN')])).toMatchObject({ matches: { root: ['hm-1'] }, reasons: { root: 'Unique chart name · exact account names' }, automatic: 1, unresolved: 0 });
  });
  it('uses exact work email before names and explains that evidence', () => {
    expect(matchOrgIdentities([person('root', 'Jamie Chen', 'JCHEN@example.test')], [user('hm-1', 'Jamie C.', 'jchen@example.test')])).toMatchObject({ matches: { root: ['hm-1'] }, reasons: { root: 'Exact work email' } });
  });
  it('does not guess between duplicated chart names', () => {
    expect(matchOrgIdentities([person('first', 'Jamie Chen'), person('second', 'Jamie Chen')], [user('hm-1', 'Jamie Chen')]).matches).toEqual({});
  });
  it('groups every exact-name ATS account for a unique chart person', () => {
    expect(matchOrgIdentities([person('root', 'Jamie Chen')], [user('hm-1', 'Jamie Chen'), user('hm-2', 'Jamie Chen')]).matches).toEqual({ root: ['hm-1', 'hm-2'] });
  });
  it('resolves duplicate names only with unique email evidence', () => {
    const result = matchOrgIdentities([person('first', 'Jamie Chen', 'first@example.test'), person('second', 'Jamie Chen')], [user('hm-1', 'Jamie Chen', 'first@example.test'), user('hm-2', 'Jamie Chen')]);
    expect(result.matches).toEqual({ first: ['hm-1'] });
  });
  it('does not use name similarity, reordered names, or accent removal', () => {
    expect(matchOrgIdentities([person('root', 'Jose Chen')], [user('hm-1', 'José Chen')]).matches).toEqual({});
    expect(matchOrgIdentities([person('root', 'Jamie Chen')], [user('hm-1', 'Chen, Jamie')]).matches).toEqual({});
  });
  it('does not match a conflicting email by name', () => {
    expect(matchOrgIdentities([person('root', 'Jamie Chen', 'first@example.test')], [user('hm-1', 'Jamie Chen', 'second@example.test')]).matches).toEqual({});
  });
  it('does not match vacancies or unresolved labels', () => {
    expect(matchOrgIdentities([{ ...person('vacancy', 'Jamie Chen'), kind: 'vacancy' }, { ...person('unknown', 'Alex'), kind: 'unknown' }], [user('hm-1', 'Jamie Chen'), user('hm-2', 'Alex')]).matches).toEqual({});
  });
  it('preserves manual choices and explicit unmatching across recalculation', () => {
    const nodes = [person('first', 'Jamie Chen'), person('second', 'Alex Lee')];
    const users = [user('hm-1', 'Jamie Chen'), user('hm-2', 'Alex Lee')];
    expect(matchOrgIdentities(nodes, users, { first: [], second: ['hm-1'] })).toMatchObject({ matches: { second: ['hm-1'] }, reasons: { second: 'Manually reviewed' }, automatic: 0 });
  });
  it('deduplicates repeated records but rejects conflicting identity records', () => {
    const identity = user('hm-1', 'Jamie Chen');
    expect(matchOrgIdentities([person('root', 'Jamie Chen')], [identity, identity]).matches).toEqual({ root: ['hm-1'] });
    expect(matchOrgIdentities([person('root', 'Jamie Chen')], [identity, { ...identity, name: 'Other person' }]).matches).toEqual({});
  });
  it('handles object-special IDs without prototype mutation', () => {
    const result = matchOrgIdentities([person('__proto__', 'Jamie Chen')], [user('hm-1', 'Jamie Chen')]);
    expect(Object.keys(result.matches)).toEqual(['__proto__']);
    expect(result.matches.__proto__).toEqual(['hm-1']);
    expect(Object.getPrototypeOf(result.matches)).toBe(Object.prototype);
  });
  it('groups several accounts sharing the same work email', () => {
    const result = matchOrgIdentities([person('root', 'Jamie Chen', 'jamie@example.test')], [user('hm-1', 'Jamie Chen', 'jamie@example.test'), user('hm-2', 'Jamie C.', 'jamie@example.test')]);
    expect(result.matches).toEqual({ root: ['hm-1', 'hm-2'] });
    expect(result.reasons.root).toBe('Exact work email');
  });
  it('respects manually excluded duplicate accounts', () => {
    expect(matchOrgIdentities([person('root', 'Jamie Chen')], [user('hm-1', 'Jamie Chen'), user('hm-2', 'Jamie Chen')], { root: ['hm-2'] }).matches).toEqual({ root: ['hm-2'] });
  });
  it('automatically links a 10,000-person chart with multiple accounts per person', () => {
    const people = Array.from({ length: 10000 }, (unused, index) => person(`node-${index}`, `Example Person ${index}`));
    const identities = people.flatMap(node => [user(`${node.id}-primary`, node.name), user(`${node.id}-secondary`, node.name)]);
    const result = matchOrgIdentities(people, identities);
    expect(result.automatic).toBe(10000);
    expect(result.unresolved).toBe(0);
    expect(Object.values(result.matches).flat()).toHaveLength(20000);
  });
});
