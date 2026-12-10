import { act, renderHook, waitFor } from '@testing-library/react';
import { RequisitionStatus, UserRole, type Requisition, type User } from '../../../types/entities';
import type { OrgStructurePayload } from '../../../types/orgStructure';
import { generatePseudonym } from '../../../contexts/DataMaskingContext';
import {
  ENTITY_RESULTS_PER_KIND, buildEntityFinderIndex, entityFinderItem, matchEntityFinder, useEntityFinderIndex,
  type EntityFinderEntry, type EntityFinderPages,
} from '../entityFinderIndex';

jest.mock('../../../../lib/supabase', () => ({ supabase: null }));
jest.mock('../../../services/orgStructureService', () => ({ loadOrgStructure: jest.fn() }));

const ALL_PAGES: EntityFinderPages = { roles: true, recruiters: true, hiringManagers: true, leaderView: true };
const plain = (value: string) => value;
const masked = (value: string, type: 'name' | 'email' | 'id' = 'name') => generatePseudonym(value, type);

function req(id: string, over: Partial<Requisition> = {}): Requisition {
  return {
    req_id: id, req_title: `Role ${id}`, req_number: null, function: 'Engineering', job_family: null, level: null,
    location_type: null, location_region: 'NA', location_city: null, comp_band_min: null, comp_band_max: null,
    opened_at: null, closed_at: null, status: RequisitionStatus.Open, hiring_manager_id: 'hm-1', recruiter_id: 'rec-1',
    business_unit: 'Platform', headcount_type: null, priority: null, target_start_date: null,
    candidate_slate_required: false, search_firm_used: false, ...over,
  } as Requisition;
}

function user(id: string, name: string, role: UserRole, over: Partial<User> = {}): User {
  return { user_id: id, name, role, team: null, manager_user_id: null, email: null, ...over };
}

const USERS = [
  user('rec-1', 'Avery Recruiter', UserRole.Recruiter),
  user('rec-2', 'Vance Recruiter', UserRole.Recruiter, { recruiter_status: 'disabled' as User['recruiter_status'] }),
  user('hm-1', 'Casey Manager', UserRole.HiringManager),
  user('hm-2', 'Devon Manager', UserRole.HiringManager),
  user('hm-3', 'Emery Leader', UserRole.HiringManager),
];

const REQS = [
  req('gh-job-101', { req_title: 'Backend Engineer', req_number: 'JR-101' }),
  req('gh-job-102', { req_title: 'Backend Engineer', req_number: 'JR-102', status: RequisitionStatus.Closed }),
  req('gh-job-103', { req_title: 'Senior Backend Engineer', req_number: 'JR-103', hiring_manager_id: 'hm-2', business_unit: 'Data' }),
  req('gh-job-104', { req_title: 'Designer', req_number: null, recruiter_id: 'rec-2', hiring_manager_id: 'gh-hm-unknown', business_unit: '  ' }),
  req('gh-job-105', { req_title: 'Engineering Manager', status: RequisitionStatus.OnHold, recruiter_id: 'rec-unassigned', business_unit: 'Data' }),
];

const build = (over: Partial<Parameters<typeof buildEntityFinderIndex>[0]> = {}) =>
  buildEntityFinderIndex({ requisitions: REQS, users: USERS, mask: plain, pages: ALL_PAGES, ...over });
const ofKind = (index: EntityFinderEntry[], kind: EntityFinderEntry['kind']) => index.filter(item => item.kind === kind);

