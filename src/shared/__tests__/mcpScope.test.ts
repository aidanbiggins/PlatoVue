/**
 * The MCP scope resolver (docs/mcp-filters-plan-2026-10-09.md §3–§5): every
 * resolution rule, the names-off guarantee, and whole days in a timezone.
 */
import { UserRole, type Requisition, type User } from '../../productivity-dashboard/types/entities';
import type { OrgStructurePayload } from '../../productivity-dashboard/types/orgStructure';
import {
  anonLabelsFrom, closestMatches, defaultDateRange, resolveScope, scopeDeepLinkParams, scopeHasDimensionFilters,
  zonedDateString, zonedDayBounds, type ScopeContext,
} from '../mcpScope';

const user = (user_id: string, name: string, role: UserRole, email: string | null): User => ({
  user_id, name, role, email, team: null, manager_user_id: null, recruiter_status: 'active' as User['recruiter_status'],
});

// Odile and Bastian are hiring managers; Odile also has a recruiter record (same email).
// Ana is a recruiter. "Pat Lee" exists twice as two different people (different emails).
const USERS: User[] = [
  user('gh-hm-1', 'Odile Whitfield', UserRole.HiringManager, 'odile@acme.test'),
  user('gh-recruiter-1', 'Odile Whitfield', UserRole.Recruiter, 'odile@acme.test'),
  user('gh-hm-2', 'Bastian Ferraro (on leave)', UserRole.HiringManager, 'bastian@acme.test'),
  user('gh-hm-3', 'Desmond Okafor', UserRole.HiringManager, 'desmond@acme.test'),
  user('gh-recruiter-7', 'Ana Ruiz', UserRole.Recruiter, 'ana@acme.test'),
  user('gh-hm-8', 'Pat Lee', UserRole.HiringManager, 'pat1@acme.test'),
  user('gh-hm-9', 'Pat Lee', UserRole.HiringManager, 'pat2@acme.test'),
  user('gh-hm-unknown', 'Unassigned', UserRole.HiringManager, null),
];

const req = (req_id: string, extra: Partial<Requisition> = {}): Requisition => ({
  req_id, req_title: 'Engineer', function: 'Northstar', job_family: null, level: null, location_type: 'Remote' as Requisition['location_type'],
  location_region: 'US', location_city: null, comp_band_min: null, comp_band_max: null, opened_at: new Date('2026-01-05T00:00:00Z'),
  closed_at: null, status: 'Open' as Requisition['status'], hiring_manager_id: 'gh-hm-1', recruiter_id: 'gh-recruiter-7', ...extra,
} as Requisition);

const REQS: Requisition[] = [
  req('gh-job-100', { req_number: 'JR12345', raw_data: { requisition_id: 'JR12345', gh_job_id: 100 } }),
  req('gh-job-200', { function: 'GAMMA', cost_center: 'CC-77', hiring_manager_id: 'gh-hm-2', raw_data: { gh_job_id: '200' } }),
  req('gh-job-300', { function: 'Northstar', cost_center: 'CC-88', hiring_manager_id: 'gh-hm-3' }),
];

// Odile → Bastian → Desmond in the chart; Bastian's node matches gh-hm-2, Desmond's matches gh-hm-3, Odile's by email.
const CHART: OrgStructurePayload = {
  schemaVersion: 2, asOf: '2026-10-01', sourceName: 'Workday',
  nodes: [
    { id: 'n1', parentId: null, name: 'Odile Whitfield', title: 'VP', location: null, employeeId: '1', email: 'odile@acme.test', kind: 'person' },
    { id: 'n2', parentId: 'n1', name: 'Bastian Ferraro', title: 'Dir', location: null, employeeId: '2', email: 'bastian@acme.test', kind: 'person' },
    { id: 'n3', parentId: 'n2', name: 'Desmond Okafor', title: 'Mgr', location: null, employeeId: '3', email: null, kind: 'person' },
  ],
  matches: { n2: 'gh-hm-2', n3: ['gh-hm-3'] },
};

const LABELS: Record<string, string> = { 'gh-hm-1': 'Manager 1', 'gh-hm-2': 'Manager 2', 'gh-hm-3': 'Manager 3', 'gh-recruiter-7': 'Recruiter 4', 'gh-recruiter-1': 'Recruiter 1' };

function ctx(overrides: Partial<ScopeContext> = {}): ScopeContext {
  return {
    users: USERS, requisitions: REQS, orgStructure: CHART, showPeopleNames: false, timezone: 'UTC',
    now: new Date('2026-10-09T15:00:00Z'), anonLabels: id => LABELS[id], ...overrides,
  };
}

