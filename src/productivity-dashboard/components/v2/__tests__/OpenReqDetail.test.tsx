/**
 * The role detail body, shared by the Open req status drawer and the role
 * page: answer first at every width, and the role drawer's two summary tiles.
 *
 * Active applications is a number about people, so it opens the applications it
 * counted in the shared evidence drawer. Openings to fill counts requisition
 * records, not people: at every width it opens Openings & postings, which
 * lists each seat, as a role card's "N to fill" does.
 *
 * The sections are WAI-ARIA tabs: one Tab stop, arrows that wrap, Home and End,
 * and the panel tied to its tab.
 */
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { OpenReqDetail, OpenReqDetailBody } from '../OpenReqDetail';
import { buildOpenReqInventory, isOperationalSignal } from '../../../services/openReqStatusService';
import { buildOpenReqPipelineEvidence } from '../../../services/openReqPipelineEvidence';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Requisition } from '../../../types/entities';
import type { EvidenceRequest } from '../../../types/evidence';
import { POSTING_TRAFFIC_DAYS } from '../../../services/leaderViewService';
import { ROLE_PANEL_HELP } from '../../../help/pageHelp';
import { calendarDays } from '../../../../shared/calendarDays';

const mockOpenEvidence = jest.fn();
const mockJump = jest.fn();
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }), useEvidenceJump: () => mockJump }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: mockStore } }) }));
// useDashboard lives beside the context object; these screens import it from there.
jest.mock('../../../hooks/dashboardContextObject', () => ({
  ...jest.requireActual('../../../hooks/dashboardContextObject'),
  useDashboard: (...args: unknown[]) => jest.requireMock('../../../hooks/useDashboardContext').useDashboard(...args),
}));
jest.mock('../../common/overlay/GlassDrawer', () => ({
  GlassDrawer: ({ children, toolbar }: { children: React.ReactNode; toolbar?: React.ReactNode }) => <div>{toolbar && <div data-testid="drawer-toolbar">{toolbar}</div>}<div data-testid="drawer-body">{children}</div></div>,
}));
// The shared name label (its own tests cover names and masking): the id-derived label it falls back to.
jest.mock('../common/CandidateLabel', () => ({
  CandidateLabel: ({ candidateId }: { candidateId: string }) => `Application ${candidateId.replace(/^gh-app-/, '')}`,
  CandidateNamesScope: ({ children }: { children: unknown }) => children,
}));
jest.mock('../OpenReqActivityChart', () => ({ OpenReqActivityChart: () => <div data-testid="activity-chart" /> }));

