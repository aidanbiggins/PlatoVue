/**
 * The hiring manager page's own panels. Their roles: Open Req Status's health
 * and next step for each role, worst health first, days open with the date
 * they run from ("–" with its reason when the date is missing), names that
 * open their pages, a row that opens its candidates, and a count beside the
 * title that opens the roles it counts. Waiting on them:
 * the rollup's counts and the friction medians, each opening its rows, and a
 * reason in place of a number the page may not show. Results: each number
 * opens the drawer those outcomes open elsewhere, and the accept rate says
 * how many decided offers it is taken over.
 */
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { HmRolesPanel } from '../HmRolesPanel';
import { HmWaitingPanel } from '../HmWaitingPanel';
import { HmResultsPanel } from '../HmResultsPanel';
import { HmInterviewingPanel } from '../HmInterviewingPanel';
import { evidenceLookup } from '../../../../services/evidenceRows';
import { CandidateDisposition, RequisitionStatus, type Candidate, type Requisition, type User } from '../../../../types/entities';
import { HMActionType, type HMPendingAction, type HMRollup } from '../../../../types/hmTypes';
import type { HiringManagerFriction, HMWaitObservation, OutcomeMetrics } from '../../../../types/metrics';
import type { OpenReqRow } from '../../../../services/openReqStatusService';
import type { OpenReqStatusBuild } from '../../../../services/openReqBuild';
import type { HiringOutcomes } from '../../../../services/hiringOutcomesService';
import type { ScorecardChaseRow } from '../../../../types/recruiterProductivityTypes';
import type { HmWaiting } from '../useHmWaiting';
import type { HmOutcomes } from '../useHmOutcomes';

jest.mock('../../evidence', () => ({ useEvidence: jest.fn() }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn(() => false) }));

const { useEvidence } = jest.requireMock('../../evidence') as { useEvidence: jest.Mock };

const CUTOFF = new Date('2026-11-01T12:00:00');
const req = (id: string, title: string, overrides: Partial<Requisition> = {}): Requisition => ({
  req_id: id, req_number: `JR-${id}`, req_title: title, status: RequisitionStatus.Open, recruiter_id: 'rec-1', hiring_manager_id: 'gh-hm-8',
  business_unit: 'Sales', opened_at: new Date('2026-10-02T12:00:00'), ...overrides,
} as Requisition);
const app = (id: string, reqId: string): Candidate => ({ candidate_id: id, req_id: reqId, disposition: CandidateDisposition.Active, current_stage: 'ONSITE', applied_at: new Date('2026-10-05') } as Candidate);
const row = (r: Requisition, overrides: Partial<OpenReqRow> = {}): OpenReqRow => ({
  req: r, openings: [], remaining: 1, capacityKnown: true, applications: [app(`a-${r.req_id}`, r.req_id)], stages: [], lastMovement: null, lastActivity: null,
  movementBusinessDays: null, signals: [], condition: 'No detected issues', managerIds: ['gh-hm-8'], ownershipVerified: true, ...overrides,
});
const projection = (fillProbability: number, expectedAcceptances: number) => ({ active: 3, modeled: 3, feedbackModeled: 0, expectedAcceptances, fillProbability, arrivals: [] });
const users = [{ user_id: 'rec-1', name: 'Riley Recruiter' }, { user_id: 'gh-hm-8', name: 'Hank Manager' }] as User[];

let openEvidence: jest.Mock;
let here = { pathname: '', state: null as unknown };
function Probe() { const location = useLocation(); here = { pathname: location.pathname, state: location.state }; return null; }
const inRouter = (node: React.ReactNode) => render(
  <MemoryRouter initialEntries={['/diagnose/hiring-managers/gh-hm-8']}>
    <Routes><Route path="*" element={<>{node}<Probe /></>} /></Routes>
  </MemoryRouter>,
);

beforeEach(() => {
  openEvidence = jest.fn();
  useEvidence.mockReturnValue({ openEvidence, closeEvidence: jest.fn() });
});

