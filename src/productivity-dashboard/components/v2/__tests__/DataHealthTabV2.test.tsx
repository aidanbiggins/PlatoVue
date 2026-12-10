import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { DataHealthTabV2 } from '../DataHealthTabV2';
import type { OutreachSnapshot } from '../../../types/outreach';
import { CandidateDisposition, EventType, RequisitionStatus, UserRole } from '../../../types';
import { DEFAULT_CONFIG } from '../../../types/config';
import { configureAtsLinks } from '../../../services/atsLinks';
import { assessAllReqHealth } from '../../../services/reqHealthService';
import { ReqHealthStatus } from '../../../types/dataHygieneTypes';
import { RECORDED_SITTING_LABEL } from '../../../services/interviewCalendarService';
import { DATA_HEALTH_PAGE_HELP } from '../../../help/pageHelp';
import { DATA_HEALTH_TILE_HELP } from '../kpiTileHelp';
import { hiringManagerPath, recruiterPath, rolePath } from '../../../routes/entityPaths';

// Person names on this screen go through the masking provider; these tests
// assert on the real names, so masking is a pass-through here.
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));

jest.mock('../../../hooks/useSoWhat', () => ({
  useSoWhatRegister: jest.fn(),
}));

// Juicebox outreach: the store's snapshot is set per test; by default there
// is none to read (no organization), so the panel and the pack block are absent.
let mockJuiceboxSnapshot: OutreachSnapshot | null = null;
let mockIsAdmin = false;
jest.mock('../../../hooks/useJuiceboxDataHealth', () => ({
  useJuiceboxDataHealth: () => {
    const { buildOutreachSummary } = jest.requireActual('../../../services/outreachService');
    const { juiceboxHealthFacts, juiceboxHeldWindow } = jest.requireActual('../../../services/juiceboxDataHealth');
    const now = new Date('2026-09-30T15:00:00Z');
    const snapshot = mockJuiceboxSnapshot ?? {
      orgId: null, available: false, connection: null, connectionError: null, rows: null, weeks: null,
      rowsError: null, checkedAt: null, loadedAt: null, rowsSyncedAt: null,
    };
    const summary = buildOutreachSummary({ snapshot, window: juiceboxHeldWindow(snapshot, now), filters: null, users: [], now });
    return { summary, facts: juiceboxHealthFacts(summary) };
  },
}));
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ canManageMembers: mockIsAdmin, currentOrg: null }) }));

// The screen reads the shared readiness rule (hooks/useMetricsReadiness) from
// the dashboard context so it can pulse instead of claiming "No requisitions"
// mid-load. These tests assert the settled state, so the mock reports ready.
// The org config is set per test (the scorecard-only switch); by default it is
// the saved shape with nothing set, which every reader treats as on.
let mockDashboardConfig: Record<string, unknown> = {};
// The store's booked kits (the context's bookedKits); undefined: the events given are asked.
let mockBookedKits: ReadonlySet<string> | undefined;
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: {
      dataStore: { requisitions: [], candidates: [], users: [], config: mockDashboardConfig },
      isLoading: false,
      workerCCDone: true,
    },
    bookedKits: mockBookedKits,
  }),
}));

class MockIntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

Object.defineProperty(window, 'IntersectionObserver', {
  writable: true,
  value: MockIntersectionObserver,
});

Object.defineProperty(global, 'IntersectionObserver', {
  writable: true,
  value: MockIntersectionObserver,
});

const baseFilters = {
  dateRange: {
    startDate: new Date('2025-12-01T00:00:00.000Z'),
    endDate: new Date('2026-03-08T23:59:59.999Z'),
  },
  useWeighted: false,
  normalizeByLoad: false,
};

function makeReq(overrides: Partial<any> = {}) {
  return {
    req_id: 'REQ-1',
    req_title: 'Help Desk Analyst I',
    recruiter_id: 'rec-1',
    hiring_manager_id: 'hm-1',
    status: RequisitionStatus.Open,
    function: 'Support',
    job_family: 'Customer Support',
    level: 'IC2',
    location_region: 'NA',
    opened_at: new Date('2026-01-10T00:00:00.000Z'),
    closed_at: null,
    ...overrides,
  };
}

function makeCandidate(overrides: Partial<any> = {}) {
  return {
    candidate_id: 'cand-1',
    req_id: 'REQ-1',
    name: 'Jane Doe',
    current_stage: 'Screen',
    current_stage_entered_at: new Date('2026-02-15T00:00:00.000Z'),
    applied_at: new Date('2026-02-01T00:00:00.000Z'),
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    first_contacted_at: null,
    source: 'Referral',
    disposition: CandidateDisposition.Active,
    ...overrides,
  };
}

function makeUser(overrides: Partial<any> = {}) {
  return {
    user_id: 'rec-1',
    name: 'Recruiter Alpha',
    role: UserRole.Recruiter,
    team: null,
    manager_user_id: null,
    email: null,
    ...overrides,
  };
}