const cutoff = new Date('2026-09-12T12:00:00');
const req = { req_id: 'role', req_number: 'REQ-1', req_title: 'Senior Software Engineer', status: RequisitionStatus.Open, hiring_manager_id: 'hm', raw_data: { openings: [{ id: 'one', status: 'open', opened_at: '2026-07-01', application_id: null }, { id: 'two', status: 'open', opened_at: '2026-07-01', application_id: null }] } } as unknown as Requisition;
const applications = Array.from({ length: 3 }, (unused, index) => ({
  candidate_id: `gh-app-${100 + index}`, ats_candidate_id: `${500 + index}`, name: 'Private name', req_id: 'role',
  disposition: CandidateDisposition.Active, current_stage: 'SCREEN', source: 'Referral',
  applied_at: index === 2 ? null : new Date(`2026-09-0${index + 1}T12:00:00`),
} as unknown as Candidate));
const mockStore = { requisitions: [req], users: [{ user_id: 'hm', name: 'Hiring manager' }], candidates: applications, config: DEFAULT_CONFIG };
const row = buildOpenReqInventory([req], applications, [], DEFAULT_CONFIG, cutoff)[0];
const lastRequest = (): EvidenceRequest => mockOpenEvidence.mock.calls[mockOpenEvidence.mock.calls.length - 1][0];
const renderDetail = () => render(<OpenReqDetail open selected={row} requisitions={[req]} events={[]} cutoff={cutoff} onClose={jest.fn()} onAfterClose={jest.fn()} />);
const evidence = buildOpenReqPipelineEvidence([req], applications, [], DEFAULT_CONFIG, cutoff)(row);
const SECTION_NAMES = ['Overview', 'Pipeline', 'Openings & postings'];
/** True when `first` comes before `second` in the document. */
const before = (first: Element, second: Element) => !!(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

const originalResizeObserver = global.ResizeObserver;
beforeAll(() => { global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver; });
afterAll(() => { global.ResizeObserver = originalResizeObserver; });
beforeEach(() => { mockOpenEvidence.mockReset(); mockStore.config = DEFAULT_CONFIG; });

it('shows both tile numbers in the compact two-up strip', () => {
  const { container } = renderDetail();
  const values = Array.from(container.querySelectorAll('.tabular-nums.text-xl')).map(element => element.textContent);
  expect(values).toEqual([String(row.remaining), '3']);
});

it('keeps the same nodes above the section tabs on every section, so the tabs never move under the pointer', () => {
  render(<OpenReqDetail open selected={row} requisitions={[req]} events={[]} cutoff={cutoff} evidence={evidence} onClose={jest.fn()} onAfterClose={jest.fn()} />);
  const sections = screen.getByRole('tablist', { name: 'Requisition detail sections' });
  const body = screen.getByTestId('drawer-body');
  // Every node that comes before the tabs, as the drawer first draws them.
  const above = () => Array.from(body.querySelectorAll('*')).filter(element => before(element, sections) && !element.contains(sections));
  const first = above();
  expect(first.length).toBeGreaterThan(0);
  for (const name of ['Pipeline', 'Openings & postings', 'Overview', 'Openings & postings', 'Pipeline']) {
    fireEvent.click(within(sections).getByRole('tab', { name }));
    expect(above()).toEqual(first);
    for (const tile of [/^Openings to fill: /, /^Active applications: /]) expect(before(screen.getByRole('button', { name: tile }), sections)).toBe(true);
  }
});

describe('the Open req status drawer, answer first', () => {
  const renderDrawer = () => render(<OpenReqDetail open selected={row} requisitions={[req]} events={[]} cutoff={cutoff} evidence={evidence} onClose={jest.fn()} onAfterClose={jest.fn()} purposeEditor={<div data-testid="purpose" />} />);

  it('reads Next step, then Pipeline at a glance, then the activity chart, then timing, with the purpose last', () => {
    renderDrawer();
    const next = screen.getByRole('heading', { name: 'Next step' });
    const glance = screen.getByRole('heading', { name: 'Pipeline at a glance' });
    const chart = screen.getByTestId('activity-chart');
    const timing = screen.getByRole('heading', { name: 'Timing & activity' });
    expect(before(next, glance)).toBe(true);
    expect(before(glance, chart)).toBe(true);
    expect(before(chart, timing)).toBe(true);
    expect(before(screen.getByText(/^Assessed /), screen.getByTestId('purpose'))).toBe(true);
    expect(screen.queryByText('The next useful conversation')).toBeNull();
  });

  it('puts the pipeline help and All stages in the panel header, with the brief key under the cells', () => {
    renderDrawer();
    expect(screen.getByRole('button', { name: 'How to read the pipeline cells' })).not.toBeNull();
    expect(screen.queryByText('How to read the cells')).toBeNull();
    expect(screen.queryByText('Active applications only; accepted offers are excluded.')).toBeNull();
    expect(screen.getByRole('list', { name: 'How to read the pipeline cells' })).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'All stages →' }));
    expect(screen.getByRole('tab', { name: 'Pipeline', selected: true })).not.toBeNull();
    // "All stages" is literally true: the Pipeline section opens on every stage, with a Stage column.
    expect(screen.getByRole('button', { name: /^All stages: 3 current/, pressed: true })).not.toBeNull();
    expect(screen.getByRole('table', { name: 'Applications on this role' })).not.toBeNull();
    expect(screen.getByRole('columnheader', { name: /^Stage/ })).not.toBeNull();
  });

  it('lands a cell click on that stage, not on All stages', () => {
    renderDrawer();
    // A cell opens its applications; the drawer's "View full stage details" lands on the Pipeline section at that stage.
    fireEvent.click(screen.getByRole('button', { name: /^Recruiter screen: 3 current/ }));
    act(() => lastRequest().actions?.[0].onSelect());
    expect(screen.getByRole('tab', { name: 'Pipeline', selected: true })).not.toBeNull();
    expect(screen.getByRole('button', { name: /^Recruiter screen: 3 current/, pressed: true })).not.toBeNull();
    expect(screen.getByRole('button', { name: /^All stages:/, pressed: false })).not.toBeNull();
  });

  it('keeps the purpose setting last on every section, after the panel', () => {
    renderDrawer();
    for (const name of SECTION_NAMES) {
      fireEvent.click(screen.getByRole('tab', { name }));
      expect(before(screen.getByRole('tabpanel'), screen.getByTestId('purpose'))).toBe(true);
    }
  });

  it('says a review queue up top, before the numbers', () => {
    mockStore.config = { ...DEFAULT_CONFIG, requisitionPurposes: { role: 'review_queue' } };
    renderDrawer();
    const line = screen.getByText('Talent pool / review queue: never counted in hiring columns, forecasts or benchmarks');
    expect(before(line, screen.getByRole('button', { name: /^Active applications: / }))).toBe(true);
  });
});

