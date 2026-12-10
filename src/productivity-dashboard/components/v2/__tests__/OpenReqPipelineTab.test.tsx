/**
 * The role detail's Pipeline section (OpenReqPipelineTab): the stage boxes as
 * a picker over the applications, the recorded-stage timings only once their
 * fold opens, source bars that open their applications, and the role's data
 * checks at the foot, only when one fires.
 */
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { OpenReqPipelineTab } from '../OpenReqPipelineTab';
import { PipelineCells } from '../OpenReqPipelineIntelligence';
import { PipelineApplicationsTable } from '../PipelineApplicationsTable';
import { buildOpenReqInventory } from '../../../services/openReqStatusService';
import { buildOpenReqPipelineEvidence } from '../../../services/openReqPipelineEvidence';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Requisition } from '../../../types/entities';
import type { EvidenceRequest } from '../../../types/evidence';

const mockBaselines = jest.fn();
jest.mock('../../../services/openReqStageBaselines', () => ({
  ...jest.requireActual('../../../services/openReqStageBaselines'),
  buildOperationalStageBaselines: (...args: unknown[]) => { mockBaselines(...args); return () => null; },
}));
const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }) }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: mockStore } }) }));
jest.mock('../../../hooks/dashboardContextObject', () => ({
  ...jest.requireActual('../../../hooks/dashboardContextObject'),
  useDashboard: (...args: unknown[]) => jest.requireMock('../../../hooks/useDashboardContext').useDashboard(...args),
}));
jest.mock('../common/CandidateLabel', () => ({
  CandidateLabel: ({ candidateId }: { candidateId: string }) => `Application ${candidateId.replace(/^gh-app-/, '')}`,
  CandidateNamesScope: (props: { children: unknown; candidateIds: string[]; prefetchIds?: string[]; loadingRef?: { current: boolean } }) => {
    mockScope(props);
    if (props.loadingRef) props.loadingRef.current = mockNames.loading;
    return props.children;
  },
}));
const mockScope = jest.fn();
const mockNames = { loading: false };

const cutoff = new Date('2026-09-12T12:00:00');
const req = { req_id: 'role', req_number: 'REQ-1', req_title: 'Senior Software Engineer', status: RequisitionStatus.Open, hiring_manager_id: 'hm', raw_data: { openings: [{ id: 'one', status: 'open', opened_at: '2026-07-01', application_id: null }] } } as unknown as Requisition;
const applications = [
  { candidate_id: 'gh-app-100', ats_candidate_id: '500', req_id: 'role', disposition: CandidateDisposition.Active, current_stage: 'SCREEN', source: 'Referral', applied_at: new Date('2026-09-01T12:00:00') },
  { candidate_id: 'gh-app-101', ats_candidate_id: '501', req_id: 'role', disposition: CandidateDisposition.Active, current_stage: 'SCREEN', source: 'Referral', applied_at: new Date('2026-09-02T12:00:00') },
  { candidate_id: 'gh-app-102', ats_candidate_id: '502', req_id: 'role', disposition: CandidateDisposition.Active, current_stage: 'ONSITE', source: ' LinkedIn ', applied_at: null },
] as unknown as Candidate[];
const mockStore = { requisitions: [req], users: [{ user_id: 'hm', name: 'Hiring manager' }], candidates: applications, events: [], config: DEFAULT_CONFIG };
const row = buildOpenReqInventory([req], applications, [], DEFAULT_CONFIG, cutoff)[0];
const evidence = buildOpenReqPipelineEvidence([req], applications, [], DEFAULT_CONFIG, cutoff)(row);
const lastRequest = (): EvidenceRequest => mockOpenEvidence.mock.calls[mockOpenEvidence.mock.calls.length - 1][0];
const tab = (props: Partial<React.ComponentProps<typeof OpenReqPipelineTab>> = {}) => <OpenReqPipelineTab selected={row} requisitions={[req]} events={[]} cutoff={cutoff} evidence={evidence} {...props} />;

function LocationProbe() { const location = useLocation(); return <p data-testid="location">{location.pathname + location.hash}</p>; }

const originalResizeObserver = global.ResizeObserver;
beforeAll(() => { global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver; });
afterAll(() => { global.ResizeObserver = originalResizeObserver; });
beforeEach(() => { mockOpenEvidence.mockReset(); mockBaselines.mockReset(); });