function ok(result: ReturnType<typeof resolveScope>) {
  if (!result.ok) throw new Error(result.error);
  return result.scope;
}

describe('people', () => {
  test('a hiring manager resolves by name, email or id to their gh-hm record only', () => {
    for (const input of ['Odile Whitfield', 'odile@acme.test', 'gh-hm-1', ' odile whitfield ']) {
      const scope = ok(resolveScope({ hiring_managers: [input] }, ctx()));
      expect(scope.hiringManagerIds).toEqual(['gh-hm-1']);
      expect(scope.filters.hiringManagerIds).toEqual(['gh-hm-1']);
      expect(scope.recruiterIds).toEqual([]);
    }
  });

  test('aliases collapse: the recruiter record of the same email resolves the recruiter filter, never crossed', () => {
    const scope = ok(resolveScope({ recruiters: ['gh-hm-1'] }, ctx()));
    expect(scope.recruiterIds).toEqual(['gh-recruiter-1']);
    expect(scope.hiringManagerIds).toEqual([]);
  });

  test('employment labels are ignored on both sides', () => {
    expect(ok(resolveScope({ hiring_managers: ['Bastian Ferraro'] }, ctx())).hiringManagerIds).toEqual(['gh-hm-2']);
    expect(ok(resolveScope({ hiring_managers: ['bastian ferraro (contractor)'] }, ctx())).hiringManagerIds).toEqual(['gh-hm-2']);
  });

  test('a recruiter named as a hiring manager is an error, not a silent cross', () => {
    const result = resolveScope({ hiring_managers: ['Ana Ruiz'] }, ctx());
    expect(result).toEqual({ ok: false, error: '"Ana Ruiz" is not a hiring manager in PlatoVue.', code: 'unknown_person', param: 'hiring_managers' });
  });

  test('a name shared by two people is an error that asks for an email or id', () => {
    const result = resolveScope({ hiring_managers: ['Pat Lee'] }, ctx());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/more than one person/);
    expect(ok(resolveScope({ hiring_managers: ['pat2@acme.test'] }, ctx())).hiringManagerIds).toEqual(['gh-hm-9']);
  });

  test('an unknown name is an error; suggestions only when people names are on', () => {
    const off = resolveScope({ hiring_managers: ['Odile Whitfeld'] }, ctx());
    expect(off).toEqual({ ok: false, error: 'No hiring manager matched "Odile Whitfeld". Turn on people names under Settings → Organization to see suggestions.', code: 'unknown_person', param: 'hiring_managers' });
    const on = resolveScope({ hiring_managers: ['Odile Whitfeld'] }, ctx({ showPeopleNames: true }));
    expect(on).toEqual({ ok: false, error: 'No hiring manager matched "Odile Whitfeld". Closest: Odile Whitfield', code: 'unknown_person', param: 'hiring_managers' });
    const nothingClose = resolveScope({ recruiters: ['Zzzzzzzzz Qqqqq'] }, ctx({ showPeopleNames: true }));
    expect(nothingClose).toEqual({ ok: false, error: 'No recruiter matched "Zzzzzzzzz Qqqqq".', code: 'unknown_person', param: 'recruiters' });
  });

  test('the echo carries ids and anonymized labels; names only when the setting is on', () => {
    const off = ok(resolveScope({ hiring_managers: ['Odile Whitfield'], recruiters: ['Ana Ruiz'] }, ctx()));
    expect(off.echo.hiring_managers).toEqual([{ input: 'Odile Whitfield', matched: [{ id: 'gh-hm-1', anonymized_label: 'Manager 1' }] }]);
    expect(off.echo.recruiters).toEqual([{ input: 'Ana Ruiz', matched: [{ id: 'gh-recruiter-7', anonymized_label: 'Recruiter 4' }] }]);
    const on = ok(resolveScope({ hiring_managers: ['Odile Whitfield'] }, ctx({ showPeopleNames: true })));
    expect(on.echo.hiring_managers[0].matched[0].name).toBe('Odile Whitfield');
  });

  test('names-off scan: no user name or email appears anywhere in a resolved echo except the caller\'s own input', () => {
    const scope = ok(resolveScope({ hiring_managers: ['gh-hm-1', 'gh-hm-2'], recruiters: ['gh-recruiter-7'], include_reports: true, departments: ['GAMMA'] }, ctx()));
    const json = JSON.stringify(scope.echo);
    for (const u of USERS) {
      if (u.user_id === 'gh-hm-unknown') continue;
      expect(json).not.toContain(u.name.replace(/ \(on leave\)$/, ''));
      if (u.email) expect(json).not.toContain(u.email);
    }
  });
});