it('shows the condition badge beside Next step unless the page header carries it', () => {
  const flagged = { ...row, condition: 'Needs attention' as const };
  const body = (conditionInHeader?: boolean) => <OpenReqDetailBody view="overview" onViewChange={jest.fn()} showSections={false} selected={flagged} requisitions={[req]} events={[]} cutoff={cutoff} conditionInHeader={conditionInHeader} />;
  const { rerender } = render(body());
  expect(screen.getByText('Needs attention')).not.toBeNull();
  rerender(body(true));
  expect(screen.queryByText('Needs attention')).toBeNull();
});

it('shows one fill verdict: the Role coverage badge only where the page header carries no On-track plan status', () => {
  // A fully modeled pipeline with a 60% chance: coverage reads "Pipeline at risk".
  const graded = { ...evidence, projection: { active: 3, modeled: 3, feedbackModeled: 0, expectedAcceptances: 1, fillProbability: 0.6, arrivals: [] } };
  const body = (onTrackInHeader?: boolean, view: 'overview' | 'pipeline' = 'overview') => <OpenReqDetailBody view={view} onViewChange={jest.fn()} showSections={false} selected={row} requisitions={[req]} events={[]} cutoff={cutoff} evidence={graded} onTrackInHeader={onTrackInHeader} />;
  // Badges a sighted reader sees; the cells keep a screen-reader copy for their description.
  const shown = () => screen.queryAllByText(/^Role coverage · /).filter(element => !element.closest('.sr-only'));
  const { rerender } = render(body());
  expect(shown()).toHaveLength(1);
  rerender(body(true));
  expect(shown()).toHaveLength(0);
  // The Pipeline section follows the same rule.
  rerender(body(false, 'pipeline'));
  expect(shown()).toHaveLength(1);
  rerender(body(true, 'pipeline'));
  expect(shown()).toHaveLength(0);
});

it('opens the application behind Latest activity, and says why when the record names none', () => {
  const latest = applications[1];
  const body = (candidateId: string | null) => <OpenReqDetailBody view="overview" onViewChange={jest.fn()} showSections={false} selected={{ ...row, lastActivity: { at: new Date('2026-09-02T12:00:00'), label: 'Application received', candidateId } }} requisitions={[req]} events={[]} cutoff={cutoff} />;
  const { rerender } = render(body(latest.candidate_id));
  fireEvent.click(screen.getByRole('button', { name: /^Latest activity: Sep 2 · Application received/ }));
  expect(lastRequest().sections.flatMap(section => section.rows.map(evidenceRow => evidenceRow.candidateId))).toEqual([latest.candidate_id]);
  rerender(body(null));
  expect(screen.queryByRole('button', { name: /^Latest activity:/ })).toBeNull();
  expect(screen.getByText('Sep 2 · Application received').getAttribute('data-no-evidence')).toMatch(/names no application/);
  // An application outside the loaded data says that, not that there is none.
  rerender(body('gh-app-not-loaded'));
  expect(screen.getByText('Sep 2 · Application received').getAttribute('data-no-evidence')).toMatch(/not in the loaded data/);
});

it('shows the latest stage movement only when the data records one', () => {
  const body = (selected: typeof row) => <OpenReqDetailBody view="overview" onViewChange={jest.fn()} showSections={false} selected={selected} requisitions={[req]} events={[]} cutoff={cutoff} />;
  const { rerender } = render(body({ ...row, lastMovement: null }));
  expect(screen.queryByText('Latest stage movement')).toBeNull();
  expect(screen.getByText('Latest activity')).not.toBeNull();
  rerender(body({ ...row, lastMovement: new Date('2026-09-03T12:00:00') }));
  expect(screen.getByText('Latest stage movement')).not.toBeNull();
  expect(screen.getByText('Sep 3, 2026')).not.toBeNull();
});