it('opens on the stage asked for, picked in the boxes, and lists its applications', () => {
  render(tab({ initialStage: 'ONSITE' as never }));
  const onsite = screen.getByRole('button', { name: /^Onsite: 1 current/ });
  expect(onsite.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('cell', { name: 'Application 102' })).not.toBeNull();
  expect(screen.queryByRole('cell', { name: 'Application 100' })).toBeNull();
});

it('runs the whole-history stage baselines only once their fold opens', () => {
  render(tab());
  expect(mockBaselines).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Recorded-stage timing & historical baselines' }));
  expect(mockBaselines).toHaveBeenCalledTimes(1);
  expect(screen.getAllByText('No usual time yet: it needs 30 finished waits in this exact stage.').length).toBeGreaterThan(0);
});

it('opens a source bar\'s applications, counted by the bar\'s own source rule', () => {
  render(tab());
  fireEvent.click(screen.getByRole('button', { name: /^LinkedIn: 1 applications/ }));
  expect(lastRequest().title).toBe('LinkedIn · 1 active application');
  expect(lastRequest().sections[0].rows.map(item => item.candidateId)).toEqual(['gh-app-102']);
  fireEvent.click(screen.getByRole('button', { name: /^Referral: 2 applications/ }));
  expect(lastRequest().sections[0].rows).toHaveLength(2);
  expect(screen.getByRole('button', { name: /^Referral: 2 applications/ }).getAttribute('aria-label')).toMatch(/View the applications$/);
});

it('opens every active application by source from the section\'s total', () => {
  render(tab());
  fireEvent.click(screen.getByRole('button', { name: '3 active applications by source. View the applications' }));
  expect(lastRequest().title).toBe('Active applications by source · 3');
  expect(lastRequest().sections.map(section => [section.label, section.rows.length])).toEqual([['Referral', 2], ['LinkedIn', 1]]);
});