describe('include_reports', () => {
  test('walks the chart from the named manager and keeps every matched hiring-manager record below', () => {
    const scope = ok(resolveScope({ hiring_managers: ['Odile Whitfield'], include_reports: true }, ctx()));
    expect([...scope.hiringManagerIds].sort()).toEqual(['gh-hm-1', 'gh-hm-2', 'gh-hm-3']);
    expect(scope.echo.include_reports).toEqual({ requested: true, managers_after_expansion: 3 });
    const bastian = ok(resolveScope({ hiring_managers: ['Bastian Ferraro'], include_reports: true }, ctx()));
    expect([...bastian.hiringManagerIds].sort()).toEqual(['gh-hm-2', 'gh-hm-3']);
  });

  test('a manager not in the chart is an error; the error names them only when names are on', () => {
    const off = resolveScope({ hiring_managers: ['pat1@acme.test'], include_reports: true }, ctx());
    expect(off).toEqual({ ok: false, error: 'That manager is not in the organization chart, so include_reports cannot follow their reporting line.', code: 'not_in_org_chart', param: 'include_reports' });
    const on = resolveScope({ hiring_managers: ['pat1@acme.test'], include_reports: true }, ctx({ showPeopleNames: true }));
    expect(on.ok).toBe(false);
    if (!on.ok) expect(on.error).toMatch(/"pat1@acme.test" is not in the organization chart/);
  });

  test('without a published chart, or without a manager, include_reports is an error', () => {
    expect(resolveScope({ hiring_managers: ['Odile Whitfield'], include_reports: true }, ctx({ orgStructure: null })).ok).toBe(false);
    expect(resolveScope({ include_reports: true }, ctx()).ok).toBe(false);
  });
});

describe('departments and requisitions', () => {
  test('departments match function or cost center, case-insensitively, and echo the field', () => {
    const fn = ok(resolveScope({ departments: ['northstar'] }, ctx()));
    expect(fn.filters.functions).toEqual(['Northstar']);
    expect(fn.filters.costCenters).toBeUndefined();
    expect(fn.echo.departments).toEqual([{ input: 'northstar', field: 'function', value: 'Northstar' }]);
    const cc = ok(resolveScope({ departments: ['cc-77'] }, ctx()));
    expect(cc.filters.costCenters).toEqual(['CC-77']);
    expect(cc.echo.departments[0].field).toBe('cost_center');
  });

  test('mixing departments and cost centers, or an unknown department, is an error', () => {
    expect(resolveScope({ departments: ['Northstar', 'CC-77'] }, ctx()).ok).toBe(false);
    const unknown = resolveScope({ departments: ['Nrthstar'] }, ctx());
    expect(unknown).toEqual({ ok: false, error: 'No department or cost center matched "Nrthstar". Closest: Northstar', code: 'unknown_department', param: 'departments' });
  });

  test('req_ids resolve by req_id, bare job number, JR number, raw requisition id or raw job id', () => {
    for (const input of ['gh-job-100', '100', 'JR12345', 'jr12345']) {
      const scope = ok(resolveScope({ req_ids: [input] }, ctx()));
      expect([...scope.reqIds!]).toEqual(['gh-job-100']);
      expect(scope.echo.req_ids).toEqual([{ input, req_id: 'gh-job-100', req_number: 'JR12345' }]);
    }
    expect([...ok(resolveScope({ req_ids: ['200'] }, ctx())).reqIds!]).toEqual(['gh-job-200']);
    expect(resolveScope({ req_ids: ['JR99999'] }, ctx()).ok).toBe(false);
    expect(ok(resolveScope({}, ctx())).reqIds).toBeNull();
  });
});

