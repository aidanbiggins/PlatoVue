/**
 * One application's page: the candidate printed the one way candidates are
 * printed, then one line of linked facts (the role, the credited recruiter,
 * the hiring manager, the stage and its days with the date, the source),
 * what to do (the role's brief for a current application; nothing left for
 * a closed one), the offer, the interviews with each interviewer's result in
 * the role page's words, the timeline, and the same person's other
 * applications. An id the data does not hold (or one deleted in the ATS) is
 * "not found", and a member whose locked filters leave the role or the
 * candidate's source out sees "no access" and nothing else.
 */
import React from 'react';
import { addDays } from 'date-fns';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import CandidatePage from '../CandidatePage';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { CandidateDisposition, CanonicalStage, EventType, RequisitionStatus, type Candidate, type Event, type Requisition, type User } from '../../../../types/entities';
import type { MemberAccess } from '../../../../services/memberAccessService';
import type { PhoneBrief, PhoneCandidate } from '../../../../services/phoneBriefService';
import type { OpenReqRow } from '../../../../services/openReqStatusService';
import type { CalendarInterview } from '../../../../services/interviewCalendarService';
import { NA } from '../../format';

jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../hooks/dashboardContextObject', () => ({ useMemberAccess: jest.fn() }));
jest.mock('../../../../hooks/useEntityBrief', () => ({ useEntityBrief: jest.fn() }));
jest.mock('../../../../hooks/useInterviewCalendar', () => ({ useInterviewCalendar: jest.fn() }));
let mockPhone = false;
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone, default: () => mockPhone }));
const mockScopeIds: string[][] = [];
const mockOpened: Array<{ title: string; description?: string; sections: Array<{ label?: string; rows: Array<{ reason?: string | null; interview?: { interviewers: Array<string | null> }; outstanding?: { openings: number | null } }> }> }> = [];
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: (request: never) => { mockOpened.push(request); } }) }));
jest.mock('../../common/CandidateLabel', () => ({
  CandidateNamesScope: ({ candidateIds, children }: { candidateIds: string[]; children: React.ReactNode }) => { mockScopeIds.push([...candidateIds]); return <>{children}</>; },
  useCandidateLabel: (candidateId: string) => ({ label: `Application ${candidateId}`, hasName: false, pending: false }),
}));

const { useDashboard } = jest.requireMock('../../../../hooks/useDashboardContext') as { useDashboard: jest.Mock };
const { useMemberAccess } = jest.requireMock('../../../../hooks/dashboardContextObject') as { useMemberAccess: jest.Mock };
const { useEntityBrief } = jest.requireMock('../../../../hooks/useEntityBrief') as { useEntityBrief: jest.Mock };
const { useInterviewCalendar } = jest.requireMock('../../../../hooks/useInterviewCalendar') as { useInterviewCalendar: jest.Mock };

const d = (iso: string) => new Date(`${iso}T12:00:00Z`);
const role = { req_id: 'gh-job-1', req_title: 'Build Engineer', status: RequisitionStatus.Open, recruiter_id: 'rec-1', hiring_manager_id: 'gh-hm-8', business_unit: 'Eng' } as Requisition;
const otherRole = { req_id: 'gh-job-2', req_title: 'Cloud Engineer', status: RequisitionStatus.Open, recruiter_id: 'rec-1', hiring_manager_id: 'gh-hm-8', business_unit: 'Eng' } as Requisition;
const salesRole = { req_id: 'gh-job-3', req_title: 'Account Executive', status: RequisitionStatus.Open, recruiter_id: 'rec-1', hiring_manager_id: 'gh-hm-9', business_unit: 'Sales' } as Requisition;
const users = [
  { user_id: 'rec-1', name: 'Owner Recruiter' },
  { user_id: 'rec-2', name: 'Credited Recruiter' },
  { user_id: 'gh-hm-8', name: 'Role Manager' },
  { user_id: 'gh-int-5', name: 'Panel Interviewer' },
  { user_id: 'gh-int-6', name: 'Second Interviewer' },
] as User[];
const app = (id: string, extra: Partial<Candidate> = {}): Candidate => ({
  candidate_id: id, req_id: 'gh-job-1', disposition: CandidateDisposition.Active, current_stage: 'ONSITE', source: 'Referral',
  applied_at: d('2026-09-01'), offer_extended_at: null, offer_accepted_at: null, hired_at: null, credited_to_id: 'rec-2', ...extra,
} as Candidate);
const filters = { dateRange: { startDate: new Date('2026-08-01'), endDate: new Date('2026-11-01') }, useWeighted: false, normalizeByLoad: false };
const moves: Event[] = [
  { event_id: 'e-1', candidate_id: 'gh-app-1', req_id: 'gh-job-1', event_type: EventType.STAGE_CHANGE, from_stage: 'APPLIED', to_stage: 'SCREEN', actor_user_id: 'rec-1', event_at: d('2026-09-03'), metadata_json: null },
  { event_id: 'e-2', candidate_id: 'gh-app-1', req_id: 'gh-job-1', event_type: EventType.STAGE_CHANGE, from_stage: 'SCREEN', to_stage: 'ONSITE', actor_user_id: 'rec-1', event_at: d('2026-10-20'), metadata_json: null },
];

