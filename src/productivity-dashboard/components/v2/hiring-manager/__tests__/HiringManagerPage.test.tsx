/**
 * One hiring manager's page: the person from the address (never the master
 * filter), named the way names are shown, Back to the page that opened it;
 * a placeholder or unknown id is "not found", and a member whose locked
 * filters leave all of this person's roles out sees "no access" and nothing
 * else. Once shown: the name (on a phone too, once), one line of labeled
 * facts (the departments of their open roles, how many there are, which
 * opens them), then the panels in order, what to do first, their own name
 * plain in the shared panels.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import HiringManagerPage from '../HiringManagerPage';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { RequisitionStatus, type Requisition, type User } from '../../../../types/entities';
import type { MemberAccess } from '../../../../services/memberAccessService';
import type { OpenReqRow } from '../../../../services/openReqStatusService';

jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../hooks/dashboardContextObject', () => ({ useMemberAccess: jest.fn() }));
jest.mock('../../../../hooks/useEntityBrief', () => ({ useEntityBrief: jest.fn() }));
jest.mock('../../evidence', () => ({ useEvidence: jest.fn() }));
jest.mock('../useHmWaiting', () => ({ useHmWaiting: jest.fn() }));
jest.mock('../useHmOutcomes', () => ({ useHmOutcomes: jest.fn() }));
// The panels have their own tests; here each says it is there, in order, and what it was handed.
const mockPanelProps: Record<string, Record<string, unknown>> = {};
jest.mock('../../entity', () => ({
  NeedsAMovePanel: (props: Record<string, unknown>) => { mockPanelProps.needsAMove = props; return <section aria-label="Needs a move" />; },
  CloseToOfferPanel: (props: Record<string, unknown>) => { mockPanelProps.closeToOffer = props; return <section aria-label="Close to offer" />; },
}));
jest.mock('../HmWaitingPanel', () => ({ HmWaitingPanel: () => <section aria-label="Waiting on them" /> }));
jest.mock('../HmRolesPanel', () => ({ HmRolesPanel: (props: Record<string, unknown>) => { mockPanelProps.roles = props; return <section aria-label="Their roles" />; } }));
jest.mock('../HmResultsPanel', () => ({ HmResultsPanel: () => <section aria-label="Results in the period" /> }));
jest.mock('../HmInterviewingPanel', () => ({ HmInterviewingPanel: () => <section aria-label="Their interviewing" /> }));

const { useDashboard } = jest.requireMock('../../../../hooks/useDashboardContext') as { useDashboard: jest.Mock };
const { useMemberAccess } = jest.requireMock('../../../../hooks/dashboardContextObject') as { useMemberAccess: jest.Mock };
const { useEntityBrief } = jest.requireMock('../../../../hooks/useEntityBrief') as { useEntityBrief: jest.Mock };
const { useEvidence } = jest.requireMock('../../evidence') as { useEvidence: jest.Mock };
const { useHmWaiting } = jest.requireMock('../useHmWaiting') as { useHmWaiting: jest.Mock };
const { useHmOutcomes } = jest.requireMock('../useHmOutcomes') as { useHmOutcomes: jest.Mock };

const req = (id: string, hm: string, bu: string | null): Requisition => ({ req_id: id, req_title: `Role ${id}`, status: RequisitionStatus.Open, recruiter_id: 'rec-1', hiring_manager_id: hm, business_unit: bu } as Requisition);
const row = (r: Requisition): OpenReqRow => ({ req: r, openings: [], remaining: 1, capacityKnown: true, applications: [], stages: [], lastMovement: null, lastActivity: null, movementBusinessDays: null, signals: [], condition: 'No detected issues', managerIds: [r.hiring_manager_id ?? ''], ownershipVerified: true });
const users = [{ user_id: 'gh-hm-8', name: 'Hank Manager' }, { user_id: 'gh-hm-9', name: 'Nora Noroles' }] as User[];
const filters = { dateRange: { startDate: new Date('2026-08-01'), endDate: new Date('2026-11-01') }, useWeighted: false, normalizeByLoad: false, hiringManagerIds: ['someone-else'] };
const reqs = [req('r1', 'gh-hm-8', 'Sales'), req('r2', 'gh-hm-8', 'Eng'), req('r3', 'gh-hm-8', '  '), req('rq', 'gh-hm-8', 'Sales')];
// r-queue is a review queue: not a hiring role, so neither listed nor counted.
const config = { ...DEFAULT_CONFIG, requisitionPurposes: { rq: 'review_queue' as const } };

let location = { pathname: '', search: '' };
let routerState: unknown = null;
let openEvidence: jest.Mock;
function Probe() { const here = useLocation(); location = { pathname: here.pathname, search: here.search }; routerState = here.state; return null; }
function renderPage(hmId: string, state?: unknown) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: `/diagnose/hiring-managers/${hmId}`, state }]}>
      <DataMaskingProvider>
        <Routes><Route path="*" element={<><HiringManagerPage hmId={hmId} /><Probe /></>} /></Routes>
      </DataMaskingProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  localStorage.clear();
  openEvidence = jest.fn();
  useEvidence.mockReturnValue({ openEvidence, closeEvidence: jest.fn() });
  useMemberAccess.mockReturnValue(null);
  useDashboard.mockReturnValue({
    state: { dataStore: { requisitions: reqs, candidates: [], events: [], users, config }, filters, isLoading: false, workerCCDone: true },
    storeWithReviewQueues: undefined,
  });
  useEntityBrief.mockReturnValue({ brief: null, rows: reqs.map(row), build: null, cutoff: new Date('2026-11-01T12:00:00'), scorecardsReady: false });
  useHmWaiting.mockReturnValue({ rollup: null, ready: false, scopeRoleCount: 0, friction: null, frictionHidden: false, frictionMeasuring: false, candidateById: new Map(), asOfDate: new Date('2026-11-01T12:00:00') });
  useHmOutcomes.mockReturnValue({ hires: null, hiresCandidates: [], outcomes: null, reqs: [], candidates: [] });
});

describe('HiringManagerPage', () => {
  it('names the person from the address, whatever the Hiring managers filter holds, then the panels, what to do first', () => {
    renderPage('gh-hm-8');
    expect(screen.getByRole('heading', { name: 'Hank Manager' })).toBeTruthy();
    expect(useEntityBrief).toHaveBeenCalledWith({ kind: 'hm', id: 'gh-hm-8' });
    expect(screen.getAllByRole('region').map(region => region.getAttribute('aria-label'))).toEqual([
      'Needs a move', 'Close to offer', 'Waiting on them', 'Their roles', 'Results in the period', 'Their interviewing',
    ]);
  });

  it('keeps the name on screen on a phone, on the header row, said once', () => {
    renderPage('gh-hm-8');
    const title = screen.getByRole('heading', { level: 1, name: 'Hank Manager' });
    expect(title.className).toContain('max-md:text-lg');
    expect(title.className).not.toContain('max-md:sr-only');
    expect(screen.getAllByText('Hank Manager')).toHaveLength(1);
  });

  it('labels each header fact: the departments of their open roles, A to Z with none recorded last, each opening Leader View with Back to this person, then the open roles', () => {
    renderPage('gh-hm-8');
    expect(screen.getAllByRole('term').map(term => term.textContent)).toEqual(['Departments', 'Open roles']);
    const [departments, openRoles] = screen.getAllByRole('definition');
    expect(within(departments).getAllByRole('button').map(button => button.textContent)).toEqual(['Eng', 'Sales', 'No department recorded']);
    expect(within(openRoles).getAllByRole('button').map(button => button.textContent)).toEqual(['3']);
    fireEvent.click(screen.getByRole('button', { name: 'Eng' }));
    expect(location).toEqual({ pathname: '/leader', search: '?dept=Eng' });
    expect(routerState).toEqual({ from: '/diagnose/hiring-managers/gh-hm-8', fromLabel: 'Hank Manager' });
  });

  it('counts their open hiring roles, review queues left out, and the count opens exactly those roles', () => {
    renderPage('gh-hm-8');
    const count = screen.getByRole('button', { name: '3 open roles: open them' });
    expect(within(count).getByText('3')).toBeTruthy();
    fireEvent.click(count);
    expect(openEvidence).toHaveBeenCalledTimes(1);
    const request = openEvidence.mock.calls[0][0];
    expect(request.title).toBe('Open roles');
    expect(request.sections[0].requisitions.map((r: { reqId: string }) => r.reqId)).toEqual(['r1', 'r2', 'r3']);
  });

  it('counts a role on hold apart, as Open Req Status does, each count opening exactly its roles', () => {
    const paused = { ...row(req('rp', 'gh-hm-8', 'Eng')), condition: 'Paused' as const };
    useEntityBrief.mockReturnValue({ brief: null, rows: [...reqs.map(row), paused], build: null, cutoff: new Date('2026-11-01T12:00:00'), scorecardsReady: false });
    renderPage('gh-hm-8');
    fireEvent.click(screen.getByRole('button', { name: '3 open roles: open them' }));
    expect(openEvidence.mock.calls[0][0].sections[0].requisitions.map((r: { reqId: string }) => r.reqId)).toEqual(['r1', 'r2', 'r3']);
    const onHold = screen.getByRole('button', { name: '1 on hold, not counted: open them' });
    expect(onHold.textContent).toBe('+1 on hold');
    fireEvent.click(onHold);
    const request = openEvidence.mock.calls[1][0];
    expect(request.title).toBe('On hold');
    expect(request.sections[0].requisitions.map((r: { reqId: string }) => r.reqId)).toEqual(['rp']);
  });

  it('names no on-hold count when none of their roles is on hold', () => {
    renderPage('gh-hm-8');
    expect(screen.queryByRole('button', { name: /on hold/ })).toBeNull();
  });

  it('says Department for one, and names no department while they have no roles', () => {
    useEntityBrief.mockReturnValue({ brief: null, rows: [row(req('r1', 'gh-hm-8', 'Sales'))], build: null, cutoff: new Date('2026-11-01T12:00:00'), scorecardsReady: false });
    const { unmount } = renderPage('gh-hm-8');
    expect(screen.getAllByRole('term').map(term => term.textContent)).toEqual(['Department', 'Open roles']);
    unmount();
    useEntityBrief.mockReturnValue({ brief: null, rows: [], build: null, cutoff: new Date(), scorecardsReady: false });
    renderPage('gh-hm-8');
    expect(screen.getAllByRole('term').map(term => term.textContent)).toEqual(['Open roles']);
  });

  it('hands the shared panels their own id, so their name is plain in every row', () => {
    renderPage('gh-hm-8');
    expect(mockPanelProps.needsAMove).toMatchObject({ self: 'gh-hm-8', from: 'Hank Manager' });
    expect(mockPanelProps.closeToOffer).toMatchObject({ self: 'gh-hm-8', from: 'Hank Manager' });
  });

  it('gives Their roles the header\'s own drawers for its counts', () => {
    const paused = { ...row(req('rp', 'gh-hm-8', 'Eng')), condition: 'Paused' as const };
    useEntityBrief.mockReturnValue({ brief: null, rows: [...reqs.map(row), paused], build: null, cutoff: new Date('2026-11-01T12:00:00'), scorecardsReady: false });
    renderPage('gh-hm-8');
    fireEvent.click(screen.getByRole('button', { name: '3 open roles: open them' }));
    fireEvent.click(screen.getByRole('button', { name: '1 on hold, not counted: open them' }));
    const roles = mockPanelProps.roles as { onOpenRoles: () => void; onOpenOnHold: () => void };
    roles.onOpenRoles();
    roles.onOpenOnHold();
    expect(openEvidence.mock.calls[2][0]).toEqual(openEvidence.mock.calls[0][0]);
    expect(openEvidence.mock.calls[3][0]).toEqual(openEvidence.mock.calls[1][0]);
  });

  it('opens a person with a user record and no roles yet', () => {
    useEntityBrief.mockReturnValue({ brief: null, rows: [], build: null, cutoff: new Date(), scorecardsReady: false });
    renderPage('gh-hm-9');
    expect(screen.getByRole('heading', { name: 'Nora Noroles' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '0 open roles: open them' })).toBeTruthy();
  });

  it('says not found for an unknown or placeholder id', () => {
    const { unmount } = renderPage('gh-hm-404');
    expect(screen.getByText('Hiring manager not found')).toBeTruthy();
    unmount();
    renderPage('gh-hm-unknown');
    expect(screen.getByText('Hiring manager not found')).toBeTruthy();
    expect(useHmWaiting).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Go to Hiring managers' }));
    expect(location.pathname).toBe('/diagnose/hiring-managers');
  });

  it('shows a locked member only people with a role inside their lock, and reads nothing for the others', () => {
    const locked = (lockedFilters: MemberAccess['lockedFilters']) => useMemberAccess.mockReturnValue({ pages: null, lockedFilters, hideOfferPay: false });
    locked({ businessUnits: ['Support'] });
    const { unmount } = renderPage('gh-hm-8');
    expect(screen.getByText("You don't have access to this hiring manager")).toBeTruthy();
    expect(screen.queryByText('Hank Manager')).toBeNull();
    expect(useEntityBrief).not.toHaveBeenCalled();
    unmount();
    locked({ businessUnits: ['Eng'] });
    renderPage('gh-hm-8');
    expect(screen.getByRole('heading', { name: 'Hank Manager' })).toBeTruthy();
  });

  it('goes Back to the page that opened it', () => {
    renderPage('gh-hm-8', { from: '/diagnose/recruiter/rec-1?range=90', fromLabel: 'Recruiter' });
    fireEvent.click(screen.getByRole('button', { name: 'Back to Recruiter' }));
    expect(location).toEqual({ pathname: '/diagnose/recruiter/rec-1', search: '?range=90' });
  });
});