describe('entity finder index', () => {
  it('indexes roles, recruiters, hiring managers and departments, each opening its own page with one fact', () => {
    const index = build();
    const backend = index.find(item => item.key === 'entity:role:gh-job-101');
    expect(backend).toMatchObject({ kind: 'role', name: 'Backend Engineer', fact: 'JR-101 · Platform · Open', path: '/open-req-status/gh-job-101' });
    expect(index.find(item => item.key === 'entity:role:gh-job-102')?.fact).toBe('JR-102 · Platform · Closed');
    expect(index.find(item => item.key === 'entity:role:gh-job-105')?.fact).toBe('Data · On hold');

    expect(ofKind(index, 'recruiter').map(item => [item.name, item.fact, item.path])).toEqual([
      ['Avery Recruiter', '2 open roles', '/diagnose/recruiter/rec-1'],
    ]);
    expect(ofKind(index, 'hm').map(item => [item.name, item.fact, item.path]).sort()).toEqual([
      ['Casey Manager', '1 open role', '/diagnose/hiring-managers/hm-1'],
      ['Devon Manager', '1 open role', '/diagnose/hiring-managers/hm-2'],
    ]);
    expect(ofKind(index, 'department').map(item => [item.name, item.fact, item.path]).sort()).toEqual([
      ['Data', '1 open role', '/leader?dept=Data'],
      ['No department recorded', '1 open role', '/leader?dept=No%20department%20recorded'],
      ['Platform', '1 open role', '/leader?dept=Platform'],
    ]);
  });

  it('leaves out departed and placeholder people, and people with no name', () => {
    const index = build({ users: [...USERS, user('rec-9', '', UserRole.Recruiter)], requisitions: [...REQS, req('gh-job-200', { recruiter_id: 'rec-9' })] });
    const keys = index.map(item => item.key);
    expect(keys).not.toContain('entity:recruiter:rec-2');
    expect(keys).not.toContain('entity:recruiter:rec-unassigned');
    expect(keys).not.toContain('entity:hm:gh-hm-unknown');
    expect(keys).not.toContain('entity:recruiter:rec-9');
  });

  it('searches and shows the masked names when masking is on, never the real ones', () => {
    const index = build({ mask: masked });
    const names = ofKind(index, 'recruiter').map(item => item.name);
    expect(names).toEqual([generatePseudonym('Avery Recruiter', 'name')]);
    expect(index.some(item => item.terms.some(term => term.includes('avery')))).toBe(false);
    expect(matchEntityFinder(index, 'Avery')).toEqual([]);
    const pseudonym = generatePseudonym('Avery Recruiter', 'name');
    expect(matchEntityFinder(index, pseudonym).map(item => item.key)).toContain('entity:recruiter:rec-1');
  });

  it('leaves out a kind whose page this person cannot open', () => {
    const index = build({ pages: { roles: false, recruiters: true, hiringManagers: false, leaderView: false } });
    expect([...new Set(index.map(item => item.kind))]).toEqual(['recruiter']);
  });

  it('never indexes a role outside the filters an admin fixed, nor anyone with no role inside them; counts only what is inside', () => {
    const index = build({ lock: { businessUnits: ['Data'] } });
    expect(ofKind(index, 'role').map(item => item.key).sort()).toEqual(['entity:role:gh-job-103', 'entity:role:gh-job-105']);
    expect(ofKind(index, 'department').map(item => item.name)).toEqual(['Data']);
    expect(ofKind(index, 'hm').map(item => [item.name, item.fact]).sort()).toEqual([['Casey Manager', 'No open roles'], ['Devon Manager', '1 open role']]);
    expect(ofKind(index, 'recruiter').map(item => [item.name, item.fact])).toEqual([['Avery Recruiter', '1 open role']]);

    const byRecruiter = build({ lock: { recruiterIds: ['rec-2'] } });
    expect(ofKind(byRecruiter, 'role').map(item => item.key)).toEqual(['entity:role:gh-job-104']);
    expect(ofKind(byRecruiter, 'recruiter')).toEqual([]);
  });

  it('finds teams from the published org chart: leaders with hiring managers and a role under them', () => {
    const chart: OrgStructurePayload = {
      schemaVersion: 2, asOf: '2026-10-01', sourceName: 'chart.csv',
      nodes: [
        { id: 'n1', parentId: null, name: 'Emery Leader', title: 'VP Engineering', location: null, employeeId: null, email: null, kind: 'person' },
        { id: 'n2', parentId: 'n1', name: 'Casey Manager', title: 'Manager', location: null, employeeId: null, email: null, kind: 'person' },
        { id: 'n3', parentId: 'n1', name: 'Devon Manager', title: 'Manager', location: null, employeeId: null, email: null, kind: 'person' },
        { id: 'n4', parentId: null, name: 'Finley Head', title: 'Head of Ops', location: null, employeeId: null, email: null, kind: 'person' },
        { id: 'n5', parentId: 'n4', name: 'Gray Manager', title: null, location: null, employeeId: null, email: null, kind: 'person' },
      ],
      matches: { n1: 'hm-3', n2: 'hm-1', n3: 'hm-2', n5: 'hm-9' },
    };
    const teams = ofKind(build({ orgStructure: chart }), 'team');
    // Finley's only manager has no role: no team to show.
    expect(teams.map(item => [item.name, item.fact, item.path])).toEqual([['Emery Leader', 'VP Engineering', '/leader?orgRoot=n1']]);
    expect(matchEntityFinder(teams, 'vp eng').map(item => item.key)).toEqual(['entity:team:n1']);
    expect(ofKind(build({ orgStructure: chart, lock: { recruiterIds: ['rec-2'] } }), 'team')).toEqual([]);
    expect(ofKind(build({ orgStructure: chart, mask: masked }), 'team')[0].name).toBe(generatePseudonym('Emery Leader', 'name'));
    expect(ofKind(build(), 'team')).toEqual([]);
  });
});