let location = '';
function Probe() { location = useLocation().pathname; return null; }
function renderPage(candidateId: string | null) {
  localStorage.setItem('dataMaskingEnabled', 'false');
  return render(
    <DataMaskingProvider>
      <MemoryRouter initialEntries={[`/candidates/${candidateId ?? ''}`]}>
        <Routes><Route path="*" element={<><CandidatePage candidateId={candidateId} /><Probe /></>} /></Routes>
      </MemoryRouter>
    </DataMaskingProvider>,
  );
}
const withStores = (shown: Candidate[], raw: Candidate[] = shown, events: Event[] = moves, roles: Requisition[] = [role, otherRole, salesRole], config = DEFAULT_CONFIG) => {
  const store = { requisitions: roles, candidates: shown, events, users, config };
  useDashboard.mockReturnValue({
    state: { dataStore: store, filters, isLoading: false, datasetEpoch: 1 },
    storeWithReviewQueues: undefined,
    rawDataStore: { ...store, candidates: raw },
    bookedKits: new Set<string>(),
  });
};
const locked = (lockedFilters: MemberAccess['lockedFilters'], hideOfferPay = false) => useMemberAccess.mockReturnValue({ pages: null, lockedFilters, hideOfferPay });
const noBrief = { brief: null, rows: null, build: null, cutoff: d('2026-11-01'), scorecardsReady: false };

// A current application on its role's brief, at Onsite for 12 days (usually 5), the hiring manager's move.
const onsiteItem = (extra: Partial<PhoneCandidate> = {}): { item: PhoneCandidate; row: OpenReqRow } => {
  const candidate = app('gh-app-1');
  const row = { req: role, condition: 'Needs attention', remaining: 1, managerIds: ['gh-hm-8'] } as unknown as OpenReqRow;
  return {
    row,
    item: {
      journey: { candidate, stageEnteredAt: d('2026-10-20') } as PhoneCandidate['journey'], candidate, row, stage: CanonicalStage.ONSITE, stageLabel: 'Onsite',
      ageDays: 12, usualDays: 5, lineDays: 7.5, votes: { yes: 2, no: 0 }, offerChance: null, nextInterviewAt: null, offerNotSent: false, parked: false, owner: { id: 'gh-hm-8', kind: 'HM' },
      ...extra,
    },
  };
};
const withBrief = (brief: PhoneBrief, row: OpenReqRow) => useEntityBrief.mockReturnValue({ brief, rows: [row], build: { inventory: [row], pipelineEvidence: () => ({ stages: [] }) }, cutoff: d('2026-11-01'), scorecardsReady: true });
const emptyBrief: PhoneBrief = { closeToOffer: [], closeToOfferUntimed: [], stuckAfterYes: [], waiting: [], parked: [], people: [], roles: [], timing: { current: 1, assessed: 1 } };