describe('DataHealthTabV2 filters', () => {
  it('scopes requisition rows to the selected recruiter filter', () => {
    render(
      <DataHealthTabV2
        requisitions={[
          makeReq({ req_id: 'REQ-A', req_title: 'Filtered Req', recruiter_id: 'rec-1' }),
          makeReq({ req_id: 'REQ-B', req_title: 'Other Req', recruiter_id: 'rec-2', hiring_manager_id: 'hm-2' }),
        ]}
        candidates={[
          makeCandidate({ candidate_id: 'cand-a', req_id: 'REQ-A' }),
          makeCandidate({ candidate_id: 'cand-b', req_id: 'REQ-B' }),
        ]}
        events={[]}
        users={[
          makeUser({ user_id: 'rec-1', name: 'Recruiter Alpha' }),
          makeUser({ user_id: 'rec-2', name: 'Recruiter Delta' }),
          makeUser({ user_id: 'hm-1', name: 'HM One', role: UserRole.HiringManager }),
          makeUser({ user_id: 'hm-2', name: 'HM Two', role: UserRole.HiringManager }),
        ]}
        filters={{ ...baseFilters, recruiterIds: ['rec-1'] }}
        stageMapping={DEFAULT_CONFIG.stageMapping}
        excludedReqIds={new Set()}
        onToggleExclusion={jest.fn()}
      />
    );

    // The req shows in requisition health (and its candidate in ghost candidates).
    const healthTable = screen.getByRole('table', { name: 'Requisition health' });
    expect(within(healthTable).getByText('Filtered Req')).toBeTruthy();
    expect(screen.queryByText('Other Req')).toBeNull();
  });

  it('shows empty-state row when filters exclude all requisitions', () => {
    render(
      <DataHealthTabV2
        requisitions={[makeReq({ req_id: 'REQ-A', recruiter_id: 'rec-1' })]}
        candidates={[makeCandidate({ candidate_id: 'cand-a', req_id: 'REQ-A' })]}
        events={[]}
        users={[
          makeUser({ user_id: 'rec-1', name: 'Recruiter Alpha' }),
          makeUser({ user_id: 'hm-1', name: 'HM One', role: UserRole.HiringManager }),
        ]}
        filters={{ ...baseFilters, recruiterIds: ['rec-missing'] }}
        stageMapping={DEFAULT_CONFIG.stageMapping}
        excludedReqIds={new Set()}
        onToggleExclusion={jest.fn()}
      />
    );

    expect(screen.getByText('No requisition matches the current health filter.')).toBeTruthy();
  });
});

describe('DataHealthTabV2 date sequence issues', () => {
  const users = [
    makeUser({ user_id: 'rec-1', name: 'Recruiter Alpha' }),
    makeUser({ user_id: 'hm-1', name: 'HM One', role: UserRole.HiringManager }),
  ];

  function renderTab(candidates: any[], requisitions: any[] = [makeReq({ req_number: 'JR100' })]) {
    return render(
      <DataHealthTabV2
        requisitions={requisitions}
        candidates={candidates}
        events={[]}
        users={users}
        filters={{ ...baseFilters }}
        stageMapping={DEFAULT_CONFIG.stageMapping}
        excludedReqIds={new Set()}
        onToggleExclusion={jest.fn()}
      />
    );
  }

  it('lists the rule with its count and effect, and drills into the offending record', () => {
    renderTab([
      makeCandidate({
        candidate_id: 'cand-bad',
        offer_extended_at: new Date('2026-01-05T00:00:00.000Z'),
      }),
    ]);

    const ruleCell = screen.getByText('Offer extended before application');
    expect(screen.getByText('Excluded from time-to-offer')).toBeTruthy();

    // No drill-down until the rule row is selected. (The candidate is also a
    // ghost, so it shows in that table; the drill-down is its own table.)
    const drillDown = () => screen.queryByRole('table', { name: 'Offer extended before application records' });
    expect(drillDown()).toBeNull();

    fireEvent.click(ruleCell);

    expect(within(drillDown()!).getByText('cand-bad')).toBeTruthy();
    expect(within(drillDown()!).getByText('JR100')).toBeTruthy();
  });

  it('shows a dash for a rule with nothing to evaluate', () => {
    renderTab([makeCandidate({ candidate_id: 'cand-clean' })]);

    // No candidate carries an offer or a hire date, so those rules read "—".
    const table = screen.getByRole('table', { name: /date sequence issues/i });
    const dashes = Array.from(table.querySelectorAll('td')).filter(td => td.textContent === '\u2014');
    expect(dashes.length).toBeGreaterThan(0);
  });
});

describe('DataHealthTabV2 Greenhouse links', () => {
  const users = [
    makeUser({ user_id: 'rec-1', name: 'Recruiter Alpha' }),
    makeUser({ user_id: 'hm-1', name: 'HM One', role: UserRole.HiringManager }),
  ];

  function renderTab(requisitions: any[]) {
    return render(
      <DataHealthTabV2
        requisitions={requisitions}
        candidates={requisitions.map((r, index) => makeCandidate({ candidate_id: `cand-${index}`, req_id: r.req_id }))}
        events={[]}
        users={users}
        filters={{ ...baseFilters }}
        stageMapping={DEFAULT_CONFIG.stageMapping}
        excludedReqIds={new Set()}
        onToggleExclusion={jest.fn()}
      />
    );
  }

  beforeEach(() => configureAtsLinks({ greenhouseAppHost: 'app2.greenhouse.io' }));
  afterEach(() => configureAtsLinks({ greenhouseAppHost: null }));

  it('links a requisition health row to its Greenhouse job, and leaves a CSV req unlinked', () => {
    renderTab([
      makeReq({ req_id: 'gh-job-4000001', req_number: 'JR900005', req_title: 'Synced from Greenhouse' }),
      makeReq({ req_id: 'REQ-1', req_number: null, req_title: 'Imported from a CSV' }),
    ]);

    const link = screen.getByRole('link', { name: 'Open JR900005 in Greenhouse' }) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://app2.greenhouse.io/sdash/4000001');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(screen.queryByRole('link', { name: 'Open REQ-1 in Greenhouse' })).toBeNull();
    expect(screen.getAllByText('REQ-1').length).toBeGreaterThan(0);
  });
});