describe('entity finder matching', () => {
  const index = build();

  it('finds nothing for an empty query', () => {
    expect(matchEntityFinder(index, '   ')).toEqual([]);
  });

  it('ranks exact, then prefix, then word prefix, then contains, open roles first on a tie', () => {
    const roles = matchEntityFinder(index, 'backend engineer').filter(item => item.kind === 'role').map(item => item.key);
    // Exact (open, then closed), then a word-prefix match.
    expect(roles).toEqual(['entity:role:gh-job-101', 'entity:role:gh-job-102', 'entity:role:gh-job-103']);
    expect(matchEntityFinder(index, 'eng').filter(item => item.kind === 'role')[0].name).toBe('Engineering Manager');
    expect(matchEntityFinder(index, 'gineer').filter(item => item.kind === 'role').length).toBe(4);
  });

  it('finds a role by its req number or its ATS job id', () => {
    expect(matchEntityFinder(index, 'jr-103')[0].key).toBe('entity:role:gh-job-103');
    expect(matchEntityFinder(index, '104')[0].key).toBe('entity:role:gh-job-104');
  });

  it('lists at most a few of each kind, kinds in order of their best match', () => {
    const many = Array.from({ length: 40 }, (_, i) => req(`gh-job-${500 + i}`, { req_title: `Analyst ${i}` }));
    const big = build({ requisitions: many });
    const found = matchEntityFinder(big, 'analyst');
    expect(found).toHaveLength(ENTITY_RESULTS_PER_KIND);
    expect(found.map(item => item.name)).toEqual(['Analyst 0', 'Analyst 1', 'Analyst 10', 'Analyst 11', 'Analyst 12']);
    // A person named exactly comes before roles that only contain the words.
    const mixed = matchEntityFinder(index, 'casey manager');
    expect(mixed[0].kind).toBe('hm');
  });

  it('turns a result into a finder line: name, kind, fact, and a path to open', () => {
    const item = entityFinderItem(index.find(entry => entry.key === 'entity:hm:hm-2')!);
    expect(item).toMatchObject({ name: 'Devon Manager', section: 'Hiring manager', question: '1 open role', target: { kind: 'path', path: '/diagnose/hiring-managers/hm-2' } });
  });
});

describe('useEntityFinderIndex', () => {
  const { loadOrgStructure } = jest.requireMock('../../../services/orgStructureService') as { loadOrgStructure: jest.Mock };
  beforeEach(() => { loadOrgStructure.mockResolvedValue(null); });

  const props = { open: false, orgId: 'org-1', requisitions: REQS, users: USERS, mask: plain, lock: null, pages: ALL_PAGES };

  it('builds nothing until the finder first opens, then keeps one index per dataset', async () => {
    const { result, rerender } = renderHook(p => useEntityFinderIndex(p), { initialProps: props });
    expect(result.current).toEqual([]);
    expect(loadOrgStructure).not.toHaveBeenCalled();

    rerender({ ...props, open: true });
    await waitFor(() => expect(loadOrgStructure).toHaveBeenCalledTimes(1));
    await act(async () => {});
    const first = result.current;
    expect(first.length).toBeGreaterThan(0);

    // Closing and reopening, or any other render, reuses it.
    rerender({ ...props, open: false });
    rerender({ ...props, open: true });
    expect(result.current).toBe(first);
    expect(loadOrgStructure).toHaveBeenCalledTimes(1);

    // New data builds a new one.
    await act(async () => { rerender({ ...props, open: true, requisitions: REQS.slice(0, 2) }); });
    expect(result.current).not.toBe(first);
  });

  it('reads no org chart for someone who cannot open Leader View', async () => {
    const { result } = renderHook(() => useEntityFinderIndex({ ...props, open: true, pages: { ...ALL_PAGES, leaderView: false } }));
    await act(async () => {});
    expect(result.current.length).toBeGreaterThan(0);
    expect(loadOrgStructure).not.toHaveBeenCalled();
  });

  it('still finds roles and people when the org chart cannot be read', async () => {
    loadOrgStructure.mockRejectedValue(new Error('no chart'));
    const { result } = renderHook(() => useEntityFinderIndex({ ...props, open: true }));
    await waitFor(() => expect(loadOrgStructure).toHaveBeenCalled());
    await act(async () => {});
    expect(result.current.some(item => item.kind === 'role')).toBe(true);
    expect(result.current.some(item => item.kind === 'team')).toBe(false);
  });
});