describe('Openings & postings', () => {
  const seatReq = (openings: unknown[], extra: Record<string, unknown> = {}) => ({ ...req, openings_count: openings.length, raw_data: { openings }, ...extra } as unknown as Requisition);
  const hire = { ...applications[0], candidate_id: 'gh-app-900', ats_candidate_id: '9900', disposition: CandidateDisposition.Hired, offer_accepted_at: new Date('2026-08-20T12:00:00Z'), hired_at: new Date('2026-08-20T12:00:00Z'), planned_start_at: new Date('2026-10-05T00:00:00Z') } as unknown as Candidate;
  const renderOpenings = (seats: Requisition, candidates: Candidate[] = applications) => {
    mockStore.candidates = candidates;
    const seatRow = buildOpenReqInventory([seats], candidates, [], DEFAULT_CONFIG, cutoff)[0];
    const seatEvidence = buildOpenReqPipelineEvidence([seats], candidates, [], DEFAULT_CONFIG, cutoff)(seatRow);
    return render(<OpenReqDetailBody view="openings" onViewChange={jest.fn()} showSections={false} selected={seatRow} requisitions={[seats]} events={[]} cutoff={cutoff} evidence={seatEvidence} />);
  };
  afterEach(() => { mockStore.candidates = applications; });

  it('lists one row per seat by its own number, with state, dates, days open, who filled it and the planned start', () => {
    renderOpenings(seatReq([
      { id: 11, opening_id: 'JR900004', status: 'open', opened_at: '2026-07-01T12:00:00Z', closed_at: null, close_reason: null, application_id: null },
      { id: 12, opening_id: 'JR900012', status: 'closed', opened_at: '2026-07-01T12:00:00Z', closed_at: '2026-08-21T12:00:00Z', close_reason: 'Hire - New Headcount', application_id: 900 },
      { id: 13, opening_id: null, status: 'closed', opened_at: '2026-07-01T12:00:00Z', closed_at: '2026-07-11T12:00:00Z', close_reason: 'Cancelled', application_id: null },
    ]), [...applications, hire]);
    const table = screen.getByRole('table', { name: 'Openings on this role' });
    const rows = within(table).getAllByRole('row').slice(1).map(tableRow => Array.from(tableRow.querySelectorAll('td')).map(cell => cell.textContent));
    // Open first, then filled, then closed: the seat's number, else a dash (never the internal record id).
    expect(rows).toEqual([
      ['JR900004', 'Open', 'Jul 1, 2026', '—', String(calendarDays(cutoff, new Date('2026-07-01T12:00:00Z'))), '—', '—', '—'],
      ['JR900012', 'Filled', 'Jul 1, 2026', 'Aug 21, 2026', '51', 'Application 900', 'Oct 5, 2026', 'Hire - New Headcount'],
      ['—', 'Closed', 'Jul 1, 2026', 'Jul 11, 2026', '10', '—', '—', 'Cancelled'],
    ]);
    // The figures: the filled one opens the application on the seat.
    expect(screen.getByText((_, element) => element?.tagName === 'P' && element.textContent === '3 openings · 1 open · 1 filled · 1 closed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '1 filled. View the applications' }));
    expect(lastRequest().sections[0].rows.map(evidenceRow => evidenceRow.candidateId)).toEqual(['gh-app-900']);
    // A column sorts from its header.
    const days = () => within(table).getAllByRole('row').slice(1).map(tableRow => Number(tableRow.querySelectorAll('td')[4].textContent));
    fireEvent.click(within(table).getByRole('columnheader', { name: /Days open/ }));
    const once = days();
    fireEvent.click(within(table).getByRole('columnheader', { name: /Days open/ }));
    expect([once, days()].map(order => order.join())).toEqual(expect.arrayContaining(['10,51,73', '73,51,10']));
  });

  it('opens accepted offers no seat names from one line', () => {
    renderOpenings(seatReq([{ id: 11, opening_id: 'JR1', status: 'open', opened_at: '2026-07-01T12:00:00Z', application_id: null }]), [...applications, hire]);
    fireEvent.click(screen.getByRole('button', { name: '1 accepted offer on no opening →' }));
    expect(lastRequest().sections[0].rows.map(evidenceRow => evidenceRow.candidateId)).toEqual(['gh-app-900']);
  });

  it('says in one line when the role has no opening records, with the count the data reports', () => {
    const imported = { ...req, req_id: 'imported', openings_count: 3, raw_data: { open_openings: 2 } } as unknown as Requisition;
    renderOpenings(imported);
    expect(screen.getByText((_, element) => element?.tagName === 'P' && element.textContent === '3 openings reported · 2 to fill')).toBeTruthy();
    expect(screen.getByText('No opening records for this role.')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByText(/accepted offers in loaded history/)).toBeNull();
  });

  it('reads postings from the sync, and the boards from applicant sources by Leader View\'s rule, each count opening its applicants', () => {
    const fromBoard = (id: string, source: string, appliedAt: string) => ({ ...applications[0], candidate_id: id, source, applied_at: new Date(appliedAt) } as unknown as Candidate);
    const boardApplicants = [fromBoard('gh-app-1', 'LinkedIn (Prospecting)', '2026-09-01T12:00:00Z'), fromBoard('gh-app-2', 'LinkedIn', '2026-09-02T12:00:00Z'), fromBoard('gh-app-3', 'LinkedIn', '2026-07-01T12:00:00Z'), fromBoard('gh-app-4', 'Indeed', '2026-09-03T12:00:00Z')];
    const posted = seatReq([{ id: 1, status: 'open', opened_at: '2026-07-01' }], { posting_checked_at: new Date('2026-09-10T12:00:00Z'), posted_external_at: new Date('2026-07-02T12:00:00Z'), posted_internal_at: null });
    renderOpenings(posted, boardApplicants);
    const postings = screen.getByRole('region', { name: 'Postings' });
    const fact = (label: string) => within(postings).getByText(label).nextElementSibling?.textContent;
    expect(fact('Careers page')).toBe('Live since Jul 2, 2026');
    // The date keeps together, so a narrow box breaks before it.
    expect(within(postings).getByText('Jul 2, 2026').className).toContain('whitespace-nowrap');
    expect(fact('Internal board')).toBe('Not live');
    // Prospecting is outreach, not the board; an applicant older than the window is out.
    expect(fact('LinkedIn')).toBe(`1 applicant in ${POSTING_TRAFFIC_DAYS} days`);
    expect(fact('Indeed')).toBe(`1 applicant in ${POSTING_TRAFFIC_DAYS} days`);
    fireEvent.click(within(postings).getByRole('button', { name: /^LinkedIn: 1 applicant/ }));
    expect(lastRequest().sections[0].rows.map(evidenceRow => evidenceRow.candidateId)).toEqual(['gh-app-2']);
    expect(screen.getByRole('button', { name: 'How postings are read' })).toBeTruthy();
    expect(ROLE_PANEL_HELP.postings.points.join(' ')).toContain(`last ${POSTING_TRAFFIC_DAYS} days`);
    expect(screen.queryByText(/Delivery confidence/)).toBeNull();
  });

  it('says Unknown for a post only when the sync never checked the role', () => {
    renderOpenings(seatReq([{ id: 1, status: 'open', opened_at: '2026-07-01' }], { posting_checked_at: null, posted_external_at: null }));
    const postings = screen.getByRole('region', { name: 'Postings' });
    expect(within(postings).getByText('Careers page').nextElementSibling?.textContent).toBe('Unknown');
    expect(within(postings).getByText('LinkedIn').nextElementSibling?.textContent).toBe(`None in ${POSTING_TRAFFIC_DAYS} days`);
    // A board with no applicants opens nothing, and says why.
    expect(within(postings).getAllByText(`None in ${POSTING_TRAFFIC_DAYS} days`).map(element => element.getAttribute('data-no-evidence'))).toEqual([expect.stringMatching(/names LinkedIn/), expect.stringMatching(/names Indeed/)]);
    // So do the seat counts: openings are requisition records, listed in the table.
    expect(screen.getByText('1 opening · 1 open').getAttribute('data-no-evidence')).toMatch(/requisition records/);
    expect(screen.getByText('0 filled').getAttribute('data-no-evidence')).toMatch(/names an application/);
  });
});

it('dates latest activity with the year only when it is not the current year', () => {
  const body = (at: Date) => <OpenReqDetailBody view="overview" onViewChange={jest.fn()} showSections={false} selected={{ ...row, lastActivity: { at, label: 'Application received' } }} requisitions={[req]} events={[]} cutoff={cutoff} />;
  const { rerender } = render(body(new Date('2026-09-03T12:00:00')));
  expect(screen.getByText('Sep 3 · Application received')).not.toBeNull();
  rerender(body(new Date('2025-09-03T12:00:00')));
  expect(screen.getByText('Sep 3, 2025 · Application received')).not.toBeNull();
});

it('sizes the Timing & activity strip to its facts', () => {
  const body = (selected: typeof row) => <OpenReqDetailBody view="overview" onViewChange={jest.fn()} showSections={false} selected={selected} requisitions={[req]} events={[]} cutoff={cutoff} />;
  const strip = () => screen.getByText('Latest activity').closest('dl') as HTMLElement;
  const { rerender } = render(body({ ...row, lastMovement: new Date('2026-09-03T12:00:00') }));
  expect(strip().children).toHaveLength(3);
  expect(strip().className).toContain('sm:grid-cols-3');
  rerender(body({ ...row, lastMovement: null }));
  expect(strip().children).toHaveLength(2);
  expect(strip().className).toContain('sm:grid-cols-2');
  expect(strip().className).not.toContain('grid-cols-3');
});

describe('the Overview footer\'s data checks', () => {
  // Three data checks, one of each kind: one whose applications the pipeline
  // lists (stage age unknown), one counted only from the pipeline's list
  // (movement history), and one whose applications are not listed (unmapped).
  const checked = { ...row, signals: [
    ...row.signals,
    { id: 'stage-unmapped', title: 'Unmapped pipeline stages', detail: 'Not assigned.', count: 1, action: 'Ask an administrator.' },
    { id: 'movement-history-partial', title: 'Stage movement history is partial', detail: 'No full log.', count: null, action: 'Check the job.' },
  ] };
  const checks = checked.signals.filter(signal => !isOperationalSignal(signal));
  const link = () => screen.getByRole('button', { name: `${checks.length} data ${checks.length === 1 ? 'check' : 'checks'} →` });

  it('lists every check in the shared evidence drawer, without changing the tab or scrolling the page', () => {
    const scrollTo = jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
    const scrollBy = jest.spyOn(window, 'scrollBy').mockImplementation(() => {});
    const elementScrollTo = jest.fn();
    (Element.prototype as unknown as { scrollTo: unknown }).scrollTo = elementScrollTo;
    const onViewChange = jest.fn();
    try {
      render(<OpenReqDetailBody view="overview" onViewChange={onViewChange} showSections selected={checked} requisitions={[req]} events={[]} cutoff={cutoff} evidence={evidence} />);
      fireEvent.click(link());
      // The tab bar holds still: the section is unchanged and nothing scrolled.
      expect(onViewChange).not.toHaveBeenCalled();
      expect(screen.getByRole('tab', { name: 'Overview', selected: true })).toBeTruthy();
      expect(screen.queryByRole('region', { name: 'Data checks' })).toBeNull();
      expect(scrollTo).not.toHaveBeenCalled();
      expect(scrollBy).not.toHaveBeenCalled();
      expect(elementScrollTo).not.toHaveBeenCalled();
      expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
      const request = lastRequest();
      expect(request.title).toBe(`Data checks · ${checks.length}`);
      // A section of rows for each check whose applications are listed; the unmapped one has none to show.
      expect(request.sections.map(section => [section.key, section.label, section.rows.length, section.dateHeader, section.shape])).toEqual([
        ['stage-age-missing', checks.find(signal => signal.id === 'stage-age-missing')!.title, 3, 'First seen in stage', 'source'],
        ['movement-history-partial', 'Stage movement history is partial', 3, 'First seen in stage', 'source'],
      ]);
      // The summary names every check with its count, what to do, and a jump to its rows.
      render(<>{request.summary}</>);
      const list = screen.getByRole('list', { name: 'Data checks' });
      expect(within(list).getAllByRole('listitem')).toHaveLength(checks.length);
      for (const signal of checks) expect(within(list).getByText(signal.title)).toBeTruthy();
      expect(within(list).getByText('Ask an administrator.')).toBeTruthy();
      fireEvent.click(within(list).getByRole('button', { name: 'Stage movement history is partial: 3 applications. Go to the applications' }));
      expect(mockJump).toHaveBeenCalledWith('movement-history-partial');
      // Not listed: the count says why it opens nothing.
      const unmapped = within(list).getByText('1 application');
      expect(unmapped.tagName).toBe('SPAN');
      expect(unmapped.getAttribute('data-no-evidence')).toBeTruthy();
    } finally {
      scrollTo.mockRestore();
      scrollBy.mockRestore();
      delete (Element.prototype as unknown as { scrollTo?: unknown }).scrollTo;
    }
  });

  it('counts each check as Pipeline\'s Data checks section does', () => {
    const { unmount } = render(<OpenReqDetailBody view="overview" onViewChange={jest.fn()} showSections={false} selected={checked} requisitions={[req]} events={[]} cutoff={cutoff} evidence={evidence} />);
    fireEvent.click(link());
    const request = lastRequest();
    unmount();
    render(<OpenReqDetailBody view="pipeline" onViewChange={jest.fn()} showSections={false} selected={checked} requisitions={[req]} events={[]} cutoff={cutoff} evidence={evidence} />);
    const section = screen.getByRole('region', { name: 'Data checks' });
    for (const drawerSection of request.sections) {
      const button = within(section).getByRole('button', { name: new RegExp(`^${drawerSection.label}: `) });
      expect(button.textContent).toBe(`${drawerSection.rows.length} applications`);
      // The section's own count opens the same rows.
      fireEvent.click(button);
      expect(lastRequest().sections.map(item => item.rows.map(candidateRow => candidateRow.candidateId))).toEqual([drawerSection.rows.map(candidateRow => candidateRow.candidateId)]);
    }
    expect(within(section).getByText('1 application').tagName).toBe('SPAN');
  });
});

it('opens the applications it counted from the active-application tile', () => {
  renderDetail();
  expect(mockOpenEvidence).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Active applications: 3. View the applications' }));
  const request = lastRequest();
  expect(request.title).toBe('Active applications · Senior Software Engineer');
  expect(request.sections.map(section => [section.label, section.rows.length, section.shape, section.dateHeader]))
    .toEqual([['Active applications', 3, 'source', 'Applied']]);
  expect(request.sections[0].rows.map(candidateRow => candidateRow.candidateId)).toEqual(applications.map(candidate => candidate.candidate_id));
  expect(request.sections[0].rows[0].reqTitle).toBe('Senior Software Engineer');
  expect(request.sections[0].rows[0].hiringManagerName).toBe('Hiring manager');
  expect(request.sections[0].rows[0].at?.toISOString()).toBe(new Date('2026-09-01T12:00:00').toISOString());
  // A missing applied date stays missing; the drawer shows no date for it.
  expect(request.sections[0].rows[2].at).toBeNull();
});

it('opens Openings & postings from the openings tile, listing the open seats it counted', () => {
  renderDetail();
  const openings = screen.getByRole('button', { name: `Openings to fill: ${row.remaining}. See the openings` });
  // The tile is its label and number; what an opening is moved to the section it opens.
  expect(within(openings).queryByText(/Openings are/)).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Openings' })).toBeNull();
  fireEvent.click(openings);
  // No candidate rows are invented: the role's own seats show instead.
  expect(mockOpenEvidence).not.toHaveBeenCalled();
  expect(screen.getByRole('tab', { name: 'Openings & postings', selected: true })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Openings' })).not.toBeNull();
  // The rules sit behind the section's ?.
  expect(screen.getByRole('button', { name: 'How openings are counted' })).not.toBeNull();
  const seats = within(screen.getByRole('table', { name: 'Openings on this role' })).getAllByRole('row').slice(1);
  expect(row.remaining).toBe(2);
  expect(seats.filter(seat => seat.textContent?.includes('Open'))).toHaveLength(row.remaining as number);
});

describe('section tabs', () => {
  const tabs = () => screen.getByRole('tablist', { name: 'Requisition detail sections' });
  it('are three WAI-ARIA tabs: one Tab stop, arrows that wrap, Home and End, each tab tied to its panel', () => {
    renderDetail();
    const tab = (name: string) => within(tabs()).getByRole('tab', { name });
    expect(within(tabs()).getAllByRole('tab').map(item => item.textContent)).toEqual(SECTION_NAMES);
    const check = (name: string) => {
      for (const other of SECTION_NAMES) {
        expect(tab(other).getAttribute('aria-selected')).toBe(String(other === name));
        expect(tab(other).getAttribute('tabindex')).toBe(other === name ? '0' : '-1');
      }
      const panel = screen.getByRole('tabpanel');
      expect(tab(name).getAttribute('aria-controls')).toBe(panel.id);
      expect(panel.getAttribute('aria-labelledby')).toBe(tab(name).id);
      expect(panel.getAttribute('tabindex')).toBe('0');
      expect(document.activeElement).toBe(tab(name));
    };
    tab('Overview').focus();
    fireEvent.keyDown(tab('Overview'), { key: 'ArrowRight' });
    check('Pipeline');
    fireEvent.keyDown(tab('Pipeline'), { key: 'ArrowRight' });
    check('Openings & postings');
    fireEvent.keyDown(tab('Openings & postings'), { key: 'ArrowRight' });
    check('Overview');
    fireEvent.keyDown(tab('Overview'), { key: 'ArrowLeft' });
    check('Openings & postings');
    fireEvent.keyDown(tab('Openings & postings'), { key: 'Home' });
    check('Overview');
    fireEvent.keyDown(tab('Overview'), { key: 'End' });
    check('Openings & postings');
  });

  it('opens at Pipeline\'s data checks when an entry point asks for the data', () => {
    // The scroll moves the box the detail scrolls in (here, with nothing that scrolls, the window), never every box around it.
    const scrollIntoView = jest.fn();
    (HTMLElement.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = scrollIntoView;
    const scrollTo = jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
    try {
      const checked = { ...row, signals: [...row.signals, { id: 'stage-unmapped', title: 'Unmapped pipeline stages', detail: 'Not assigned.', count: 1, action: 'Ask an administrator.' }] };
      render(<OpenReqDetail open initialView="data" selected={checked} requisitions={[req]} events={[]} cutoff={cutoff} onClose={jest.fn()} onAfterClose={jest.fn()} />);
      expect(within(tabs()).getByRole('tab', { name: 'Pipeline', selected: true })).toBeTruthy();
      expect(screen.getByRole('region', { name: 'Data checks' })).toBeTruthy();
      expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }));
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      scrollTo.mockRestore();
      delete (HTMLElement.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });


  it('sit in the body of the side panel', () => {
    renderDetail();
    expect(screen.queryByTestId('drawer-toolbar')).toBeNull();
    expect(screen.getByTestId('drawer-body').contains(tabs())).toBe(true);
  });

  it('are pinned under the title of a phone sheet', () => {
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width: 767.98px'), media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    try {
      const scrollTo = jest.fn();
      (HTMLElement.prototype as unknown as { scrollTo: unknown }).scrollTo = scrollTo;
      renderDetail();
      expect(screen.getByTestId('drawer-toolbar').contains(tabs())).toBe(true);
      expect(screen.getAllByRole('tablist', { name: 'Requisition detail sections' })).toHaveLength(1);
      // A new section starts at the top of the sheet, not where the last one was scrolled to.
      expect(scrollTo).not.toHaveBeenCalled();
      fireEvent.click(within(tabs()).getByRole('tab', { name: 'Openings & postings' }));
      expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
      // The sheet's own body (the seat table's phone cards bring their own sheet).
      expect(scrollTo.mock.instances[0]).toBe(screen.getAllByTestId('drawer-body')[0]);
    } finally {
      window.matchMedia = originalMatchMedia;
      delete (HTMLElement.prototype as unknown as { scrollTo?: unknown }).scrollTo;
    }
  });
});

it('offers Edit beside Target start only when the caller can open the shared target editor', () => {
  const onEditTarget = jest.fn();
  const body = (edit?: () => void) => <OpenReqDetailBody view="overview" onViewChange={jest.fn()} showSections={false} selected={row} requisitions={[req]} events={[]} cutoff={cutoff} target={{ date: '2026-11-16', source: 'Shared override' }} onEditTarget={edit} />;
  const { rerender } = render(body());
  // The date reads as the app writes dates, on the calendar day it names.
  expect(screen.getByText('Nov 16, 2026 · set by your team')).not.toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit the shared target start' })).toBeNull();
  rerender(body(onEditTarget));
  fireEvent.click(screen.getByRole('button', { name: 'Edit the shared target start' }));
  expect(onEditTarget).toHaveBeenCalledTimes(1);
});

it('never says a fill verdict in the detail: the page header or Open req status carries the one there is', () => {
  render(<OpenReqDetailBody view="overview" onViewChange={jest.fn()} showSections={false} selected={row} requisitions={[req]} events={[]} cutoff={cutoff} />);
  expect(screen.queryByText('Expected fill / on-track status')).toBeNull();
  expect(screen.queryByText('Not yet assessed')).toBeNull();
  expect(screen.getByText('Latest activity')).not.toBeNull();
});
