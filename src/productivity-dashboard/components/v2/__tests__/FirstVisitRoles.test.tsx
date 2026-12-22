// The first visit's "Roles that need you" on the desktop Command Center: the
// phone's Today list exactly (same roles, same order, same cut), each line
// and the count opening its rows, every state, the events once, and the
// Greenhouse "still reading interviews" state from gh_sync_state.
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { buildPhoneBrief, type PhoneBrief } from '../../../services/phoneBriefService';
import type { OpenReqRow } from '../../../services/openReqStatusService';
import type { ApplicationJourney, ReqPipelineEvidence, StageEvidence } from '../../../services/openReqPipelineEvidence';
import { PIPELINE_STAGES, type PipelineStage } from '../../../services/openReqStageVisibility';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, CanonicalStage, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Requisition, User } from '../../../types/entities';
import type { AtsSyncResource, AtsSyncStatus } from '../../../hooks/useAtsSyncStatus';
import { PhoneToday, type PhoneScreenProps } from '../phone/PhoneScreens';
import type { PhoneData } from '../phone/usePhoneData';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { FirstVisitRoles, FirstVisitRolesView, FIRST_VISIT_NONE, FIRST_VISIT_SYNCING } from '../FirstVisitRoles';
import { interviewsStillSyncing } from '../greenhouseSyncSteps';
import { useEntityBrief } from '../../../hooks/useEntityBrief';
import { trackEvent } from '../../../services/analyticsService';

jest.mock('../../../hooks/useEntityBrief', () => ({ useEntityBrief: jest.fn() }));
jest.mock('../../../services/analyticsService', () => ({ trackEvent: jest.fn() }));
const mockOpenEvidence = jest.fn();
jest.mock('../evidence/EvidenceProvider', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence }) }));

// ---- One shared fixture: six open roles, four needing attention, in an order the sort has to work out. ----

const users = [{ user_id: 'rec-1', name: 'Riley Recruiter' }, { user_id: 'hm-1', name: 'Harper Manager' }] as User[];
const req = (id: string, title: string): Requisition => ({ req_id: id, req_title: title, status: RequisitionStatus.Open, recruiter_id: 'rec-1', hiring_manager_id: 'hm-1' } as Requisition);
const reqs = [
  req('r-a', 'Build Engineer'), req('r-b', 'Account Executive'), req('r-c', 'Data Analyst'),
  req('r-d', 'Field Technician'), req('r-e', 'Office Manager'), req('r-f', 'Payroll Specialist'),
];
const noMovement = { id: 'no-movement', title: 'No recorded stage movement', detail: '', count: 2, action: '' };
const row = (requisition: Requisition, condition: OpenReqRow['condition'], movementBusinessDays: number | null = null): OpenReqRow => ({
  req: requisition, openings: [], remaining: 2, capacityKnown: true, applications: [], stages: [], lastMovement: null, lastActivity: null,
  movementBusinessDays, signals: condition === 'Needs attention' ? [noMovement] : [], condition, managerIds: ['hm-1'], ownershipVerified: true,
});
const candidate = (id: string, reqId: string, stage: PipelineStage): Candidate => ({ candidate_id: id, req_id: reqId, disposition: CandidateDisposition.Active, current_stage: stage, applied_at: new Date('2026-11-01') } as Candidate);
const journey = (id: string, reqId: string, stage: PipelineStage, ageDays: number): ApplicationJourney => ({
  candidate: candidate(id, reqId, stage), current: stage, active: true, reached: new Map(), ageDays, stageEnteredAt: new Date('2026-11-20'), observedAgeDays: ageDays, offerAgeDays: null, nextInterview: null,
  acceptedAt: null, plannedStart: null, outcomes: new Map(), feedback: null, votes: { yes: 0, no: 0 }, stageBaseline: { medianDays: 4, sampleSize: 40, cohort: 'company' }, offerChance: null,
} as unknown as ApplicationJourney);
function evidence(stale: ApplicationJourney[]): ReqPipelineEvidence {
  const stages: StageEvidence[] = [...PIPELINE_STAGES, { key: 'Other' as const, label: 'Unmapped' }].map(stage => {
    const here = stale.filter(item => item.current === stage.key);
    return { key: stage.key, label: stage.label, current: here, ever: here, recent: [], stale: here, assessed: here.length, scheduled: 0, resolved: [], passed: 0, expected: null } as unknown as StageEvidence;
  });
  return { stages, accepted: [], upcomingStarts: [], staleRatio: 1.5 } as unknown as ReqPipelineEvidence;
}
// Waiting per role: r-c 3 (and 1 parked), r-a 2, r-d 2 (title after r-a), r-b 0; r-e and r-f are not flagged.
const waits: Record<string, ApplicationJourney[]> = {
  'r-a': [journey('a1', 'r-a', CanonicalStage.SCREEN, 9), journey('a2', 'r-a', CanonicalStage.HM_SCREEN, 9)],
  'r-b': [],
  'r-c': [journey('c1', 'r-c', CanonicalStage.SCREEN, 9), journey('c2', 'r-c', CanonicalStage.SCREEN, 9), journey('c4', 'r-c', CanonicalStage.HM_SCREEN, 9), journey('c3', 'r-c', CanonicalStage.ONSITE, 40)],
  'r-d': [journey('d1', 'r-d', CanonicalStage.SCREEN, 9), journey('d2', 'r-d', CanonicalStage.ONSITE, 9)],
  'r-e': [journey('e1', 'r-e', CanonicalStage.SCREEN, 9)],
  'r-f': [],
};
const rows = [
  row(reqs[0], 'Needs attention', 12), row(reqs[1], 'Needs attention', 15), row(reqs[2], 'Needs attention', 11),
  row(reqs[3], 'Needs attention', 20), row(reqs[4], 'Unable to assess'), row(reqs[5], 'No detected issues'),
];
const brief: PhoneBrief = buildPhoneBrief({ rows, evidenceFor: r => evidence(waits[r.req.req_id]), config: DEFAULT_CONFIG, requisitions: reqs, users, owedScorecards: [] });