describe('DataHealthTabV2 Juicebox outreach data', () => {
  const SYNCED_AT = '2026-09-30T13:00:00Z';
  const row = (o: Partial<any>) => ({
    week_start: '2026-09-21', recruiter_key: 'jb-casey', recruiter_email: 'casey@agency.test', recruiter_name: 'Casey Outside', enrolled_by: 'recruiter',
    contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
    searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
  });
  const READY: OutreachSnapshot = {
    orgId: 'org-1', available: true,
    connection: { connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null },
    connectionError: null,
    rows: [row({ contacted: 40 }), row({ week_start: '2026-09-14', enrolled_by: 'agent_auto', contacted: 12 })],
    weeks: [{ week_start: '2026-09-14', synced_at: SYNCED_AT, truncated: false }, { week_start: '2026-09-21', synced_at: SYNCED_AT, truncated: false }],
    rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT,
  };
  const users = [
    makeUser({ user_id: 'rec-1', name: 'Recruiter Alpha' }),
    makeUser({ user_id: 'hm-1', name: 'HM One', role: UserRole.HiringManager }),
  ];
  const renderTab = (filters: Record<string, unknown> = {}) => render(
    <MemoryRouter>
      <DataHealthTabV2
        requisitions={[makeReq({ req_id: 'REQ-A' })]}
        candidates={[makeCandidate({ candidate_id: 'cand-a', req_id: 'REQ-A' })]}
        events={[]}
        users={users}
        filters={{ ...baseFilters, ...filters }}
        stageMapping={DEFAULT_CONFIG.stageMapping}
        excludedReqIds={new Set()}
        onToggleExclusion={jest.fn()}
      />
    </MemoryRouter>,
  );
  const { useSoWhatRegister } = jest.requireMock('../../../hooks/useSoWhat') as { useSoWhatRegister: jest.Mock };
  const lastPack = () => useSoWhatRegister.mock.calls[useSoWhatRegister.mock.calls.length - 1][0];

  afterEach(() => { mockJuiceboxSnapshot = null; mockIsAdmin = false; });

  it('shows no Juicebox panel and no pack block where Juicebox is not available', () => {
    renderTab();
    expect(screen.queryByText('Juicebox outreach data')).toBeNull();
    expect(lastPack().data.juicebox).toBeUndefined();
  });

  it('mounts the panel after the hygiene diagnostics, and leaves the hygiene score as it was', () => {
    const before = renderTab();
    const score = lastPack().data.hygiene_score;
    const scoreCard = screen.getByText('Data hygiene score').parentElement!.textContent;
    before.unmount();

    mockJuiceboxSnapshot = READY;
    renderTab();
    const panel = screen.getByText('Juicebox outreach data');
    const follows = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(screen.getByText('Data hygiene score'), panel)).toBe(true);
    // A connector's state, not a hygiene finding: it follows the diagnostics.
    expect(follows(screen.getByRole('heading', { name: 'Date sequence issues' }), panel)).toBe(true);
    expect(follows(screen.getByRole('heading', { name: 'Requisition health' }), panel)).toBe(true);
    expect(lastPack().data.hygiene_score).toBe(score);
    expect(screen.getByText('Data hygiene score').parentElement!.textContent).toBe(scoreCard);
  });

  it('adds a Juicebox block of counts to the fact pack, with no name or email', () => {
    mockJuiceboxSnapshot = READY;
    mockIsAdmin = true;
    renderTab();
    const block = lastPack().data.juicebox;
    expect(block).toMatchObject({ status: 'ok', weeks_held: 2, weeks_never_synced: 0, unmatched_users: 1, unmatched_put_into_outreach: 52 });
    const json = JSON.stringify(lastPack().data);
    expect(json).not.toContain('@');
    expect(json).not.toContain('Casey');
    expect(lastPack().valid_key_paths).toContain('juicebox.unmatched_users');
  });

  it("says the page's master filters do not narrow the Juicebox block", () => {
    mockJuiceboxSnapshot = READY;
    renderTab({ recruiterIds: ['rec-1'], functions: ['Operations'] });
    expect(lastPack().data.juicebox).toMatchObject({
      window: 'every week PlatoVue holds',
      filters_not_applied: ['Date range', 'Recruiters', 'Function'],
      // Every week held, whatever the Recruiters filter: the outside user still counts.
      unmatched_users: 1,
    });
  });

  it('shows the email column to admins and not to members', () => {
    mockJuiceboxSnapshot = READY;
    mockIsAdmin = true;
    const admin = renderTab();
    expect(screen.getByRole('columnheader', { name: /Email/ })).toBeTruthy();
    admin.unmount();
    mockIsAdmin = false;
    renderTab();
    expect(screen.queryByRole('columnheader', { name: /Email/ })).toBeNull();
  });
});

describe('DataHealthTabV2 true vs raw time to fill', () => {
  const { useSoWhatRegister } = jest.requireMock('../../../hooks/useSoWhat') as { useSoWhatRegister: jest.Mock };
  const lastPack = () => useSoWhatRegister.mock.calls[useSoWhatRegister.mock.calls.length - 1][0];

  it('reads only the hires dated in the master date range, and says so', () => {
    render(
      <MemoryRouter>
        <DataHealthTabV2
          requisitions={[makeReq({ req_id: 'REQ-A', opened_at: new Date('2025-11-01T00:00:00.000Z') })]}
          candidates={[
            // Hired inside the range: 70 days after the req opened.
            makeCandidate({
              candidate_id: 'hire-in', req_id: 'REQ-A', disposition: CandidateDisposition.Hired,
              applied_at: new Date('2025-11-05T00:00:00.000Z'), hired_at: new Date('2026-01-10T00:00:00.000Z'),
            }),
            // Hired before the range on a req still in scope: not in the sample.
            makeCandidate({
              candidate_id: 'hire-before', req_id: 'REQ-A', disposition: CandidateDisposition.Hired,
              applied_at: new Date('2025-11-05T00:00:00.000Z'), hired_at: new Date('2025-11-21T00:00:00.000Z'),
            }),
          ]}
          events={[]}
          users={[makeUser({ user_id: 'rec-1' }), makeUser({ user_id: 'hm-1', name: 'HM One', role: UserRole.HiringManager })]}
          filters={{ ...baseFilters }}
          stageMapping={DEFAULT_CONFIG.stageMapping}
          excludedReqIds={new Set()}
          onToggleExclusion={jest.fn()}
        />
      </MemoryRouter>,
    );
    // Raw is the in-range hire alone (both would give 45). With no events
    // the req is a zombie, so true has nothing left: null, not 0.
    expect(lastPack().data.ttf_comparison).toEqual({ raw_median_ttf: 70, adjusted_median_ttf: null });
    expect(screen.getByText(/hires in range/)).toBeTruthy();
  });
});