const calendarInterview = (extra: Partial<CalendarInterview> = {}) => ({
  eventId: 'iv-1', status: 'completed', datedBy: 'slot', closedBefore: null, candidateClosed: false, stage: 'ONSITE', kit: 'Systems design',
  startedAt: d('2026-10-22'), endedAt: d('2026-10-22'), durationMin: 60, rescheduleCount: 0, reschedule: { moves: 0, rebooked: false, originalStartedAt: null, afterDecline: false },
  cancelledAt: null, candidateId: 'gh-app-1', atsCandidateId: null, reqId: 'gh-job-1', reqTitle: 'Build Engineer', reqNumber: null,
  recruiterId: 'rec-1', recruiterName: 'Owner Recruiter', hiringManagerId: 'gh-hm-8', hiringManagerName: 'Role Manager', scheduledByName: null, scheduledById: null,
  interviewers: [{ id: 'gh-int-5', name: 'Panel Interviewer', response: 'accepted', kitCount: 3, windowCount: 5, experienced: true, partial: false, scorecard: { submittedAt: d('2026-10-23'), recommendation: 'strong_yes' } }],
  ...extra,
} as unknown as CalendarInterview);
const withCalendar = (interviews: CalendarInterview[]) => {
  const config = { kitActiveMinInterviews: 3, kitWindowDays: 90, staleScheduledHours: 48, chaseAfterHours: 48, countScorecardOnlyInterviews: true };
  // The data holds interview records, so the panel shows.
  const held: Event = { event_id: 'e-3', candidate_id: 'gh-app-1', req_id: 'gh-job-1', event_type: EventType.INTERVIEW_COMPLETED, from_stage: null, to_stage: 'ONSITE', actor_user_id: 'rec-1', event_at: d('2026-10-22'), metadata_json: null };
  withStores([app('gh-app-1')], [app('gh-app-1')], [...moves, held]);
  useInterviewCalendar.mockReturnValue({ data: { asOf: d('2026-11-01'), interviews, from: d('2025-11-01'), countsFrom: null, countsFromWindow: false, unplaced: 0, config }, error: null, building: false, retry: () => {} });
};

beforeEach(() => {
  mockPhone = false;
  mockScopeIds.length = 0;
  mockOpened.length = 0;
  useMemberAccess.mockReturnValue(null);
  useEntityBrief.mockReturnValue(noBrief);
  useInterviewCalendar.mockReturnValue({ data: null, error: null, building: false, retry: () => {} });
  withStores([app('gh-app-1'), app('gh-app-gone', { removed_in_ats_at: new Date('2026-10-01') })]);
});