const viewTitles = () => screen.getAllByTestId('first-visit-role').map(item => within(item).getAllByRole('button')[0].querySelector('span span')?.textContent);

const noop = { onRole: jest.fn(), onCount: jest.fn(), onRolePage: jest.fn() };

describe('the same list as the phone', () => {
  it('shows the same three roles in the same order as PhoneToday, from one brief', () => {
    const data = { brief, build: null, rows, cutoff: new Date('2026-12-16'), scorecardsReady: true, hiringOutcomes: { total: 0, comparison: null, completeness: { ledger: 'ready' } }, hiresCandidates: [], pendingOffers: [], openings: null } as unknown as PhoneData;
    const open = { candidate: jest.fn(), list: jest.fn(), person: jest.fn(), people: jest.fn(), role: jest.fn(), roles: jest.fn(), hires: jest.fn(), offers: jest.fn(), offer: jest.fn(), openings: jest.fn() };
    const props: PhoneScreenProps = { data, personName: () => 'x', userName: () => null, open, go: jest.fn(), onAsk: jest.fn(), can: { lists: true, pulse: false, ask: false }, list: 'offer', rolesView: 'attention', shown: 25, onShowMore: jest.fn() };
    const phone = render(<DataMaskingProvider><PhoneToday {...props} /></DataMaskingProvider>);
    const phoneTitles = within(screen.getByTestId('today-roles')).getAllByRole('listitem').map(item => item.querySelector('span span')?.textContent);
    phone.unmount();

    render(<FirstVisitRolesView brief={brief} {...noop} />);
    const panelTitles = viewTitles();

    // Four flagged, cut at three: most waiting first, then health, then title.
    expect(panelTitles).toEqual(['Data Analyst', 'Build Engineer', 'Field Technician']);
    expect(panelTitles).toEqual(phoneTitles);
    expect(screen.getByTestId('first-visit-roles-count').textContent).toBe('4 of 6 open roles');
  });

  it('says why each role is listed: its lead finding and the weekdays', () => {
    render(<FirstVisitRolesView brief={brief} {...noop} />);
    const first = screen.getAllByTestId('first-visit-role')[0];
    expect(first.textContent).toContain('No recorded stage movement · 11 weekdays');
    expect(first.textContent).toContain('3 waiting · 1 parked');
    expect(first.textContent).toContain('to fill');
  });
});