describe('Their roles', () => {
  const healthy = req('ok', 'Healthy role');
  const short = req('short', 'Short role', { opened_at: new Date('2026-09-02T12:00:00') });
  const undated = req('undated', 'Undated role', { opened_at: null, recruiter_id: '' });
  const rows = [row(healthy), row(short), row(undated, { remaining: null })];
  const projections: Record<string, ReturnType<typeof projection>> = { ok: projection(0.9, 2), short: projection(0.3, 0.2), undated: projection(0.9, 2) };
  const build = { inventory: rows, pipelineEvidence: Object.assign((r: OpenReqRow) => ({ projection: projections[r.req.req_id] }), { visibleStages: [] }) } as unknown as OpenReqStatusBuild;
  const lookup = evidenceLookup([healthy, short, undated], users);
  const userName = (id: string | null | undefined) => users.find(u => u.user_id === id)?.name ?? null;
  const onOpenRoles = jest.fn();
  const onOpenOnHold = jest.fn();
  const renderRoles = () => inRouter(<HmRolesPanel rows={rows} build={build} cutoff={CUTOFF} userName={userName} lookup={lookup} from="Hank Manager" onOpenRoles={onOpenRoles} onOpenOnHold={onOpenOnHold} />);

  it('lists each role worst health first, with Open Req Status\'s health and next step', () => {
    renderRoles();
    const table = screen.getByRole('table');
    const titles = within(table).getAllByRole('row').slice(1).map(tr => tr.querySelector('td')?.textContent);
    expect(titles).toEqual(['Short roleJR-short', 'Healthy roleJR-ok', 'Undated roleJR-undated']);
    expect(within(table).getByText('More pipeline needed')).toBeTruthy();
    expect(within(table).getByText('Enough if rates hold')).toBeTruthy();
    expect(within(table).getByText('Needs evidence')).toBeTruthy();
    expect(within(table).getByText('Confirm opening count')).toBeTruthy();
  });

  it('counts calendar days open with the date beside them, and "–" with its reason when no open date is recorded', () => {
    renderRoles();
    expect(screen.getByText('30 days')).toBeTruthy();
    expect(screen.getByText('since Oct 2, 2026')).toBeTruthy();
    expect(screen.getByText('60 days')).toBeTruthy();
    expect(screen.getByTitle('Open date not recorded')).toBeTruthy();
    expect(screen.getByTitle('No recruiter recorded')).toBeTruthy();
  });

  it('keeps a recruiter\'s name on one line on desktop, so a row is not doubled for it', () => {
    renderRoles();
    expect(screen.getAllByRole('button', { name: 'Riley Recruiter' }).every(name => name.className.includes('md:whitespace-nowrap'))).toBe(true);
    expect(screen.getByTitle('No recruiter recorded').className).toContain('md:whitespace-nowrap');
  });

  it('sorts on a header', () => {
    renderRoles();
    fireEvent.click(screen.getByRole('columnheader', { name: /Days open/ }));
    const titles = within(screen.getByRole('table')).getAllByRole('row').slice(1).map(tr => tr.querySelector('td')?.textContent);
    expect(titles[titles.length - 1]).toBe('Undated roleJR-undated');
  });

  it('opens the role and recruiter pages from their names, with Back to this person', () => {
    renderRoles();
    fireEvent.click(screen.getByRole('button', { name: 'Short role' }));
    expect(here).toEqual({ pathname: '/open-req-status/short', state: { from: '/diagnose/hiring-managers/gh-hm-8', fromLabel: 'Hank Manager' } });
    expect(openEvidence).not.toHaveBeenCalled();
  });

  it('opens a row\'s candidates in play, with the way to the role', () => {
    renderRoles();
    fireEvent.click(screen.getByRole('row', { name: 'Healthy role: open its candidates' }));
    const request = openEvidence.mock.calls[0][0];
    expect(request.title).toBe('Healthy role');
    expect(request.sections[0].requisitions[0]).toMatchObject({ reqId: 'ok', measure: { value: 30 } });
    expect(request.sections[0].rows.map((r: { candidateId: string }) => r.candidateId)).toEqual(['a-ok']);
    act(() => request.actions[0].onSelect());
    expect(here.pathname).toBe('/open-req-status/ok');
  });

  it('below 768px is a list of cards: the name still opens the role, the card\'s own button its candidates, no button inside a button', () => {
    const { useIsMobile } = jest.requireMock('../../../../hooks/useIsMobile') as { useIsMobile: jest.Mock };
    useIsMobile.mockReturnValue(true);
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      renderRoles();
      expect(screen.queryByRole('table')).toBeNull();
      expect(errors.mock.calls.some(call => /validateDOMNesting|cannot be a descendant|cannot contain a nested/.test(String(call[0])))).toBe(false);
      fireEvent.click(screen.getByRole('button', { name: 'Healthy role: open its candidates' }));
      expect(openEvidence.mock.calls[0][0].title).toBe('Healthy role');
      fireEvent.click(screen.getByRole('button', { name: 'Short role' }));
      expect(here.pathname).toBe('/open-req-status/short');
    } finally {
      errors.mockRestore();
      useIsMobile.mockReturnValue(false);
    }
  });

  it('counts open roles beside the title as Open Req Status does: a role on hold is listed but named apart', () => {
    const paused = row(req('paused', 'Paused role', { status: RequisitionStatus.OnHold }), { condition: 'Paused' });
    const withPaused = [...rows, paused];
    const pausedBuild = { inventory: withPaused, pipelineEvidence: Object.assign((r: OpenReqRow) => ({ projection: projections[r.req.req_id] ?? projection(0.9, 2) }), { visibleStages: [] }) } as unknown as OpenReqStatusBuild;
    inRouter(<HmRolesPanel rows={withPaused} build={pausedBuild} cutoff={CUTOFF} userName={userName} lookup={evidenceLookup([healthy, short, undated, paused.req], users)} from="Hank Manager" onOpenRoles={onOpenRoles} onOpenOnHold={onOpenOnHold} />);
    const count = screen.getByRole('button', { name: 'Their roles: 3 open. See them' });
    expect(count.textContent).toBe('3');
    const onHold = screen.getByRole('button', { name: 'Their roles: 1 on hold, not counted. See them' });
    expect(onHold.textContent).toBe('+1\u00a0on hold');
    expect(within(screen.getByRole('table')).getAllByRole('row').slice(1)).toHaveLength(4);
    fireEvent.click(onHold);
    expect(onOpenOnHold).toHaveBeenCalledTimes(1);
    expect(onOpenRoles).not.toHaveBeenCalled();
    expect(openEvidence).not.toHaveBeenCalled();
  });

  it('counts every listed role when none is on hold, and the count opens them', () => {
    renderRoles();
    const count = screen.getByRole('button', { name: 'Their roles: 3 open. See them' });
    expect(count.textContent).toBe('3');
    expect(screen.queryByRole('button', { name: /on hold/ })).toBeNull();
    fireEvent.click(count);
    expect(onOpenRoles).toHaveBeenCalledTimes(1);
    expect(openEvidence).not.toHaveBeenCalled();
  });

  it('shows no count when no role is listed, and names on-hold roles alone without a plus', () => {
    const { unmount } = inRouter(<HmRolesPanel rows={[]} build={build} cutoff={CUTOFF} userName={userName} lookup={lookup} from="Hank Manager" onOpenRoles={onOpenRoles} onOpenOnHold={onOpenOnHold} />);
    expect(screen.queryByRole('button', { name: /^Their roles:/ })).toBeNull();
    unmount();
    const paused = row(req('paused', 'Paused role', { status: RequisitionStatus.OnHold }), { condition: 'Paused' });
    const pausedBuild = { inventory: [paused], pipelineEvidence: Object.assign(() => ({ projection: projection(0.9, 2) }), { visibleStages: [] }) } as unknown as OpenReqStatusBuild;
    inRouter(<HmRolesPanel rows={[paused]} build={pausedBuild} cutoff={CUTOFF} userName={userName} lookup={evidenceLookup([paused.req], users)} from="Hank Manager" onOpenRoles={onOpenRoles} onOpenOnHold={onOpenOnHold} />);
    expect(screen.queryByRole('button', { name: /open\. See them/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Their roles: 1 on hold, not counted. See them' }).textContent).toBe('1\u00a0on hold');
  });

  it('says it is building while the Open Req build runs', () => {
    inRouter(<HmRolesPanel rows={null} build={null} cutoff={CUTOFF} userName={userName} lookup={lookup} from="Hank Manager" onOpenRoles={onOpenRoles} onOpenOnHold={onOpenOnHold} />);
    expect(screen.queryByRole('table')).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
  });
});

describe('Waiting on them', () => {
  const c = (id: string) => ({ candidate_id: id, req_id: 'r1', disposition: CandidateDisposition.Active } as Candidate);
  const candidateById = new Map(['c1', 'c2', 'c3', 'c4'].map(id => [id, c(id)]));
  const action = (candidateId: string, actionType: HMActionType): HMPendingAction => ({ actionType, hmUserId: 'gh-hm-8', hmName: 'Hank Manager', reqId: 'r1', reqTitle: 'Role', candidateId, triggerDate: new Date('2026-10-20'), daysWaiting: 5, daysOverdue: 2, suggestedAction: '' });
  const rollup = {
    hmUserId: 'gh-hm-8', feedbackDueCount: 1, reviewDueCount: 2, decisionDueCount: 0,
    pendingActions: [action('c1', HMActionType.FEEDBACK_DUE), action('c2', HMActionType.REVIEW_DUE), action('c3', HMActionType.REVIEW_DUE)],
    latencyMetrics: { reviewLatency: { median: 2.5, sampleSize: 4, samples: [{ candidateId: 'c4', reqId: 'r1', at: new Date('2026-10-10'), days: 2 }] } },
  } as unknown as HMRollup;
  const wait = (candidateId: string, hours: number): HMWaitObservation => ({ candidateId, reqId: 'r1', kind: 'feedback', startedAt: new Date('2026-10-01'), endedAt: new Date('2026-10-02'), hours, stage: null });
  const friction = { hmId: 'gh-hm-8', feedbackLatencyMedian: 36, decisionLatencyMedian: null, feedbackSampleSize: 2, decisionSampleSize: 0, evidence: { feedbackWaits: [wait('c1', 30), wait('c2', 42)], decisionWaits: [], openDecisions: [], missingFeedback: [] } } as unknown as HiringManagerFriction;
  const base: HmWaiting = { rollup, ready: true, scopeRoleCount: 1, friction, frictionHidden: false, frictionMeasuring: false, candidateById, asOfDate: CUTOFF };
  const renderWaiting = (waiting: HmWaiting) => inRouter(<HmWaitingPanel waiting={waiting} name="Hank Manager" lookup={evidenceLookup([], [])} rangeLabel="Aug 3 – Nov 1, 2026" asOfLabel="Nov 1, 2026" />);

  it('shows the counts and the medians, each opening its rows', () => {
    renderWaiting(base);
    fireEvent.click(screen.getByRole('button', { name: 'Reviews due: 2' }));
    expect(openEvidence.mock.calls[0][0].sections.map((s: { rows: { candidateId: string }[] }) => s.rows.map(r => r.candidateId))).toEqual([['c2', 'c3']]);
    fireEvent.click(screen.getByRole('button', { name: 'Feedback wait: 1.5d' }));
    expect(openEvidence.mock.calls[1][0].sections[0].rows.map((r: { candidateId: string }) => r.candidateId)).toEqual(['c1', 'c2']);
    fireEvent.click(screen.getByRole('button', { name: 'Review wait: 2.5d' }));
    expect(openEvidence.mock.calls[2][0].sections[0].rows.map((r: { candidateId: string }) => r.candidateId)).toEqual(['c4']);
    expect(screen.getByText('2 waits')).toBeTruthy();
  });

  it('shows "–" for a median with no wait measured, still opening the drawer', () => {
    renderWaiting(base);
    fireEvent.click(screen.getByRole('button', { name: 'Decision wait: —' }));
    expect(openEvidence.mock.calls[0][0].sections[0].rows).toEqual([]);
  });

  it('says why in place of the friction readings for a member locked out of a role they cover', () => {
    renderWaiting({ ...base, friction: null, frictionHidden: true });
    expect(screen.getAllByText('Covers roles outside your access')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /^Feedback wait:/ })).toBeNull();
  });

  it('says the friction readings are being measured until the metrics run answers', () => {
    renderWaiting({ ...base, friction: null, frictionMeasuring: true });
    expect(screen.getAllByText('Measuring')).toHaveLength(2);
  });

  it('says why there are no counts when no role in range lists them first', () => {
    renderWaiting({ ...base, rollup: null, scopeRoleCount: 0 });
    expect(screen.getAllByText('Not the listed hiring manager on a role in range')).toHaveLength(4);
  });

  it('waits for the rollup', () => {
    renderWaiting({ ...base, ready: false });
    expect(screen.queryByRole('button', { name: /^Feedback due/ })).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
  });
});