describe('CandidatePage', () => {
  it('prints the candidate from a names scope for this one id, and links the role', () => {
    renderPage('gh-app-1');
    expect(screen.getByRole('heading', { name: 'Application gh-app-1' })).toBeTruthy();
    expect(mockScopeIds).toContainEqual(['gh-app-1']);
    fireEvent.click(screen.getByRole('button', { name: 'Build Engineer' }));
    expect(location).toBe('/open-req-status/gh-job-1');
  });

  it('says not found for an id the data does not hold, one deleted in the ATS, or none', () => {
    for (const id of ['gh-app-404', 'gh-app-gone', null]) {
      const { unmount } = renderPage(id);
      expect(screen.getByText('Candidate not found')).toBeTruthy();
      expect(screen.queryByRole('region', { name: 'What to do' })).toBeNull();
      unmount();
    }
  });

  it('shows a locked member only applications inside their lock', () => {
    locked({ businessUnits: ['Sales'] });
    const { unmount } = renderPage('gh-app-1');
    expect(screen.getByText("You don't have access to this candidate")).toBeTruthy();
    expect(screen.queryByText('Application gh-app-1')).toBeNull();
    unmount();
    locked({ businessUnits: ['Eng'] });
    renderPage('gh-app-1');
    expect(screen.getByRole('heading', { name: 'Application gh-app-1' })).toBeTruthy();
  });

  it('treats an application the source lock leaves out as outside the member\'s scope', () => {
    withStores([], [app('gh-app-1')]);
    locked({ sources: ['Referral'] });
    const { unmount } = renderPage('gh-app-1');
    expect(screen.getByText("You don't have access to this candidate")).toBeTruthy();
    unmount();
    // Left out only by the reader's own Source filter: still their workspace's application.
    useMemberAccess.mockReturnValue(null);
    renderPage('gh-app-1');
    expect(screen.getByRole('heading', { name: 'Application gh-app-1' })).toBeTruthy();
    expect(screen.getByText(/outside your Source filter/)).toBeTruthy();
  });

  it('lets a member with recruiters fixed open an application credited to one of them on another recruiter\'s role', () => {
    // The application is credited to rec-2 on a role rec-1 owns.
    locked({ recruiterIds: ['rec-2'] });
    const { unmount } = renderPage('gh-app-1');
    expect(screen.getByRole('heading', { name: 'Application gh-app-1' })).toBeTruthy();
    // The role's brief reads the role by its owner, so it is outside their filters: no build runs.
    expect(within(screen.getByRole('region', { name: 'What to do' })).getByText(/This role is outside the filters an admin in your organization set for you/)).toBeTruthy();
    expect(useEntityBrief.mock.calls[0][1]).toEqual({ build: expect.objectContaining({ build: null }) });
    unmount();
    // Neither the role's owner nor credited: no access.
    locked({ recruiterIds: ['rec-3'] });
    const other = renderPage('gh-app-1');
    expect(screen.getByText("You don't have access to this candidate")).toBeTruthy();
    other.unmount();
    // The role's owner: the role's brief is theirs.
    useEntityBrief.mockClear();
    locked({ recruiterIds: ['rec-1'] });
    renderPage('gh-app-1');
    expect(screen.getByRole('heading', { name: 'Application gh-app-1' })).toBeTruthy();
    expect(useEntityBrief.mock.calls[0][1]).toBeUndefined();
  });

  it('keeps a credited application inside the recruiter lock only when the other fixed filters hold too', () => {
    locked({ recruiterIds: ['rec-2'], businessUnits: ['Sales'] });
    renderPage('gh-app-1');
    expect(screen.getByText("You don't have access to this candidate")).toBeTruthy();
  });

  it('says at once why a role has no live brief, and runs no Open Req build for it', () => {
    const cases: Array<[Partial<Requisition>, typeof DEFAULT_CONFIG, RegExp]> = [
      [{ status: RequisitionStatus.Closed }, DEFAULT_CONFIG, /This role is not open/],
      [{ status: RequisitionStatus.Open, raw_status: 'Draft' }, DEFAULT_CONFIG, /This role is not open/],
      [{ status: RequisitionStatus.OnHold }, DEFAULT_CONFIG, /This role is paused/],
      [{}, { ...DEFAULT_CONFIG, requisitionPurposes: { 'gh-job-1': 'review_queue' } }, /This role is a review queue/],
    ];
    for (const [change, config, reason] of cases) {
      useEntityBrief.mockClear();
      withStores([app('gh-app-1')], [app('gh-app-1')], moves, [{ ...role, ...change }, otherRole, salesRole], config);
      const { unmount } = renderPage('gh-app-1');
      expect(within(screen.getByRole('region', { name: 'What to do' })).getByText(reason)).toBeTruthy();
      expect(useEntityBrief.mock.calls[0][1]).toEqual({ build: expect.objectContaining({ build: null }) });
      unmount();
    }
  });

  it('weighs an offer out against the role\'s openings with no build, on a paused role', () => {
    const today = new Date();
    const paused = { ...role, status: RequisitionStatus.OnHold, openings_count: 2, raw_data: { openings_observed: true, openings: [{ id: 'o-1', status: 'open' }, { id: 'o-2', status: 'open' }] } } as Requisition;
    withStores([app('gh-app-1', { offer_extended_at: addDays(today, -2) })], undefined, moves, [paused, otherRole, salesRole]);
    renderPage('gh-app-1');
    expect(useEntityBrief.mock.calls[0][1]).toEqual({ build: expect.objectContaining({ build: null }) });
    fireEvent.click(within(screen.getByRole('region', { name: 'Offer' })).getByRole('button', { name: /Out for 2 days/ }));
    expect(mockOpened[0].sections[0].rows[0].outstanding?.openings).toBe(2);
  });

  it('names the credited recruiter, the hiring manager, the stage with its days and entry date, and the source', () => {
    renderPage('gh-app-1');
    fireEvent.click(screen.getByRole('button', { name: 'Credited Recruiter' }));
    expect(location).toBe('/diagnose/recruiter/rec-2');
    expect(screen.queryByText('Owner Recruiter')).toBeNull();
    expect(screen.getByRole('button', { name: 'Role Manager' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /12 days in Onsite since Oct 20, 2026/ })).toBeTruthy();
    expect(screen.getByText('Referral')).toBeTruthy();
  });

  it('leaves how and when a closed application ended to the header, and runs no Open Req build for it', () => {
    withStores([app('gh-app-1', { disposition: CandidateDisposition.Rejected, rejected_at: d('2026-10-25') })]);
    renderPage('gh-app-1');
    const panel = screen.getByRole('region', { name: 'What to do' });
    expect(within(panel).getByText('Closed: nothing to do')).toBeTruthy();
    expect(within(panel).queryByText('Rejected')).toBeNull();
    expect(within(panel).queryByText('Oct 25, 2026')).toBeNull();
    // The header's Stage fact says it once.
    const stage = screen.getByText('Stage', { selector: 'dt' }).parentElement as HTMLElement;
    expect(stage.textContent).toContain('Rejected · Oct 25, 2026');
    // A held build of none: the hook builds nothing.
    expect(useEntityBrief.mock.calls[0][1]).toEqual({ build: expect.objectContaining({ build: null }) });
  });

  it('reads a current application\'s place on its role\'s brief in Needs a move\'s words, and says each fact once', () => {
    const { item, row } = onsiteItem();
    withBrief({ ...emptyBrief, stuckAfterYes: [item], waiting: [item] }, row);
    renderPage('gh-app-1');
    expect(useEntityBrief.mock.calls[0]).toEqual([{ kind: 'role', reqId: 'gh-job-1' }, undefined]);
    const panel = screen.getByRole('region', { name: 'What to do' });
    // Reason, then Waiting, then Whose move.
    expect(within(panel).getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['Reason', 'Waiting', 'Whose move']);
    expect(within(panel).getByText('Stuck after a yes')).toBeTruthy();
    expect(within(panel).getByText('12 days')).toBeTruthy();
    expect(panel.textContent).toContain('usually 5 days · since Oct 20');
    expect(within(panel).getByRole('button', { name: 'Role Manager' })).toBeTruthy();
    expect(within(panel).getByText('Hiring manager')).toBeTruthy();
    // The row already gives the days in Onsite and whose move it is: those tiles are left out.
    const tiles = panel.querySelector('dl') as HTMLElement;
    expect(within(tiles).queryByText('In Onsite')).toBeNull();
    expect(within(tiles).queryByText('Whose move')).toBeNull();
    expect(within(tiles).getByText('2 yes')).toBeTruthy();
    expect(tiles.className).toContain('grid-cols-2');
    expect(tiles.className).toContain('lg:grid-cols-3');
  });

  it('shows one interview\'s owed cards as one row naming every interviewer, and keeps the stage and owner tiles beside it', () => {
    // Close to offer puts the application on the brief without a candidate row; the cards are on the panel's people.
    const { item, row } = onsiteItem();
    const card = (interviewerId: string, daysWaiting: number) => ({
      candidateId: 'gh-app-1', reqId: 'gh-job-1', eventId: `iv-${interviewerId}`, stage: 'ONSITE', interviewAt: d('2026-10-22').getTime(), daysWaiting, interviewerId, interviewName: 'Presentation', chaserId: 'rec-1',
    });
    const people = [{ scorecards: [card('gh-int-5', 10)] }, { scorecards: [card('gh-int-6', 10)] }] as unknown as PhoneBrief['people'];
    withBrief({ ...emptyBrief, closeToOffer: [item], people }, row);
    renderPage('gh-app-1');
    const panel = screen.getByRole('region', { name: 'What to do' });
    expect(within(panel).getByText('2 scorecards owed')).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Panel Interviewer' })).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Second Interviewer' })).toBeTruthy();
    expect(within(panel).getByText('Interviewers')).toBeTruthy();
    expect(panel.textContent).toContain('Presentation · Oct 22');
    // A scorecard row counts from the interview and names interviewers: both tiles stay.
    const tiles = panel.querySelector('dl') as HTMLElement;
    expect(within(tiles).getByRole('button', { name: /Time in Onsite: 12 days/ })).toBeTruthy();
    expect(within(tiles).getByText('Whose move')).toBeTruthy();
    // The row's drawer names everyone who owes a card.
    fireEvent.click(within(panel).getByText('2 scorecards owed'));
    expect(mockOpened[0].description).toMatch(/2 scorecards owed on this interview by Panel Interviewer and Second Interviewer/);
    expect(mockOpened[0].sections[0].rows.map(owed => owed.reason)).toEqual(['Owed by Panel Interviewer', 'Owed by Second Interviewer']);
  });

  it('shows no sort picker on a phone for a single to-do, and one for several', () => {
    mockPhone = true;
    const { item, row } = onsiteItem();
    withBrief({ ...emptyBrief, stuckAfterYes: [item], waiting: [item] }, row);
    const { unmount } = renderPage('gh-app-1');
    expect(within(screen.getByRole('region', { name: 'What to do' })).queryByText('Sort by')).toBeNull();
    unmount();
    const people = [{ scorecards: [{ candidateId: 'gh-app-1', reqId: 'gh-job-1', eventId: 'iv-9', stage: 'ONSITE', interviewAt: d('2026-10-22').getTime(), daysWaiting: 10, interviewerId: 'gh-int-5', interviewName: null, chaserId: 'rec-1' }] }] as unknown as PhoneBrief['people'];
    withBrief({ ...emptyBrief, stuckAfterYes: [item], waiting: [item], people }, row);
    renderPage('gh-app-1');
    expect(within(screen.getByRole('region', { name: 'What to do' })).getByText('Sort by')).toBeTruthy();
  });

  it('lists every stage the application entered in the page\'s stage words, with the date, the days to the next move, and the current stage\'s days so far', () => {
    renderPage('gh-app-1');
    const timeline = screen.getByRole('region', { name: 'Timeline' });
    expect(within(timeline).getByText('Applied')).toBeTruthy();
    expect(within(timeline).getByText('Recruiter screen')).toBeTruthy();
    expect(within(timeline).getByText('Sep 3, 2026')).toBeTruthy();
    expect(within(timeline).getByText('47 days')).toBeTruthy();
    expect(within(timeline).getByText('Oct 20, 2026')).toBeTruthy();
    // Onsite is where it is now: the header's 12 days, still running.
    expect(within(timeline).getByText('12 days so far')).toBeTruthy();
    expect(screen.getByRole('button', { name: /12 days in Onsite since Oct 20, 2026/ })).toBeTruthy();
  });

  it('keeps the dash on a closed application\'s last stage', () => {
    withStores([app('gh-app-1', { disposition: CandidateDisposition.Rejected, rejected_at: d('2026-10-25') })]);
    renderPage('gh-app-1');
    const timeline = screen.getByRole('region', { name: 'Timeline' });
    expect(within(timeline).queryByText(/so far/)).toBeNull();
  });

  it('shows each interview with its interviewers linked and each result in the role page\'s words', () => {
    withCalendar([calendarInterview()]);
    renderPage('gh-app-1');
    const panel = screen.getByRole('region', { name: 'Interviews and scorecards' });
    expect(within(panel).getByText('Systems design')).toBeTruthy();
    expect(within(panel).getByRole('columnheader', { name: /Interviewers and scorecards/ })).toBeTruthy();
    expect(within(panel).getByRole('button', { name: 'Panel Interviewer' })).toBeTruthy();
    expect(within(panel).getByText('Strong yes')).toBeTruthy();
    const filed = within(panel).getByRole('button', { name: /1 scorecard in: 1 yes/ });
    // The separator is its own hidden mark, so the flex gap spaces it.
    expect(filed.querySelector('[aria-hidden="true"]')?.textContent).toBe('·');
  });

  it('says owed, overdue or not filed beside each interviewer as the role page does, and the owed count opens each card', () => {
    const two = (extra: Partial<CalendarInterview>) => calendarInterview({
      interviewers: [
        { id: 'gh-int-5', name: 'Panel Interviewer', response: 'accepted', kitCount: 3, windowCount: 5, experienced: true, partial: false, scorecard: { submittedAt: d('2026-10-23'), recommendation: null } },
        { id: 'gh-int-6', name: 'Second Interviewer', response: 'accepted', kitCount: 3, windowCount: 5, experienced: true, partial: false, scorecard: null },
      ],
      ...extra,
    } as unknown as Partial<CalendarInterview>);
    // Ten days past, on a candidate still in play: overdue, and every owed card is, so one number says it.
    withCalendar([two({})]);
    const { unmount } = renderPage('gh-app-1');
    let panel = screen.getByRole('region', { name: 'Interviews and scorecards' });
    // Filed with no recommendation: the role page's dash.
    expect(panel.textContent).toContain(`Panel Interviewer · ${NA} no recommendation recorded`);
    expect(panel.textContent).toContain('Second Interviewer · overdue');
    fireEvent.click(within(panel).getByRole('button', { name: /1 scorecard owed, 1 overdue. Open each one/ }));
    expect(within(panel).getByRole('button', { name: /owed, 1 overdue/ }).textContent).toBe('1 overdue');
    expect(mockOpened[0].title).toBe('Scorecards owed');
    expect(mockOpened[0].sections[0].rows).toHaveLength(1);
    expect(mockOpened[0].sections[0].rows[0].interview?.interviewers).toEqual(['Second Interviewer']);
    unmount();
    // The application has closed: not filed, and the count still opens the card.
    mockOpened.length = 0;
    withCalendar([two({ candidateClosed: true })]);
    renderPage('gh-app-1');
    panel = screen.getByRole('region', { name: 'Interviews and scorecards' });
    expect(panel.textContent).toContain('Second Interviewer · not filed');
    fireEvent.click(within(panel).getByRole('button', { name: /1 scorecard not filed/ }));
    expect(mockOpened[0].title).toBe('Scorecards not filed');
  });

  it('opens one row per owed card when a panel owes several on one interview', () => {
    const unfiled = (id: string, name: string) => ({ id, name, response: 'accepted', kitCount: 3, windowCount: 5, experienced: true, partial: false, scorecard: null });
    withCalendar([calendarInterview({ interviewers: [unfiled('gh-int-5', 'Panel Interviewer'), unfiled('gh-int-6', 'Second Interviewer')] } as unknown as Partial<CalendarInterview>)]);
    renderPage('gh-app-1');
    const panel = screen.getByRole('region', { name: 'Interviews and scorecards' });
    const owed = within(panel).getByRole('button', { name: /2 scorecards owed, 2 overdue/ });
    expect(owed.textContent).toBe('2 overdue');
    fireEvent.click(owed);
    expect(mockOpened[0].sections[0].rows.map(row => row.interview?.interviewers)).toEqual([['Panel Interviewer'], ['Second Interviewer']]);
  });

  it('puts each interview\'s interviewers and results on the face of its phone card', () => {
    mockPhone = true;
    withCalendar([calendarInterview()]);
    renderPage('gh-app-1');
    const panel = screen.getByRole('region', { name: 'Interviews and scorecards' });
    expect(within(panel).getByRole('button', { name: 'Panel Interviewer' })).toBeTruthy();
    expect(within(panel).getByText('Strong yes')).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: /Interviewers and/ })).toBeNull();
  });

  it('shows an offer out with its days and expiry, and its terms only to a member who may see pay', () => {
    // Days out and to expiry run to today, in calendar days.
    const today = new Date();
    withStores([app('gh-app-1', { offer_extended_at: addDays(today, -7), offer_expires_at: addDays(today, 3), offer_base_salary: 150000, offer_currency: 'USD' })]);
    const { unmount } = renderPage('gh-app-1');
    let panel = screen.getByRole('region', { name: 'Offer' });
    expect(within(panel).getByText('Offer out')).toBeTruthy();
    expect(within(panel).getByRole('button', { name: /Out for 7 days/ })).toBeTruthy();
    expect(within(panel).getByText(/in 3 days/)).toBeTruthy();
    expect(within(panel).getByText('$150,000')).toBeTruthy();
    unmount();
    locked(null, true);
    renderPage('gh-app-1');
    panel = screen.getByRole('region', { name: 'Offer' });
    expect(within(panel).queryByText('$150,000')).toBeNull();
    expect(within(panel).getByText('Hidden for your account')).toBeTruthy();
  });

  it('lists the same person\'s other applications inside the member\'s lock, each opening its own page', () => {
    withStores([
      app('gh-app-1', { ats_candidate_id: '77' }),
      app('gh-app-2', { ats_candidate_id: '77', req_id: 'gh-job-2', disposition: CandidateDisposition.Withdrawn }),
      app('gh-app-3', { ats_candidate_id: '77', req_id: 'gh-job-3' }),
    ]);
    locked({ businessUnits: ['Eng'] });
    renderPage('gh-app-1');
    const panel = screen.getByRole('region', { name: 'Other applications' });
    expect(within(panel).getByText('Cloud Engineer')).toBeTruthy();
    expect(within(panel).queryByText('Account Executive')).toBeNull();
    // The role is plain text: the row opens the application.
    expect(within(panel).queryByRole('button', { name: 'Cloud Engineer' })).toBeNull();
    fireEvent.click(within(panel).getByText('Withdrew'));
    expect(location).toBe('/candidates/gh-app-2');
  });

  it('tells look-alike applications apart by req number, counting this page\'s own role, and opens one from its phone title', () => {
    const numbered = { ...role, req_number: 'JR-1' } as Requisition;
    const twin = { ...role, req_id: 'gh-job-4', req_number: 'JR-4' } as Requisition;
    withStores([
      app('gh-app-1', { ats_candidate_id: '77' }),
      app('gh-app-4', { ats_candidate_id: '77', req_id: 'gh-job-4' }),
      app('gh-app-2', { ats_candidate_id: '77', req_id: 'gh-job-2' }),
    ], undefined, moves, [numbered, otherRole, salesRole, twin]);
    const { unmount } = renderPage('gh-app-1');
    let panel = screen.getByRole('region', { name: 'Other applications' });
    // Same title as this page's role: its req number says which. A title of its own needs none.
    expect(within(panel).getByText('JR-4')).toBeTruthy();
    expect(within(panel).queryByText('JR-1')).toBeNull();
    expect(panel.textContent).not.toContain('Also on');
    unmount();
    mockPhone = true;
    renderPage('gh-app-1');
    panel = screen.getByRole('region', { name: 'Other applications' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Cloud Engineer' }));
    expect(location).toBe('/candidates/gh-app-2');
  });

  it('puts "Open in Greenhouse" beside the title on wider screens, and keeps a short link in the facts on a phone', () => {
    withStores([app('gh-app-1', { ats_candidate_id: '77' })]);
    const { unmount } = renderPage('gh-app-1');
    let link = screen.getByRole('link', { name: 'Open Application gh-app-1 in Greenhouse' });
    expect(link.textContent).toBe('Open in Greenhouse');
    expect(link.closest('dl')).toBeNull();
    unmount();
    mockPhone = true;
    renderPage('gh-app-1');
    link = screen.getByRole('link', { name: 'Open Application gh-app-1 in Greenhouse' });
    expect(link.textContent).toBe('Greenhouse');
    expect(link.closest('dl')).not.toBeNull();
  });

  it('keeps the name on screen once on a phone, leads the facts with the stage and spells the people\'s labels out, as the role page does', () => {
    mockPhone = true;
    renderPage('gh-app-1');
    expect(screen.getByRole('heading', { name: 'Application gh-app-1' })).toBeTruthy();
    expect(screen.getAllByText('Application gh-app-1')).toHaveLength(1);
    const stage = screen.getByText('Stage', { selector: 'dt' }).parentElement as HTMLElement;
    expect(stage.className).toContain('max-md:order-first');
    expect(screen.getByText('Recruiter', { selector: 'dt' })).toBeTruthy();
    expect(screen.getByText('Hiring manager', { selector: 'dt' })).toBeTruthy();
    expect(screen.queryByText('Rec')).toBeNull();
  });

  it('puts an offer before the interviews and the timeline', () => {
    const today = new Date();
    withStores([app('gh-app-1', { offer_extended_at: addDays(today, -2) })]);
    renderPage('gh-app-1');
    const order = screen.getAllByRole('region').map(region => region.getAttribute('aria-label'));
    expect(order.indexOf('What to do')).toBeLessThan(order.indexOf('Offer'));
    expect(order.indexOf('Offer')).toBeLessThan(order.indexOf('Timeline'));
  });

  it('lists the same person\'s application credited to a locked recruiter on another recruiter\'s role, by the page\'s own rule', () => {
    const cellByOther = { ...otherRole, recruiter_id: 'rec-9' } as Requisition;
    const salesByOther = { ...salesRole, recruiter_id: 'rec-9', business_unit: 'Eng' } as Requisition;
    withStores([
      app('gh-app-1', { ats_candidate_id: '77' }),
      // On rec-9's role, credited to rec-1: inside a lock on rec-1.
      app('gh-app-2', { ats_candidate_id: '77', req_id: 'gh-job-2', credited_to_id: 'rec-1' }),
      // On rec-9's role, credited to rec-2: outside it.
      app('gh-app-3', { ats_candidate_id: '77', req_id: 'gh-job-3', credited_to_id: 'rec-2' }),
    ], undefined, moves, [role, cellByOther, salesByOther]);
    locked({ recruiterIds: ['rec-1'] });
    renderPage('gh-app-1');
    const panel = screen.getByRole('region', { name: 'Other applications' });
    expect(within(panel).getByText('Cloud Engineer')).toBeTruthy();
    expect(within(panel).queryByText('Account Executive')).toBeNull();
  });
});