describe('states', () => {
  it('shows skeleton rows while the build runs, and no count', () => {
    render(<FirstVisitRolesView brief={null} {...noop} />);
    expect(screen.getByTestId('first-visit-roles-loading').querySelectorAll('li')).toHaveLength(3);
    expect(screen.queryByTestId('first-visit-roles-count')).toBeNull();
  });

  it('shows one line when no role is flagged, never another ranking', () => {
    const quiet = buildPhoneBrief({ rows: [rows[4], rows[5]], evidenceFor: r => evidence(waits[r.req.req_id]), config: DEFAULT_CONFIG, requisitions: reqs, users, owedScorecards: [] });
    render(<FirstVisitRolesView brief={quiet} {...noop} />);
    expect(screen.getByTestId('first-visit-roles-none').textContent).toBe(FIRST_VISIT_NONE);
    expect(screen.queryAllByTestId('first-visit-role')).toHaveLength(0);
    expect(screen.queryByTestId('first-visit-roles-count')).toBeNull();
  });

  it('says Greenhouse is still reading interviews, with the step count, and lists nothing', () => {
    render(<FirstVisitRolesView brief={brief} syncing={{ done: 3, total: 6 }} {...noop} />);
    expect(screen.getByTestId('first-visit-roles-syncing').textContent).toBe(`${FIRST_VISIT_SYNCING} · 3 of 6 steps done`);
    expect(screen.queryAllByTestId('first-visit-role')).toHaveLength(0);
  });
});

// ---- The panel as the shell mounts it ----

jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], users: [], events: [], candidates: [], config: { countScorecardOnlyInterviews: true } } }, storeWithReviewQueues: null, bookedKits: undefined }),
}));
const useEntityBriefMock = useEntityBrief as jest.Mock;
const trackEventMock = trackEvent as jest.Mock;

const resource = (name: AtsSyncResource['resource'], status: string, completedAt: Date | null = null, mode: 'full' | 'delta' = 'full'): AtsSyncResource =>
  ({ resource: name, label: name, status, rowsPersisted: 0, pagesFetched: 0, completedAt, mode });
const sync = (resources: AtsSyncResource[], inProgress = true): AtsSyncStatus =>
  ({ connected: true, inProgress, active: null, lastCompletedAt: null, newDataSince: () => false, resources, lastError: null });

beforeEach(() => {
  localStorage.clear();
  mockOpenEvidence.mockReset();
  trackEventMock.mockReset();
  useEntityBriefMock.mockReset();
  useEntityBriefMock.mockReturnValue({ brief, rows, build: null, cutoff: new Date('2026-12-16'), scorecardsReady: true, scorecardsSettled: true });
});

const mount = (overrides: Partial<React.ComponentProps<typeof FirstVisitRoles>> = {}) => {
  const onRolePage = jest.fn();
  const utils = render(<FirstVisitRoles userId="u-1" orgId="org-1" source="demo" loadedAt={new Date('2026-12-16')} onRolePage={onRolePage} {...overrides} />);
  return { ...utils, onRolePage };
};