describe('Results in the period', () => {
  const hired = { candidate_id: 'h1', req_id: 'r1', hired_at: new Date('2026-09-01'), is_hire: true, disposition: CandidateDisposition.Hired } as Candidate;
  const hires = { total: 1, hiredIds: ['h1'], basis: 'recorded', basisLabel: 'recorded', range: { startDate: new Date('2026-08-03'), endDate: new Date('2026-11-01') }, comparison: { priorTotal: 3, priorIds: [], label: '3 in May 5 – Aug 2', rangeLabel: 'May 5 – Aug 2', elapsedToDate: false, days: 91, priorRange: { startDate: new Date(), endDate: new Date() } }, awaitingStart: null } as unknown as HiringOutcomes;
  const outcomes = { offersExtended: 2, offerAcceptanceRate: null, timeToFillMedian: 41.6, timeToFillSample: 1, ids: { hireIds: ['h1'], offerIds: ['h1', 'o1'], acceptedOfferIds: [], declinedOfferIds: [], timeToFillMeasuredIds: ['h1'], timeToFillExcludedIds: [] } } as unknown as OutcomeMetrics;
  const results: HmOutcomes = { hires, hiresCandidates: [hired], outcomes, reqs: [], candidates: [hired, { candidate_id: 'o1', req_id: 'r1', offer_extended_at: new Date('2026-10-01') } as Candidate] };

  it('shows hires against the prior period, offers, the accept rate and time to fill, each opening its rows', () => {
    inRouter(<HmResultsPanel results={results} name="Hank Manager" lookup={evidenceLookup([], [])} rangeLabel="Aug 3 – Nov 1, 2026" />);
    expect(screen.getByText('3 prior period')).toBeTruthy();
    expect(screen.getByText('No decided offer in range')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hires: 1' }));
    expect(openEvidence.mock.calls[0][0].sections[0].rows.map((r: { candidateId: string }) => r.candidateId)).toEqual(['h1']);
    fireEvent.click(screen.getByRole('button', { name: 'Offers: 2' }));
    expect(openEvidence.mock.calls[1][0].sections[0].rows.map((r: { candidateId: string }) => r.candidateId)).toEqual(['h1', 'o1']);
    fireEvent.click(screen.getByRole('button', { name: 'Time to fill: 42d' }));
    expect(openEvidence.mock.calls[2][0].title).toBe('Time to fill');
  });

  it('says how many decided offers the accept rate is taken over, a 0% included', () => {
    const declinedOne = { ...outcomes, offersExtended: 1, offerAcceptanceRate: 0, ids: { ...outcomes.ids!, offerIds: ['o1'], acceptedOfferIds: [], declinedOfferIds: ['o1'] } } as OutcomeMetrics;
    const { unmount } = inRouter(<HmResultsPanel results={{ ...results, outcomes: declinedOne }} name="Hank Manager" lookup={evidenceLookup([], [])} rangeLabel="Aug 3 – Nov 1, 2026" />);
    expect(screen.getByRole('button', { name: 'Accept rate: 0%' })).toBeTruthy();
    expect(screen.getByText('0 of 1 decided')).toBeTruthy();
    expect(screen.queryByText('No decided offer in range')).toBeNull();
    unmount();
    const mixed = { ...outcomes, offersExtended: 3, offerAcceptanceRate: 2 / 3, ids: { ...outcomes.ids!, offerIds: ['h1', 'o1', 'o2'], acceptedOfferIds: ['h1', 'o2'], declinedOfferIds: ['o1'] } } as OutcomeMetrics;
    inRouter(<HmResultsPanel results={{ ...results, outcomes: mixed }} name="Hank Manager" lookup={evidenceLookup([], [])} rangeLabel="Aug 3 – Nov 1, 2026" />);
    expect(screen.getByText('2 of 3 decided')).toBeTruthy();
  });

  it('names no base for a payload computed before the ids were kept', () => {
    const { ids: _ids, ...noIds } = { ...outcomes, offerAcceptanceRate: 0.5 };
    inRouter(<HmResultsPanel results={{ ...results, outcomes: noIds as OutcomeMetrics }} name="Hank Manager" lookup={evidenceLookup([], [])} rangeLabel="Aug 3 – Nov 1, 2026" />);
    expect(screen.getByRole('button', { name: 'Accept rate: 50%' })).toBeTruthy();
    expect(screen.queryByText(/decided/)).toBeNull();
  });

  it('says there is no period without a date range', () => {
    inRouter(<HmResultsPanel results={{ ...results, hires: null, outcomes: null }} name="Hank Manager" lookup={evidenceLookup([], [])} rangeLabel="the selected period" />);
    expect(screen.queryByRole('button', { name: /^Hires:/ })).toBeNull();
    expect(screen.getAllByText('—')).toHaveLength(4);
  });
});

describe('Their interviewing', () => {
  const card: ScorecardChaseRow = { candidateId: 'c1', reqId: 'r1', eventId: 'e1', stage: 'ONSITE', interviewAt: new Date('2026-10-27T12:00:00').getTime(), daysWaiting: 4, interviewerId: 'gh-hm-8', interviewName: 'Onsite', chaserId: 'rec-1' };
  const candidateById = () => new Map([['c1', { candidate_id: 'c1', req_id: 'r1' } as Candidate]]);
  const panel = (owed: ScorecardChaseRow[] | null, recorded = true) => inRouter(
    <HmInterviewingPanel hmId="gh-hm-8" owed={owed} interviewersRecorded={recorded} candidateById={candidateById} lookup={evidenceLookup([], [])} name="Hank Manager" rangeLabel="Aug 3 – Nov 1, 2026" from="Hank Manager" />,
  );

  it('counts their own owed scorecards, opening each card\'s candidate, and links their interview load', () => {
    panel([card]);
    fireEvent.click(screen.getByRole('button', { name: 'Scorecards they owe: 1' }));
    expect(openEvidence.mock.calls[0][0].sections[0].rows.map((r: { candidateId: string }) => r.candidateId)).toEqual(['c1']);
    fireEvent.click(screen.getByRole('button', { name: 'Interview load' }));
    expect(here.pathname).toBe('/diagnose/interviewers');
  });

  it('says why when the count is not known', () => {
    const { unmount } = panel(null);
    expect(screen.getByText('Measuring')).toBeTruthy();
    unmount();
    panel([], false);
    expect(screen.getByText('Interviewers are not recorded on interviews')).toBeTruthy();
  });
});