describe('dates and timezones', () => {
  test('whole days in UTC', () => {
    const { start, end } = zonedDayBounds('2026-10-09', 'UTC');
    expect(start.toISOString()).toBe('2026-10-09T00:00:00.000Z');
    expect(end.toISOString()).toBe('2026-10-09T23:59:59.999Z');
  });

  test('whole days in Los Angeles, including the DST change on 2026-11-01 (a 25-hour day)', () => {
    const before = zonedDayBounds('2026-10-31', 'America/Los_Angeles');
    expect(before.start.toISOString()).toBe('2026-10-31T07:00:00.000Z');
    expect(before.end.toISOString()).toBe('2026-11-01T06:59:59.999Z');
    const change = zonedDayBounds('2026-11-01', 'America/Los_Angeles');
    expect(change.start.toISOString()).toBe('2026-11-01T07:00:00.000Z');
    expect(change.end.toISOString()).toBe('2026-11-02T07:59:59.999Z');
    expect(change.end.getTime() - change.start.getTime() + 1).toBe(25 * 3600 * 1000);
    const spring = zonedDayBounds('2026-03-08', 'America/Los_Angeles');
    expect(spring.end.getTime() - spring.start.getTime() + 1).toBe(23 * 3600 * 1000);
  });

  test('start_date and end_date become the range; a bad or reversed date is an error', () => {
    const scope = ok(resolveScope({ start_date: '2026-09-01', end_date: '2026-09-30' }, ctx({ timezone: 'America/Los_Angeles' })));
    expect(scope.filters.dateRange.startDate.toISOString()).toBe('2026-09-01T07:00:00.000Z');
    expect(scope.filters.dateRange.endDate.toISOString()).toBe('2026-10-01T06:59:59.999Z');
    expect(scope.echo.date_range).toEqual({ start: '2026-09-01', end: '2026-09-30' });
    expect(scope.echo.timezone).toBe('America/Los_Angeles');
    expect(resolveScope({ start_date: '2026-09-31', end_date: '2026-10-01' }, ctx()).ok).toBe(false);
    expect(resolveScope({ start_date: '2026-10-02', end_date: '2026-10-01' }, ctx()).ok).toBe(false);
    expect(resolveScope({ start_date: '2026-10-01' }, ctx()).ok).toBe(false);
  });

  test('the default range is the dashboard\'s: N days back at the same wall-clock time, to the end of today in the org day', () => {
    const now = new Date('2026-10-09T03:30:00Z'); // 2026-10-08 20:30 in Los Angeles
    const la = defaultDateRange(now, 'America/Los_Angeles', 90);
    expect(zonedDateString(la.endDate, 'America/Los_Angeles')).toBe('2026-10-08');
    expect(la.endDate.toISOString()).toBe('2026-10-09T06:59:59.999Z');
    expect(zonedDateString(la.startDate, 'America/Los_Angeles')).toBe('2026-07-10');
    const utc = ok(resolveScope({}, ctx({ now })));
    expect(utc.echo.date_range).toEqual({ start: '2026-07-11', end: '2026-10-09' });
    const year = ok(resolveScope({ period: 'last_365d' }, ctx({ now })));
    expect(year.echo.date_range.start).toBe('2025-10-09');
  });

  test('an unknown timezone falls back to UTC', () => {
    expect(ok(resolveScope({}, ctx({ timezone: 'Mars/Olympus' }))).timezone).toBe('UTC');
  });
});

describe('helpers', () => {
  test('closestMatches prefers shared words, then edit distance, and returns nothing for nothing close', () => {
    expect(closestMatches('Odile Whitfeld', ['Odile Whitfield', 'Bastian Ferraro', 'Desmond Okafor'])).toEqual(['Odile Whitfield']);
    expect(closestMatches('Whitfield', ['Odile Whitfield', 'Sunil Rao', 'Desmond Okafor'])).toEqual(['Odile Whitfield']);
    expect(closestMatches('Bastian', ['Greta Booth', 'Bastian Ferraro', 'Odile Whitfield'])).toEqual(['Bastian Ferraro']);
    expect(closestMatches('Zzzzzzzz', ['Odile Whitfield'])).toEqual([]);
  });

  test('anonLabelsFrom reads the pack maps, managers first', () => {
    const labels = anonLabelsFrom({ recruiters: new Map([['u1', 'Recruiter 9']]), hms: new Map([['u1', 'Manager 2']]), reverse: new Map() });
    expect(labels('u1')).toBe('Manager 2');
    expect(labels('u2')).toBeUndefined();
  });

  test('deep link params use the address bar\'s names, one entry per value', () => {
    const scope = ok(resolveScope({ hiring_managers: ['Odile Whitfield'], include_reports: true, recruiters: ['Ana Ruiz'], departments: ['Northstar'], start_date: '2026-09-01', end_date: '2026-09-30' }, ctx()));
    const params = new URLSearchParams(scopeDeepLinkParams(scope));
    expect(params.getAll('hms').sort()).toEqual(['gh-hm-1', 'gh-hm-2', 'gh-hm-3']);
    expect(params.getAll('recruiters')).toEqual(['gh-recruiter-7']);
    expect(params.getAll('functions')).toEqual(['Northstar']);
    expect(params.get('start')).toBe('2026-09-01');
    expect(params.get('end')).toBe('2026-09-30');
    expect(scopeHasDimensionFilters(scope)).toBe(true);
    expect(scopeHasDimensionFilters(ok(resolveScope({ start_date: '2026-09-01', end_date: '2026-09-30' }, ctx())))).toBe(false);
  });
});