describe('clicks', () => {
  it('a line opens every candidate its counts name and the role with its openings, with the role page as its link-out', () => {
    const { onRolePage } = mount();
    fireEvent.click(within(screen.getAllByTestId('first-visit-role')[0]).getAllByRole('button')[0]);
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    const request = mockOpenEvidence.mock.calls[0][0];
    const top = brief.roles.find(role => role.row.req.req_id === 'r-c')!;
    expect(request.title).toBe(`Data Analyst · ${top.waiting.length + top.closeToOffer.length + top.parked.length}`);
    // One section per count on the line ("3 waiting · 1 parked"), then the role ("to fill").
    expect(request.sections.map((section: { key: string; rows: unknown[] }) => [section.key, section.rows.length])).toEqual([['waiting', 3], ['parked', 1], ['roles', 0]]);
    expect(request.sections[2].measureHeader).toBe('To fill');
    request.actions[0].onSelect();
    expect(onRolePage).toHaveBeenCalledWith('r-c');
    expect(trackEventMock).toHaveBeenCalledWith('first_value_opened', { kind: 'role' });
  });

  it('puts the close-to-offer candidates the line counts in the drawer too', () => {
    const top = brief.roles.find(role => role.row.req.req_id === 'r-c')!;
    const closer = { ...top.waiting[0], stage: CanonicalStage.FINAL };
    const withClose = { ...brief, roles: brief.roles.map(role => (role === top ? { ...role, closeToOffer: [closer] } : role)) };
    useEntityBriefMock.mockReturnValue({ brief: withClose, rows, build: null, cutoff: new Date('2026-12-16'), scorecardsReady: true, scorecardsSettled: true });
    mount();
    const line = screen.getAllByTestId('first-visit-role')[0];
    expect(line.textContent).toContain('3 waiting · 1 close to offer · 1 parked');
    fireEvent.click(within(line).getAllByRole('button')[0]);
    const request = mockOpenEvidence.mock.calls[0][0];
    expect(request.title).toBe('Data Analyst · 5');
    expect(request.sections.map((section: { key: string; rows: unknown[] }) => [section.key, section.rows.length])).toEqual([['waiting', 3], ['close', 1], ['parked', 1], ['roles', 0]]);
  });

  it('a flagged role with nobody waiting or parked opens its active applications instead of an empty list', () => {
    const lonely = buildPhoneBrief({ rows: [rows[1]], evidenceFor: r => evidence(waits[r.req.req_id]), config: DEFAULT_CONFIG, requisitions: reqs, users, owedScorecards: [] });
    useEntityBriefMock.mockReturnValue({ brief: lonely, rows: [rows[1]], build: null, cutoff: new Date('2026-12-16'), scorecardsReady: true, scorecardsSettled: true });
    mount();
    fireEvent.click(within(screen.getByTestId('first-visit-role')).getAllByRole('button')[0]);
    const request = mockOpenEvidence.mock.calls[0][0];
    expect(request.title).toBe('Account Executive · 1');
    expect(request.sections[0].countHeader).toBe('Active applications');
    expect(request.actions[0].label).toBe('Open the role');
  });

  it('the count opens every role listed, not only the three shown', () => {
    mount();
    fireEvent.click(screen.getByTestId('first-visit-roles-count'));
    const request = mockOpenEvidence.mock.calls[0][0];
    expect(request.title).toBe('Roles that need you · 4');
    expect(request.sections[0].countHeader).toBe('Active applications');
    expect(trackEventMock).toHaveBeenCalledWith('first_value_opened', { kind: 'count' });
  });

  it('Role page goes to the role', () => {
    const { onRolePage } = mount();
    fireEvent.click(screen.getByRole('button', { name: 'Role page: Data Analyst' }));
    expect(onRolePage).toHaveBeenCalledWith('r-c');
    expect(trackEventMock).toHaveBeenCalledWith('first_value_opened', { kind: 'role_page' });
    expect(mockOpenEvidence).not.toHaveBeenCalled();
  });
});

describe('events', () => {
  it('fires first_value_shown once per person and org, with codes and counts only', () => {
    const first = mount();
    first.unmount();
    mount();
    const shown = trackEventMock.mock.calls.filter(([type]) => type === 'first_value_shown');
    expect(shown).toEqual([['first_value_shown', { source: 'demo', flagged_count: 4 }]]);
  });

  it('does not fire while the build runs', () => {
    useEntityBriefMock.mockReturnValue({ brief: null, rows: null, build: null, cutoff: new Date('2026-12-16'), scorecardsReady: false, scorecardsSettled: false });
    mount();
    expect(trackEventMock).not.toHaveBeenCalled();
  });
});