describe('data checks', () => {
  const unmapped = { id: 'stage-unmapped', title: 'Unmapped pipeline stages', detail: 'Not assigned.', count: 1, action: 'Ask an administrator.' };
  const ownership = { id: 'ownership-unverified', title: 'Hiring-manager assignment needs verification', detail: 'Legacy ownership.', count: null, action: 'Refresh assignments.' };

  it('show nothing when no check fires, and never the operational findings', () => {
    const operational = { ...row, signals: row.signals.filter(signal => signal.id === 'no-movement' || signal.id.startsWith('stage-aging:')) };
    render(tab({ selected: operational }));
    expect(screen.queryByRole('heading', { name: 'Data checks' })).toBeNull();
  });

  it('list one row per check, its detail, ask and rule folded, and its count beside it', () => {
    render(tab({ selected: { ...row, signals: [ownership, unmapped] } }));
    const section = screen.getByRole('region', { name: 'Data checks' });
    expect(section.id).toBe('role-data-checks');
    expect(within(section).getByRole('button', { name: 'What the data checks are' })).not.toBeNull();
    expect(within(section).queryByText('Legacy ownership.')).toBeNull();
    expect(within(section).queryByText(/^Rule /)).toBeNull();
    fireEvent.click(within(section).getByRole('button', { name: 'Hiring-manager assignment needs verification' }));
    expect(within(section).getByText('Legacy ownership.')).not.toBeNull();
    expect(within(section).getByText('Refresh assignments.')).not.toBeNull();
    // The rule and its version stay off the screen; support reads them from the element.
    expect(within(section).queryByText(/^Rule /)).toBeNull();
    const item = within(section).getByRole('button', { name: 'Hiring-manager assignment needs verification' }).closest('li');
    expect(item?.getAttribute('title')).toBeNull();
    expect(item?.getAttribute('data-rule-id')).toMatch(/^ownership-unverified · /);
    // A count with no list behind it on screen stays a plain figure.
    expect(within(section).getByText('1 application').tagName).toBe('SPAN');
    expect(within(section).getByText('1 application').getAttribute('title')).toBe('These applications are not listed on this page');
  });

  it('scroll into view when the Overview footer asked for them, moving only the page or the box the detail scrolls in', () => {
    // Never scrollIntoView: it scrolls every box around the section, a phone sheet's fixed shell included.
    const scrollIntoView = jest.fn();
    (HTMLElement.prototype as unknown as { scrollIntoView: unknown }).scrollIntoView = scrollIntoView;
    const scrollTo = jest.spyOn(window, 'scrollTo').mockImplementation(() => {});
    try {
      const { unmount } = render(tab({ selected: { ...row, signals: [unmapped] } }));
      expect(scrollTo).not.toHaveBeenCalled();
      unmount();
      // On the page: the window scrolls to the section.
      const { rerender, unmount: unmountPage } = render(tab({ selected: { ...row, signals: [unmapped] }, focusChecks: true }));
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo.mock.calls[0][0]).toEqual(expect.objectContaining({ behavior: 'smooth' }));
      // Asked again while the section is already on screen: it scrolls again.
      rerender(tab({ selected: { ...row, signals: [unmapped] }, focusChecks: false }));
      rerender(tab({ selected: { ...row, signals: [unmapped] }, focusChecks: true }));
      expect(scrollTo).toHaveBeenCalledTimes(2);
      unmountPage();
      // In a drawer or sheet: only the body that scrolls moves, never the window.
      const box = document.createElement('div');
      box.style.overflowY = 'auto';
      Object.defineProperty(box, 'scrollHeight', { value: 2000 });
      Object.defineProperty(box, 'clientHeight', { value: 500 });
      const boxScrollTo = jest.fn();
      box.scrollTo = boxScrollTo as unknown as typeof box.scrollTo;
      document.body.appendChild(box);
      const inner = document.createElement('div');
      box.appendChild(inner);
      render(tab({ selected: { ...row, signals: [unmapped] }, focusChecks: true }), { container: inner });
      expect(boxScrollTo).toHaveBeenCalledTimes(1);
      expect(scrollTo).toHaveBeenCalledTimes(2);
      expect(scrollIntoView).not.toHaveBeenCalled();
      box.remove();
    } finally {
      scrollTo.mockRestore();
      delete (HTMLElement.prototype as unknown as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('give stage-movement coverage its count, opening every current application, Data health\'s coverage panel and the job in Greenhouse to check them', () => {
    // The check carries no count (Open req status's Next steps sort by counts); the detail counts the applications it lists.
    const partial = { id: 'movement-history-partial', title: 'Stage-movement coverage is incomplete', detail: 'First observations only.', count: null, action: 'Check the current application journeys in Greenhouse.' };
    render(<MemoryRouter initialEntries={['/open-req-status/gh-job-77']}><Routes>
      <Route path="/open-req-status/:id" element={tab({ selected: { ...row, req: { ...row.req, req_id: 'gh-job-77' }, signals: [partial] } })} />
      <Route path="/diagnose/data-health" element={<LocationProbe />} />
    </Routes></MemoryRouter>);
    const section = screen.getByRole('region', { name: 'Data checks' });
    fireEvent.click(within(section).getByRole('button', { name: 'Stage-movement coverage is incomplete: 3 applications. View the applications' }));
    expect(lastRequest().sections[0].rows.map(item => item.candidateId).sort()).toEqual(['gh-app-100', 'gh-app-101', 'gh-app-102']);
    fireEvent.click(within(section).getByRole('button', { name: 'Stage-movement coverage is incomplete' }));
    expect(within(section).getByRole('link', { name: 'Open the job in Greenhouse' }).getAttribute('href')).toMatch(/\/sdash\/77$/);
    fireEvent.click(within(section).getByRole('button', { name: 'Open Data health › Stage history coverage' }));
    expect(screen.getByTestId('location').textContent).toBe('/diagnose/data-health#stage-history-coverage');
  });
});

it('lists the active applications in a sortable table when there is no pipeline evidence', () => {
  render(tab({ evidence: undefined }));
  expect(screen.getByRole('heading', { name: 'Active applications' })).not.toBeNull();
  expect(screen.getAllByRole('row')).toHaveLength(4);
  expect(screen.getByRole('columnheader', { name: /Applied/ })).not.toBeNull();
  expect(screen.getAllByRole('link', { name: 'Open in Greenhouse' }).length).toBeGreaterThan(0);
});

it('leaves the Open req status cells as they were: a box opens its drawer and says nothing about being picked', () => {
  render(<PipelineCells evidence={evidence} metric="current" onSelect={jest.fn()} />);
  const box = screen.getByRole('button', { name: /^Recruiter screen: 2 current/ });
  expect(box.hasAttribute('aria-pressed')).toBe(false);
  expect(box.getAttribute('aria-label')).toMatch(/View applications$/);
  fireEvent.click(box);
  expect(lastRequest().title).toBe('Recruiter screen · 2 current');
});

it('puts the stage\'s usual time beside days in stage, only when the stale rule had one', () => {
  const journeys = evidence.stages.find(stage => stage.key === 'SCREEN')!.current.map((journey, index) => ({ ...journey, ageDays: 40 + index, stageBaseline: index === 0 ? { medianDays: 12.6, sampleSize: 31, cohort: 'Engineering · L5' } : null }));
  render(<PipelineApplicationsTable applications={journeys} stale={[]} />);
  expect(screen.getByText('40').parentElement?.textContent).toBe('40 · usual 13');
  expect(screen.getByText('41').parentElement?.textContent).toBe('41');
});

it('fetches the names of the pages either side of the one shown, so a page change does not wait for them', () => {
  const base = evidence.stages.find(stage => stage.key === 'SCREEN')!.current[0];
  const journeys = Array.from({ length: 60 }, (_, index) => ({ ...base, ageDays: 100 - index, candidate: { ...base.candidate, candidate_id: `gh-app-${1000 + index}` } }));
  render(<PipelineApplicationsTable applications={journeys} stale={[]} />);
  const last = () => mockScope.mock.calls[mockScope.mock.calls.length - 1][0];
  expect(last().candidateIds).toHaveLength(25);
  expect(last().prefetchIds).toEqual(journeys.slice(25, 50).map(journey => journey.candidate.candidate_id));
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  expect(last().candidateIds[0]).toBe('gh-app-1025');
  expect(last().prefetchIds).toEqual([...journeys.slice(50, 60), ...journeys.slice(0, 25)].map(journey => journey.candidate.candidate_id));
});

describe('the pager\'s pin', () => {
  let disconnects = 0;
  let saved: typeof ResizeObserver;
  beforeEach(() => {
    disconnects = 0;
    mockNames.loading = false;
    saved = global.ResizeObserver;
    // Counts the pin's observer only (it watches the rows; the table's width observer watches the box around the pager too).
    global.ResizeObserver = class {
      el: Element | null = null;
      observe(el: Element) { this.el = el; }
      unobserve() {}
      done = false;
      disconnect() { if (!this.done && this.el && !this.el.querySelector('[aria-label="Next page"]')) disconnects += 1; this.done = true; }
    } as unknown as typeof ResizeObserver;
    jest.useFakeTimers();
  });
  afterEach(() => { jest.useRealTimers(); global.ResizeObserver = saved; mockNames.loading = false; });
  const roster = () => {
    const base = evidence.stages.find(stage => stage.key === 'SCREEN')!.current[0];
    const journeys = Array.from({ length: 60 }, (_, index) => ({ ...base, ageDays: 100 - index, candidate: { ...base.candidate, candidate_id: `gh-app-${2000 + index}` } }));
    render(<PipelineApplicationsTable applications={journeys} stale={[]} />);
  };
  const advance = (ms: number) => act(() => { jest.advanceTimersByTime(ms); });
  // What the names scope last said: the table reads it through this ref.
  const names = (loading: boolean) => { const ref = mockScope.mock.calls[mockScope.mock.calls.length - 1][0].loadingRef; ref.current = loading; mockNames.loading = loading; };

  it('holds a moment after a page change, and longer while the page\'s names load, then lets go', () => {
    roster();
    mockNames.loading = true;
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    advance(1500);
    expect(disconnects).toBe(0);
    advance(2000);
    expect(disconnects).toBe(0);
    // The names land: it holds a moment more (their rows redraw in the next frame), then stops.
    names(false);
    advance(100);
    expect(disconnects).toBe(0);
    advance(400);
    expect(disconnects).toBe(1);
  });

  it('lets go at 1.5 seconds when the names are already in, and at 10 seconds when they never land', () => {
    roster();
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    advance(1400);
    expect(disconnects).toBe(0);
    advance(200);
    expect(disconnects).toBe(1);
    mockNames.loading = true;
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    advance(9800);
    expect(disconnects).toBe(1);
    advance(300);
    expect(disconnects).toBe(2);
  });

  it('lets go when the reader scrolls, wheels or taps', () => {
    roster();
    mockNames.loading = true;
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    act(() => { window.scrollY = 300; window.dispatchEvent(new Event('scroll')); });
    expect(disconnects).toBe(0);
    // A scroll the browser made as the content changed height (a clamp, scroll anchoring) is pinned back, not the reader's.
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 5000 });
    act(() => { document.dispatchEvent(new Event('scroll')); });
    expect(disconnects).toBe(0);
    delete (document.documentElement as unknown as { scrollHeight?: number }).scrollHeight;
    act(() => { document.dispatchEvent(new Event('scroll')); });
    expect(disconnects).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    act(() => { window.dispatchEvent(new Event('wheel')); });
    expect(disconnects).toBe(2);
    window.scrollY = 0;
  });
});
