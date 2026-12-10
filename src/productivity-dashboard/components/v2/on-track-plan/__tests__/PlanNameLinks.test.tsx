/**
 * On-track plan: a req's title opens its role page and its hiring manager
 * opens theirs, from the list; the plan's heading opens the role; a stage's
 * owner opens the recruiter or hiring manager page; a recruiter override in
 * Show your work opens the recruiter. Rows still open their plan or their
 * candidates, and a panel owner stays text.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ReqTriageGrid } from '../ReqTriageGrid';
import { StagePlanTable } from '../StagePlanTable';
import { PlanReqTitle } from '../PlanCardSummary';
import { ShowYourWorkDrawer } from '../ShowYourWorkDrawer';
import { ReqHealthStatus } from '../../../../types/dataHygieneTypes';
import type { ReqHealthAssessment } from '../../../../types/dataHygieneTypes';
import type { BackwardPlanMilestone, ShowYourWork } from '../../../../types/onTrackPlanTypes';
import type { User } from '../../../../types/entities';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false, default: () => false }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (value: string) => value, isMasked: false }) }));
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: { dataStore: { requisitions: [], candidates: [], users: [{ user_id: 'rec1', name: 'Rae Recruiter' }, { user_id: 'hm1', name: 'Hana Manager' }] } },
  }),
}));
const mockOpenEvidence = jest.fn();
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: () => {} }) }));

let location: { pathname: string; state: unknown } | null = null;
function Probe() {
  const here = useLocation();
  location = { pathname: here.pathname, state: here.state };
  return null;
}
function renderAt(node: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={['/plan/on-track']}>
      <Routes><Route path="*" element={<>{node}<Probe /></>} /></Routes>
    </MemoryRouter>,
  );
}
beforeEach(() => { location = null; mockOpenEvidence.mockClear(); });

const users = [{ user_id: 'rec1', name: 'Rae Recruiter' }, { user_id: 'hm1', name: 'Hana Manager' }] as User[];

describe('ReqTriageGrid', () => {
  it("the title opens the role page and the hiring manager theirs; the row still opens the req's plan", () => {
    const req = {
      req_id: 'A', req_title: 'Alpha engineer', status: 'Open', function: 'Engineering', level: 'IC3', hiring_manager_id: 'hm1',
      recruiter_id: 'rec1', target_start_date: null, opened_at: new Date(Date.UTC(2026, 2, 1)),
    } as never;
    const health = new Map<string, ReqHealthAssessment>([['A', {
      reqId: 'A', status: ReqHealthStatus.ACTIVE, daysSinceLastActivity: 2, daysOpen: 30, activeCandidateCount: 5,
      lastActivityDate: new Date(), reasons: [], excludedFromMetrics: false,
    }]]);
    const onSelect = jest.fn();
    renderAt(<ReqTriageGrid reqs={[req]} healthMap={health} candidateCountMap={new Map([['A', 5]])} users={users} targetTotalTTF={45} onSelect={onSelect} />);
    const table = screen.getByRole('table');
    fireEvent.click(within(table).getByRole('button', { name: 'Alpha engineer' }));
    expect(location).toEqual({ pathname: '/open-req-status/A', state: { from: '/plan/on-track', fromLabel: 'On-track plan' } });
    fireEvent.click(within(table).getByRole('button', { name: 'Hana Manager' }));
    expect(location?.pathname).toBe('/diagnose/hiring-managers/hm1');
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.click(within(table).getByText('Engineering', { exact: false }));
    expect(onSelect).toHaveBeenCalledWith('A');
  });
});

describe('StagePlanTable', () => {
  const milestones: BackwardPlanMilestone[] = [
    { stage: 'Screen', requiredP50: 10, requiredP75: 12, milestoneDateP50: null, milestoneDateP75: null, current: 3, gap: -7, currentCandidateIds: ['s1'] },
    { stage: 'HM Screen', requiredP50: 5, requiredP75: 6, milestoneDateP50: null, milestoneDateP75: null, current: 6, gap: 1 },
    { stage: 'Onsite', requiredP50: 3, requiredP75: 4, milestoneDateP50: null, milestoneDateP75: null, current: 1, gap: -2 },
  ];

  it("a stage's owner opens their page; the row still opens its candidates; a panel stays text", () => {
    renderAt(<StagePlanTable milestones={milestones} totalCandidates={10} activeCandidates={5} recruiterId="rec1" hmId="hm1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Rae Recruiter' }));
    expect(location?.pathname).toBe('/diagnose/recruiter/rec1');
    fireEvent.click(screen.getByRole('button', { name: 'Hana Manager' }));
    expect(location?.pathname).toBe('/diagnose/hiring-managers/hm1');
    expect(mockOpenEvidence).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Screen'));
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /panel/i })).toBeNull();
  });
});

describe('PlanReqTitle', () => {
  it('the heading opens the role page, except where it is for screen readers only', () => {
    const { unmount } = renderAt(<PlanReqTitle reqTitle="REQ-30 — Operations IC4" reqId="R30" />);
    fireEvent.click(screen.getByRole('button', { name: 'REQ-30 — Operations IC4' }));
    expect(location?.pathname).toBe('/open-req-status/R30');
    unmount();
    renderAt(<PlanReqTitle reqTitle="REQ-30 — Operations IC4" reqId="R30" hideName />);
    expect(screen.queryByRole('button', { name: 'REQ-30 — Operations IC4' })).toBeNull();
  });
});

describe('ShowYourWorkDrawer', () => {
  it('a recruiter override opens the recruiter page, closing the drawer first', () => {
    const onClose = jest.fn();
    const work = {
      segment: 'all roles', sampleSizes: {}, priorsUsed: [], priorContribution: 1, conversionRates: {}, stageDurations: {}, formulas: [], notes: [],
    } as unknown as ShowYourWork;
    renderAt(<ShowYourWorkDrawer showYourWork={work} overrides={{ recruiterId: 'rec1' }} users={users} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rae Recruiter' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(location?.pathname).toBe('/diagnose/recruiter/rec1');
  });
});