describe('DataHealthTabV2 requisition health population and tiles', () => {
  const users = [
    makeUser({ user_id: 'rec-1', name: 'Recruiter Alpha' }),
    makeUser({ user_id: 'hm-1', name: 'HM One', role: UserRole.HiringManager }),
  ];
  // An open req with no activity for months (a zombie), an open req opened a
  // month ago with a candidate moved two days ago (active; a req open 120+
  // days with one candidate would be at risk), an on-hold req (never
  // assessed, so outside the population) and a closed req (out of the
  // population). The range runs to today so the young req is in scope.
  const scopeFilters = { ...baseFilters, dateRange: { startDate: baseFilters.dateRange.startDate, endDate: new Date(Date.now() + 86400000) } };
  const reqs = [
    makeReq({ req_id: 'REQ-Z', req_title: 'Zombie Role' }),
    makeReq({ req_id: 'REQ-A', req_title: 'Active Role', opened_at: new Date(Date.now() - 30 * 86400000) }),
    makeReq({ req_id: 'REQ-H', req_title: 'On Hold Role', status: RequisitionStatus.OnHold }),
    makeReq({ req_id: 'REQ-C', req_title: 'Closed Role', status: RequisitionStatus.Closed, closed_at: new Date('2026-02-01T00:00:00.000Z') }),
  ];
  const defaultCandidates = [
    makeCandidate({ candidate_id: 'cand-z', req_id: 'REQ-Z' }),
    makeCandidate({ candidate_id: 'cand-a', req_id: 'REQ-A', current_stage_entered_at: new Date(Date.now() - 2 * 86400000) }),
  ];
  const { useSoWhatRegister } = jest.requireMock('../../../hooks/useSoWhat') as { useSoWhatRegister: jest.Mock };
  const lastPack = () => useSoWhatRegister.mock.calls[useSoWhatRegister.mock.calls.length - 1][0];
  const renderTab = (requisitions = reqs, candidates = defaultCandidates) => {
    const { EvidenceProvider } = jest.requireActual('../evidence');
    return render(
      <MemoryRouter>
        <EvidenceProvider>
          <DataHealthTabV2
            requisitions={requisitions}
            candidates={candidates}
            events={[]}
            users={users}
            filters={scopeFilters}
            stageMapping={DEFAULT_CONFIG.stageMapping}
            excludedReqIds={new Set()}
            onToggleExclusion={jest.fn()}
          />
        </EvidenceProvider>
      </MemoryRouter>,
    );
  };

  it('counts All and every status pill from the open population, so they add up', () => {
    renderTab();
    const filter = screen.getByRole('group', { name: 'Requisition health filter' });
    const labels = within(filter).getAllByRole('button').map(r => r.textContent);
    // The on-hold req is not assessed: it is neither in All nor Active.
    expect(labels).toEqual(['All open (2)', 'Active (1)', 'Zombie (1)']);
  });

  it('lists on-hold reqs apart as not assessed, never as Active', async () => {
    renderTab();
    const table = screen.getByRole('table', { name: 'Requisition health' });
    expect(within(table).queryByText('On Hold Role')).toBeNull();
    expect(within(table).queryByText('Closed Role')).toBeNull();
    expect(lastPack().data.req_health).toEqual({ active: 1, stalled: 0, zombie: 1, at_risk: 0, on_hold_not_assessed: 1 });

    // The on-hold count opens its rows.
    fireEvent.click(screen.getAllByRole('button', { name: '1 on hold, not assessed' })[0]);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toMatch(/On-hold reqs/);
    expect(dialog.textContent).toMatch(/On Hold Role|REQ-H/);
    expect(dialog.textContent).not.toMatch(/Zombie Role|REQ-Z|Active Role|REQ-A/);
  });

  it('opens the zombie reqs from the Zombie tile, like every other tile', async () => {
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: 'Zombie reqs: 1' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toMatch(/Zombie reqs/);
    expect(dialog.textContent).toMatch(/Zombie Role|REQ-Z/);
    expect(dialog.textContent).not.toMatch(/On Hold Role|REQ-H/);
    // The tile no longer narrows the table behind it.
    expect(within(screen.getByRole('table', { name: 'Requisition health' })).getByText('Active Role')).toBeTruthy();
  });

  it('opens the ghost candidates from the Ghost tile, and keeps their table on the page', async () => {
    renderTab();
    expect(screen.getByRole('table', { name: 'Ghost candidates' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Ghost candidates: / }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toMatch(/Abandoned · 30\+ days/);
    expect(dialog.textContent).toMatch(/Stagnant · 10–29 days/);
  });

  it('a req\'s title, recruiter and hiring manager open their pages; the row still opens the req\'s rows', async () => {
    function Where() {
      const location = useLocation();
      return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
    }
    const { EvidenceProvider } = jest.requireActual('../evidence');
    render(
      <MemoryRouter initialEntries={['/diagnose/data-health']}>
        <EvidenceProvider>
          <DataHealthTabV2 requisitions={reqs} candidates={defaultCandidates} events={[]} users={users} filters={scopeFilters} stageMapping={DEFAULT_CONFIG.stageMapping} excludedReqIds={new Set()} onToggleExclusion={jest.fn()} />
        </EvidenceProvider>
        <Where />
      </MemoryRouter>,
    );
    const where = () => screen.getByTestId('where').textContent;
    // The ghost list links its role and the req owner too (checked while on Data health:
    // once the role page is the address, a link to it is text).
    const ghosts = screen.getByRole('table', { name: 'Ghost candidates' });
    expect(within(ghosts).getAllByRole('button', { name: 'Zombie Role' }).length).toBeGreaterThan(0);
    expect(within(ghosts).getAllByRole('button', { name: 'Recruiter Alpha' }).length).toBeGreaterThan(0);
    const table = screen.getByRole('table', { name: 'Requisition health' });
    const zombie = within(table).getAllByRole('row').find(r => r.textContent?.includes('Zombie Role'))!;
    fireEvent.click(within(zombie).getByRole('button', { name: 'Recruiter Alpha' }));
    expect(where()).toBe(recruiterPath('rec-1'));
    fireEvent.click(within(zombie).getByRole('button', { name: 'HM One' }));
    expect(where()).toBe(hiringManagerPath('hm-1'));
    fireEvent.click(within(zombie).getByRole('button', { name: 'Zombie Role' }));
    expect(where()).toBe(rolePath('REQ-Z'));
    expect(screen.queryByRole('dialog')).toBeNull();
    // Any other cell still opens the req's rows.
    fireEvent.click(within(zombie).getAllByRole('cell')[4]);
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('names canonical stages and leaves a raw ATS stage in capitals as the ATS spells it', () => {
    renderTab(reqs, [
      makeCandidate({ candidate_id: 'cand-hm', req_id: 'REQ-Z', current_stage: 'HM_SCREEN' }),
      makeCandidate({ candidate_id: 'cand-lead', req_id: 'REQ-Z', current_stage: 'LEAD' }),
      makeCandidate({ candidate_id: 'cand-hr', req_id: 'REQ-Z', current_stage: 'HR' }),
      makeCandidate({ candidate_id: 'cand-tbd', req_id: 'REQ-Z', current_stage: 'TBD_REVIEW' }),
    ]);
    const table = screen.getByRole('table', { name: 'Ghost candidates' });
    expect(within(table).getByText('HM Screen')).toBeTruthy();
    expect(within(table).getByText('Lead')).toBeTruthy();
    expect(within(table).getByText('HR')).toBeTruthy();
    expect(within(table).queryByText('Hr')).toBeNull();
    expect(within(table).getByText('TBD_REVIEW')).toBeTruthy();
  });

  it('shows the hygiene score as unknown, not 0, when nothing is in scope', () => {
    renderTab([], []);
    const tile = screen.getByText('Data hygiene score').closest('.glass-panel') as HTMLElement;
    expect(within(tile).getByText('—')).toBeTruthy();
    expect(within(tile).queryByText('0')).toBeNull();
  });

  it('scores only the open reqs and their candidates: candidates on on-hold and closed reqs do not lift it', () => {
    // Reqs: 1 of 2 open reqs active (30). Candidates: cand-z is abandoned,
    // cand-a moved two days ago, so 1 of 2 is not stuck (20). Score 50.
    const { unmount } = renderTab();
    expect(lastPack().data.hygiene_score).toBe(50);
    unmount();

    // Two recently moved candidates on the on-hold and the closed req. Ghost
    // detection never checks them, so they are not counted as "not stuck"
    // (they made it 3 of 4 and the score 60).
    const recent = new Date(Date.now() - 2 * 86400000);
    renderTab(reqs, [
      ...defaultCandidates,
      makeCandidate({ candidate_id: 'cand-h', req_id: 'REQ-H', current_stage_entered_at: recent }),
      makeCandidate({ candidate_id: 'cand-c', req_id: 'REQ-C', current_stage_entered_at: recent }),
    ]);
    expect(lastPack().data.hygiene_score).toBe(50);
    const tile = screen.getByText('Data hygiene score').closest('.glass-panel') as HTMLElement;
    expect(within(tile).getByText('50')).toBeTruthy();
    // How the score is weighed is in the tile's help, not under the number.
    expect(within(tile).queryByText('Open reqs active (60%) and their active candidates not stuck (40%)')).toBeNull();
    expect(DATA_HEALTH_TILE_HELP.hygieneScore).toContain('active (60%)');
  });

  it('shows the hygiene score as unknown when no open req is in scope, never scoring on-hold reqs as healthy', () => {
    const onHoldAndClosed = reqs.filter(r => r.req_id === 'REQ-H' || r.req_id === 'REQ-C');
    renderTab(onHoldAndClosed, [makeCandidate({ candidate_id: 'cand-h', req_id: 'REQ-H', current_stage_entered_at: new Date(Date.now() - 2 * 86400000) })]);
    const tile = screen.getByText('Data hygiene score').closest('.glass-panel') as HTMLElement;
    expect(within(tile).getByText('—')).toBeTruthy();
    expect(within(tile).getByText('No open requisitions in scope')).toBeTruthy();
    expect(lastPack().data.hygiene_score).toBeNull();
    expect(lastPack().data_quality).toBe('INSUFFICIENT');
  });
});

describe('DataHealthTabV2 requisition health is as of today, whatever the date range', () => {
  const DAY = 86400000;
  const daysAgo = (n: number) => new Date(Date.now() - n * DAY);
  const users = [
    makeUser({ user_id: 'rec-1', name: 'Recruiter Alpha' }),
    makeUser({ user_id: 'hm-1', name: 'HM One', role: UserRole.HiringManager }),
  ];
  const event = (id: string, at: Date) => ({
    event_id: id, candidate_id: 'cand-1', req_id: 'REQ-1', event_type: EventType.STAGE_CHANGE,
    from_stage: null, to_stage: null, actor_user_id: 'rec-1', event_at: at, metadata_json: null,
  });
  // The req opened under 120 days ago, so one candidate does not make it at risk.
  const renderRange = (openedAt: Date, candidates: any[], events: any[], startDate: Date, endDate: Date) => {
    const { EvidenceProvider } = jest.requireActual('../evidence');
    return render(
      <MemoryRouter>
        <EvidenceProvider>
          <DataHealthTabV2
            requisitions={[makeReq({ req_id: 'REQ-1', req_title: 'Picker Role', opened_at: openedAt })]}
            candidates={candidates}
            events={events}
            users={users}
            filters={{ ...baseFilters, dateRange: { startDate, endDate } }}
            stageMapping={DEFAULT_CONFIG.stageMapping}
            excludedReqIds={new Set()}
            onToggleExclusion={jest.fn()}
          />
        </EvidenceProvider>
      </MemoryRouter>,
    );
  };
  const pills = () => within(screen.getByRole('group', { name: 'Requisition health filter' }))
    .getAllByRole('button').map(b => b.textContent);

  it('counts an event from before a 7-day range: 20 days idle is stalled, not a zombie', () => {
    // The candidate entered their stage 40 days ago; the last event was 20 days ago.
    const candidates = [makeCandidate({ candidate_id: 'cand-1', req_id: 'REQ-1', current_stage_entered_at: daysAgo(40) })];
    const events = [event('ev-1', daysAgo(20))];
    renderRange(daysAgo(60), candidates, events, daysAgo(7), new Date(Date.now() + DAY));

    expect(pills()).toEqual(['All open (1)', 'Stalled (1)']);
    expect(screen.getByRole('button', { name: 'Zombie reqs: 0' })).toBeTruthy();
    // The same count the service gives with every event (Overview, Command Center, On-Track).
    const all = assessAllReqHealth([makeReq({ req_id: 'REQ-1', opened_at: daysAgo(60) })] as any, candidates as any, events as any);
    expect(all.map(a => a.status)).toEqual([ReqHealthStatus.STALLED]);
  });

  it('counts an event after a range that ended in the past: 5 days idle is active', () => {
    const candidates = [makeCandidate({ candidate_id: 'cand-1', req_id: 'REQ-1', current_stage_entered_at: daysAgo(45) })];
    const events = [event('ev-1', daysAgo(5))];
    renderRange(daysAgo(90), candidates, events, daysAgo(150), daysAgo(60));

    expect(pills()).toEqual(['All open (1)', 'Active (1)']);
    expect(screen.getByRole('button', { name: 'Zombie reqs: 0' })).toBeTruthy();
  });

  it('writes activity today as "today", never "0d ago"', () => {
    const candidates = [makeCandidate({ candidate_id: 'cand-1', req_id: 'REQ-1', current_stage_entered_at: daysAgo(10) })];
    const events = [event('ev-1', new Date(Date.now() - 60000))];
    renderRange(daysAgo(90), candidates, events, daysAgo(150), new Date(Date.now() + DAY));

    const table = screen.getByRole('table', { name: /Requisition health/ });
    expect(within(table).getByText('today')).toBeTruthy();
    expect(within(table).queryByText('0d ago')).toBeNull();
  });
});

describe('DataHealthTabV2 stage history coverage', () => {
  const users = [makeUser({ user_id: 'rec-1', name: 'Recruiter Alpha' }), makeUser({ user_id: 'hm-1', name: 'HM One', role: UserRole.HiringManager })];
  const entry = (id: string, candidate: string, stage: string, at: string) => ({
    event_id: id, candidate_id: candidate, req_id: 'REQ-1', event_type: EventType.STAGE_CHANGE,
    from_stage: null, to_stage: stage, actor_user_id: 'rec-1', event_at: new Date(at), metadata_json: null,
  });
  // Two candidates at Onsite: Screen and Onsite entries recorded, the HM screen entry inferred.
  const candidates = ['cand-1', 'cand-2'].map(id => makeCandidate({ candidate_id: id, req_id: 'REQ-1', current_stage: 'ONSITE', current_stage_entered_at: new Date('2026-02-20T00:00:00.000Z') }));
  const events = candidates.flatMap(c => [entry(`${c.candidate_id}-s`, c.candidate_id, 'SCREEN', '2026-02-10T00:00:00.000Z'), entry(`${c.candidate_id}-o`, c.candidate_id, 'ONSITE', '2026-02-20T00:00:00.000Z')]);
  const renderTab = () => {
    const { EvidenceProvider } = jest.requireActual('../evidence');
    return render(
      <MemoryRouter>
        <EvidenceProvider>
          <DataHealthTabV2 requisitions={[makeReq()]} candidates={candidates} events={events} users={users} filters={{ ...baseFilters }} stageMapping={DEFAULT_CONFIG.stageMapping} excludedReqIds={new Set()} onToggleExclusion={jest.fn()} />
        </EvidenceProvider>
      </MemoryRouter>,
    );
  };

  it('lists the fully recorded stages after the gaps, and says so, instead of showing only the gaps', () => {
    renderTab();
    const table = screen.getByRole('table', { name: 'Stage history coverage' });
    const rows = within(table).getAllByRole('row').slice(1).map(r => within(r).getAllByRole('cell').map(c => c.textContent));
    const names = rows.map(r => r[0]);
    // Gaps first (no entry event for Applied or HM Screen), then the stages every candidate has an entry for.
    expect(names.slice(0, 2).sort()).toEqual(['Applied', 'HM Screen']);
    expect(names.slice(2).sort()).toEqual(['Onsite', 'Screen']);
    expect(rows.find(r => r[0] === 'Screen')!.slice(1, 4)).toEqual(['2', '0', '2']);
    // The order is said in the page's help and behind the section's "?", not under the section title.
    expect(screen.queryByText(/fully recorded stages? (is|are) listed after them in grey/)).toBeNull();
    expect(DATA_HEALTH_PAGE_HELP.howItWorks).toContain('stages with a gap come first, and fully recorded stages follow in grey');
    expect(screen.getByRole('button', { name: 'About Stage history coverage' })).toBeTruthy();
  });
});

describe('DataHealthTabV2 interviews recorded by scorecard only', () => {
  const DAY = 86400000;
  const daysAgo = (days: number, hour: number, minute = 0) => {
    const d = new Date(Date.now() - days * DAY);
    d.setHours(hour, minute, 0, 0);
    return d;
  };
  const users = [
    makeUser({ user_id: 'rec-1', name: 'Recruiter Alpha' }),
    makeUser({ user_id: 'hm-1', name: 'HM One', role: UserRole.HiringManager }),
    makeUser({ user_id: 'gh-hm-1', name: 'Ivy Interviewer', role: UserRole.HiringManager }),
    makeUser({ user_id: 'gh-hm-2', name: 'Hank Hiring', role: UserRole.HiringManager }),
    makeUser({ user_id: 'gh-hm-3', name: 'Nia Named', role: UserRole.HiringManager }),
  ];
  let seq = 0;
  // A scorecard with no booking anywhere on its candidate: the only record the interview happened.
  const card = (o: { candidate: string; interviewer: string; filed: Date; interviewed: Date | null; stage?: string; step?: number; name?: string }) => ({
    event_id: `card-${++seq}`,
    candidate_id: o.candidate,
    req_id: 'REQ-A',
    event_type: EventType.FEEDBACK_SUBMITTED,
    from_stage: null,
    to_stage: o.stage ?? 'SCREEN',
    actor_user_id: o.interviewer,
    event_at: o.filed,
    metadata_json: JSON.stringify({
      scorecard_id: 1000 + seq,
      interviewer_id: o.interviewer,
      gh_interview_id: o.step ?? 77,
      interview_name: o.name ?? 'Recruiter Screen',
      overall_recommendation: 'yes',
      ...(o.interviewed ? { interviewed_at: o.interviewed.toISOString() } : {}),
    }),
  });
  const kitBooked = (kit: string, i: number) => ({
    event_id: `kit-booked-${i}`, candidate_id: 'cand-elsewhere', req_id: 'REQ-ELSEWHERE', event_type: EventType.INTERVIEW_SCHEDULED,
    from_stage: null, to_stage: null, actor_user_id: 'gh-recruiter-9', event_at: daysAgo(200, 9),
    metadata_json: JSON.stringify({ interview_name: kit, cancelled_at: daysAgo(201, 9).toISOString() }),
  });
  const events = [
    card({ candidate: 'cand-a', interviewer: 'gh-hm-1', filed: daysAgo(3, 15, 30), interviewed: daysAgo(3, 12) }),
    // No interview day on the card: dated by its filing, and the row says so.
    card({ candidate: 'cand-b', interviewer: 'gh-hm-1', filed: daysAgo(5, 16), interviewed: null, stage: 'HM_SCREEN', step: 88, name: 'Hiring Manager Screen' }),
    card({ candidate: 'cand-c', interviewer: 'gh-hm-2', filed: daysAgo(10, 18), interviewed: daysAgo(10, 12), stage: 'ONSITE', step: 99, name: 'Onsite Loop' }),
    // Outside the 30-day window: on the calendar, not on this panel.
    card({ candidate: 'cand-d', interviewer: 'gh-hm-2', filed: daysAgo(45, 18), interviewed: daysAgo(45, 12) }),
    // Every kit above was booked on a role not loaded here (placed at no
    // stage, cancelled). A card for a kit never booked counts too, at its stage.
    ...['Recruiter Screen', 'Hiring Manager Screen', 'Onsite Loop'].map(kitBooked),
  ];
  const candidates = ['cand-a', 'cand-b', 'cand-c', 'cand-d', 'cand-e', 'cand-f'].map(id => makeCandidate({ candidate_id: id, req_id: 'REQ-A', name: `Person ${id}` }));
  const { useSoWhatRegister } = jest.requireMock('../../../hooks/useSoWhat') as { useSoWhatRegister: jest.Mock };
  const lastPack = () => useSoWhatRegister.mock.calls[useSoWhatRegister.mock.calls.length - 1][0];
  const renderTab = (evts: any[] = events) => {
    const { EvidenceProvider } = jest.requireActual('../evidence');
    return render(
      <MemoryRouter>
        <EvidenceProvider>
          <DataHealthTabV2
            requisitions={[makeReq({ req_id: 'REQ-A', req_number: 'JR100' })]}
            candidates={candidates}
            events={evts}
            users={users}
            filters={{ ...baseFilters }}
            stageMapping={DEFAULT_CONFIG.stageMapping}
            excludedReqIds={new Set()}
            onToggleExclusion={jest.fn()}
          />
        </EvidenceProvider>
      </MemoryRouter>,
    );
  };
  afterEach(() => { mockDashboardConfig = {}; mockBookedKits = undefined; });

  it('counts a card for a kit never booked anywhere at Greenhouse\'s stage (until an admin maps the step), whether or not the store\'s kit list is passed', async () => {
    const review = card({ candidate: 'cand-e', interviewer: 'gh-hm-3', filed: daysAgo(2, 9), interviewed: daysAgo(2, 12), stage: 'HM_SCREEN', step: 120, name: 'Application Review' });
    const { unmount } = renderTab([...events, review]);
    const table = await screen.findByRole('table', { name: 'Interviews recorded by scorecard only' });
    await within(table).findByText('Ivy Interviewer');
    await within(table).findByText('Nia Named');
    expect(screen.getByRole('button', { name: '4 interviews recorded by scorecard only: see the scorecards' })).toBeTruthy();
    unmount();
    // The view here is a slice (the Source filter); the store's kit list is carried but changes no count.
    mockBookedKits = new Set(['recruiter screen', 'hiring manager screen', 'onsite loop', 'application review']);
    renderTab([...events.filter(e => e.req_id !== 'REQ-ELSEWHERE'), review]);
    const sliced = await screen.findByRole('table', { name: 'Interviews recorded by scorecard only' });
    await within(sliced).findByText('Nia Named');
    expect(screen.getByRole('button', { name: '4 interviews recorded by scorecard only: see the scorecards' })).toBeTruthy();
  });

  it('lists one row per interviewer with their counts, most interviews first, and the total on the badge', async () => {
    renderTab();
    const table = await screen.findByRole('table', { name: 'Interviews recorded by scorecard only' });
    await within(table).findByText('Ivy Interviewer');
    const rows = within(table).getAllByRole('row').slice(1).map(r => within(r).getAllByRole('cell').map(c => c.textContent));
    expect(rows).toEqual([
      ['Ivy Interviewer', '2', '1', expect.any(String)],
      ['Hank Hiring', '1', '—', expect.any(String)],
    ]);
    // The old card is on the calendar, not in the window.
    expect(screen.getByRole('button', { name: '3 interviews recorded by scorecard only: see the scorecards' })).toBeTruthy();
    // The panel sits between stage history coverage and the date sequence rules.
    const follows = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(screen.getByRole('heading', { name: 'Interviews recorded by scorecard only' }), screen.getByRole('heading', { name: 'Date sequence issues' }))).toBe(true);
    expect(screen.queryByText('Not counted as held: the switch is off in Settings › Counting rules.')).toBeNull();
  });

  it('opens one scorecard row per card from a row, listed under the day the card names, with the recorded words', async () => {
    renderTab();
    fireEvent.click(await screen.findByRole('row', { name: 'Ivy Interviewer: 2 recorded by scorecard only' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Ivy Interviewer: recorded by scorecard only');
    expect(within(dialog).getByRole('columnheader', { name: /Interviewed on/ })).toBeTruthy();
    const dataRows = within(within(dialog).getByRole('table')).getAllByRole('row').slice(1);
    expect(dataRows).toHaveLength(2);
    expect(dialog.textContent?.split(RECORDED_SITTING_LABEL).length).toBe(3);
    expect(dialog.textContent?.split(', dated by scorecard submission').length).toBe(2);
    expect(dialog.textContent).not.toContain('Hank Hiring');
    // The card names a day at a placeholder noon: the drawer prints no clock time for it.
    expect(dialog.textContent?.split('time not recorded').length).toBe(3);
    expect(within(dialog).getByRole('table').textContent).not.toMatch(/\d{1,2}:\d{2}/);
  });

  it('opens every card from the badge', async () => {
    renderTab();
    fireEvent.click(await screen.findByRole('button', { name: '3 interviews recorded by scorecard only: see the scorecards' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(within(dialog).getByRole('table')).getAllByRole('row').slice(1)).toHaveLength(3);
    expect(dialog.textContent).toContain('Hank Hiring');
  });

  it('says when the organization does not count them as held, and still shows them', async () => {
    mockDashboardConfig = { countScorecardOnlyInterviews: false };
    renderTab();
    expect(screen.getByText('Not counted as held: the switch is off in Settings › Counting rules.')).toBeTruthy();
    const table = await screen.findByRole('table', { name: 'Interviews recorded by scorecard only' });
    await within(table).findByText('Ivy Interviewer');
    await waitFor(() => expect(lastPack().data.scorecard_only_interviews.counted_as_held).toBe(false));
  });

  it('carries counts by interviewer id to the fact pack, never names', async () => {
    renderTab();
    await waitFor(() => expect(lastPack().data.scorecard_only_interviews.total).toBe(3));
    expect(lastPack().data.scorecard_only_interviews).toEqual({
      window_days: 30,
      counted_as_held: true,
      total: 3,
      by_interviewer: [{ interviewer_id: 'gh-hm-1', interviews: 2 }, { interviewer_id: 'gh-hm-2', interviews: 1 }],
    });
    const json = JSON.stringify(lastPack().data);
    expect(json).not.toContain('Ivy');
    expect(json).not.toContain('Hank');
    expect(lastPack().valid_key_paths).toContain('scorecard_only_interviews.total');
  });

  it('reads the window by the day the card names, not its filing: a recent card naming an old day is out, an old card naming a recent day is in', async () => {
    renderTab([
      ...events,
      // Filed inside the window, naming a day outside it: on the calendar, not on this panel.
      card({ candidate: 'cand-e', interviewer: 'gh-hm-3', filed: daysAgo(4, 9), interviewed: daysAgo(40, 12), stage: 'ONSITE', step: 101, name: 'Onsite Loop' }),
      // Filed outside the window, naming a day inside it: counted, under that day.
      card({ candidate: 'cand-f', interviewer: 'gh-hm-3', filed: daysAgo(40, 9), interviewed: daysAgo(12, 12), stage: 'ONSITE', step: 102, name: 'Onsite Loop' }),
    ]);
    const table = await screen.findByRole('table', { name: 'Interviews recorded by scorecard only' });
    await within(table).findByText('Nia Named');
    expect(within(table).getByRole('row', { name: 'Nia Named: 1 recorded by scorecard only' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '4 interviews recorded by scorecard only: see the scorecards' })).toBeTruthy();
    // The window stays on screen (it is not the date range); how a card is dated is in the page's help.
    expect(screen.getByText('Last 30 days')).toBeTruthy();
    expect(screen.queryByText(/by the day the scorecard names/)).toBeNull();
    expect(DATA_HEALTH_PAGE_HELP.howItWorks).toContain('by the day the scorecard names (or its filing when the card names no day)');
    fireEvent.click(within(table).getByRole('row', { name: 'Nia Named: 1 recorded by scorecard only' }));
    const dialog = await screen.findByRole('dialog');
    const dataRows = within(within(dialog).getByRole('table')).getAllByRole('row').slice(1);
    expect(dataRows).toHaveLength(1);
    expect(dataRows[0].textContent).toContain('cand-f');
    expect(dataRows[0].textContent).not.toContain('cand-e');
    // Listed under the day the card names, with no clock for it.
    expect(dataRows[0].textContent).toContain('time not recorded');
  });

  it('says none in the window when every scorecard answers a booking', async () => {
    renderTab([]);
    expect(await screen.findByText('None in the last 30 days.')).toBeTruthy();
    await waitFor(() => expect(lastPack().data.scorecard_only_interviews.total).toBe(0));
  });
});