describe('a Greenhouse org still reading interviews', () => {
  const done = (name: AtsSyncResource['resource']) => resource(name, 'completed', new Date('2026-12-15'));

  it('says so with the waiting screen\'s step count and runs no Open Req build', () => {
    mount({ source: 'gh', sync: sync([done('users'), done('jobs'), done('applications'), resource('scheduled_interviews', 'running')]) });
    expect(screen.getByTestId('first-visit-roles-syncing').textContent).toBe(`${FIRST_VISIT_SYNCING} · 3 of 6 steps done`);
    expect(useEntityBriefMock).not.toHaveBeenCalled();
    expect(trackEventMock).not.toHaveBeenCalled();
  });

  it('shows skeleton rows, runs no build and sends no event until the Greenhouse check answers', () => {
    mount({ checking: true });
    expect(screen.getByTestId('first-visit-roles-loading')).toBeTruthy();
    expect(useEntityBriefMock).not.toHaveBeenCalled();
    expect(trackEventMock).not.toHaveBeenCalled();
  });

  it('shows skeleton rows, runs no build and sends no event until the sync state has been read', () => {
    mount({ source: 'gh', sync: { ...sync([]), connected: false } });
    expect(screen.getByTestId('first-visit-roles-loading')).toBeTruthy();
    expect(useEntityBriefMock).not.toHaveBeenCalled();
    expect(trackEventMock).not.toHaveBeenCalled();
  });

  it('lists the roles once the interviews are in', () => {
    mount({ source: 'gh', sync: sync([done('users'), done('jobs'), done('applications'), done('scheduled_interviews')], false) });
    expect(screen.getAllByTestId('first-visit-role')).toHaveLength(3);
  });

  it('keeps the roles up while the scheduled sync runs its delta pass over interviews', () => {
    mount({ source: 'gh', sync: sync([done('users'), done('jobs'), done('applications'), resource('scheduled_interviews', 'running', null, 'delta')]) });
    expect(screen.queryByTestId('first-visit-roles-syncing')).toBeNull();
    expect(screen.getAllByTestId('first-visit-role')).toHaveLength(3);
  });

  it('reads interviews that landed after these rows were loaded as still coming', () => {
    const loadedAt = new Date('2026-12-16T10:00:00Z');
    const after = resource('scheduled_interviews', 'completed', new Date('2026-12-16T11:00:00Z'));
    expect(interviewsStillSyncing(sync([after], false), loadedAt)).toEqual({ done: 1, total: 6 });
    // A later delta pass is not the first pull: the interviews are in.
    expect(interviewsStillSyncing(sync([{ ...after, mode: 'delta' }], false), loadedAt)).toBeNull();
    expect(interviewsStillSyncing(sync([resource('scheduled_interviews', 'completed', new Date('2026-12-16T09:00:00Z'))], false), loadedAt)).toBeNull();
    // Every scheduled cycle marks a synced step running or paused again, in delta mode: the interviews are still in.
    expect(interviewsStillSyncing(sync([resource('scheduled_interviews', 'running', null, 'delta')]), loadedAt)).toBeNull();
    expect(interviewsStillSyncing(sync([resource('scheduled_interviews', 'paused', null, 'delta')]), loadedAt)).toBeNull();
    expect(interviewsStillSyncing(sync([resource('scheduled_interviews', 'running', null, 'delta')], false), loadedAt)).toBeNull();
    // Mid first pull, an earlier step already on its delta pass counts as done.
    expect(interviewsStillSyncing(sync([resource('users', 'running', null, 'delta'), done('jobs'), resource('applications', 'paused', null, 'delta'), resource('scheduled_interviews', 'running')]), loadedAt)).toEqual({ done: 3, total: 6 });
    // A failed step is the sync's own error, not "still reading".
    expect(interviewsStillSyncing(sync([resource('scheduled_interviews', 'failed')], false), loadedAt)).toBeNull();
    // No Greenhouse sync at all.
    expect(interviewsStillSyncing({ ...sync([]), connected: false }, loadedAt)).toBeNull();
  });
});

it('renders the panel heading with its help', async () => {
  mount();
  expect(screen.getByRole('heading', { name: 'Roles that need you' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'About Roles that need you' })).toBeTruthy();
  await act(async () => {});
});
