/**
 * Names on Interviewers open their pages: an interviewer's name opens their
 * Interviewer view, a role's title its role page, a recruiter's name their
 * recruiter page. The line or row around the name keeps doing what it did
 * (opening the rows behind it), and a name in the drill drawer closes the
 * drawer as it opens the page. Outside a router (or with links off) names
 * stay text.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { OverBudgetSection, FragilitySection } from '../sections';
import { ChaseList } from '../ChaseList';
import { ReschedulesView } from '../ReschedulesView';
import { InterviewerDrillDrawer } from '../InterviewerDrillDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { computeInterviewerLoad, DEFAULT_INTERVIEWER_LOAD_CONFIG, type ChaseItem, type InterviewerLoadReport, type OverBudgetAlert, type PanelFragility } from '../../../../services/interviewerLoadService';
import { interviewerPath, recruiterPath, rolePath } from '../../../../routes/entityPaths';
import { EventType, RequisitionStatus, type Event, type Requisition, type User } from '../../../../types';
import type { EvidenceRequest } from '../../../../types/evidence';

const opened: EvidenceRequest[] = [];
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: (r: EvidenceRequest) => opened.push(r) }) }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, canViewCandidateNames: false }) }));
jest.mock('../../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: () => Promise.resolve({ names: new Map(), status: 'ok' }),
  organizationHasCandidateNames: () => Promise.resolve(false),
}));

const mask = (v: string) => v;

function Where() {
  const location = useLocation();
  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
}
const inRouter = (ui: React.ReactElement) => render(
  <DataMaskingProvider>
    <MemoryRouter initialEntries={['/diagnose/interviewers']}>{ui}<Where /></MemoryRouter>
  </DataMaskingProvider>,
);
const where = () => screen.getByTestId('where').textContent;

// A report built from one req with interviews, for the sections, the drawer and Reschedules.
const NOW = new Date(2026, 9, 7, 12);
const at = (month: number, day: number, hour: number) => new Date(2026, month - 1, day, hour);
const REQS = [{ req_id: 'REQ-1', req_title: 'Platform Engineer', function: 'Engineering', status: RequisitionStatus.Open, hiring_manager_id: 'gh-hm-9', recruiter_id: 'gh-recruiter-7', opened_at: new Date('2026-01-01') } as unknown as Requisition];
const USERS = [
  { user_id: 'gh-recruiter-50', name: 'Sigrid Coordinator' },
  { user_id: 'gh-recruiter-7', name: 'Rita Recruiter' },
  { user_id: 'gh-hm-1', name: 'Ada Lovelace' },
] as unknown as User[];
let n = 0;
const held = (start: Date, moves = 0): Event => {
  n += 1;
  return {
    event_id: `gh-evt-${n}-int-${n}`, candidate_id: `gh-app-${n}`, req_id: 'REQ-1', event_type: EventType.INTERVIEW_COMPLETED,
    from_stage: null, to_stage: 'ONSITE', actor_user_id: 'gh-recruiter-50', event_at: start,
    metadata_json: JSON.stringify({
      interview_name: 'Onsite Panel', gh_interview_id: 602, interviewer_ids: ['gh-hm-1'], started_at: start.toISOString(),
      ended_at: new Date(start.getTime() + 3600000).toISOString(), duration_min: 60, reschedule_count: moves,
    }),
  } as Event;
};
const report = (): InterviewerLoadReport => computeInterviewerLoad({
  requisitions: REQS, candidates: [], events: [held(at(9, 29, 10), 2), held(at(10, 1, 9))], users: USERS, now: NOW,
  filters: { dateRange: { startDate: at(9, 20, 0), endDate: NOW } } as never,
});

beforeEach(() => { opened.length = 0; });

describe('over-budget and fragile panel lines', () => {
  const alert: OverBudgetAlert = {
    interviewerId: 'gh-hm-1', name: 'Ada Lovelace', weekStart: at(10, 5, 0), bookedHours: 9, budgetHours: 6,
    alternates: [{ interviewerId: 'gh-hm-2', name: 'Grace Hopper', bookedHours: 1, sharedKits: ['Onsite Panel'] }],
  };
  const panel: PanelFragility = { reqId: 'REQ-1', reqTitle: 'Platform Engineer', kits: [{ kit: 'Onsite Panel', activeInterviewers: 1, names: ['Ada Lovelace'] }], fragile: true };

  it('a name opens the person, the line still opens their booked week, and a drawer closes first', () => {
    const onPick = jest.fn();
    const onLeave = jest.fn();
    inRouter(<OverBudgetSection report={{ overBudget: [alert] } as unknown as InterviewerLoadReport} mask={mask} onPick={onPick} onLeave={onLeave} />);
    // The line is still one button, under the text.
    fireEvent.click(screen.getByRole('button', { name: 'Ada Lovelace: interviews booked this week' }));
    expect(onPick).toHaveBeenCalledWith(alert);
    // Each name over it is a link: the owner and the person to route to.
    fireEvent.click(screen.getByRole('button', { name: 'Grace Hopper' }));
    expect(where()).toBe(interviewerPath('gh-hm-2'));
    fireEvent.click(screen.getByRole('button', { name: 'Ada Lovelace' }));
    expect(where()).toBe(interviewerPath('gh-hm-1'));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onLeave).toHaveBeenCalledTimes(2);
    // Never a button inside a button.
    expect(document.querySelector('button button')).toBeNull();
  });

  it('a fragile panel\'s title opens the role page; the line still opens its interviews', () => {
    const onPick = jest.fn();
    inRouter(<FragilitySection fragile={[panel]} measured={1} config={DEFAULT_INTERVIEWER_LOAD_CONFIG} mask={mask} onPick={onPick} />);
    fireEvent.click(screen.getByRole('button', { name: 'Platform Engineer: interviews on this req' }));
    expect(onPick).toHaveBeenCalledWith(panel);
    fireEvent.click(screen.getByRole('button', { name: 'Platform Engineer' }));
    expect(where()).toBe(rolePath('REQ-1'));
    expect(onPick).toHaveBeenCalledTimes(1);
  });

  it('outside a router the names are text and the line still opens', () => {
    const onPick = jest.fn();
    render(<OverBudgetSection report={{ overBudget: [alert] } as unknown as InterviewerLoadReport} mask={mask} onPick={onPick} />);
    expect(screen.queryByRole('button', { name: 'Ada Lovelace' })).toBeNull();
    expect(screen.getByText('Ada Lovelace')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Ada Lovelace: interviews booked/ }));
    expect(onPick).toHaveBeenCalledTimes(1);
  });
});

describe('scorecards to chase', () => {
  const item: ChaseItem = {
    interviewerId: 'i1', interviewerName: 'Ian Engineer', candidateId: 'gh-app-1', atsCandidateId: null,
    reqId: 'R1', reqTitle: 'Engineer', recruiterId: 'rec1', recruiterName: 'Rae Recruiter',
    kit: 'Onsite Panel', endedAt: new Date('2026-09-01T10:00:00Z'), hoursOverdue: 30, escalate: false,
  };

  it('the person in the header opens their view; the header still expands; each row links its role and recruiter', () => {
    inRouter(<ChaseList chase={[item]} config={DEFAULT_INTERVIEWER_LOAD_CONFIG} mask={mask} />);
    const toggle = screen.getByRole('button', { name: /^Ian Engineer: 1 scorecard owed/ });
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Engineer' }));
    expect(where()).toBe(rolePath('R1'));
    fireEvent.click(screen.getByRole('button', { name: 'Rae Recruiter' }));
    expect(where()).toBe(recruiterPath('rec1'));
    fireEvent.click(screen.getByRole('button', { name: 'Ian Engineer' }));
    expect(where()).toBe(interviewerPath('i1'));
    // The name's click never toggles the group.
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });
});

describe('Reschedules groups', () => {
  it('a person\'s name opens their page; the rest of the row opens the interviews', () => {
    inRouter(<ReschedulesView report={report()} mask={mask} />);
    fireEvent.click(screen.getByRole('button', { name: 'Interviewer' }));
    const groups = screen.getByText(/by interviewer/, { selector: 'caption' }).closest('table') as HTMLElement;
    const ada = within(groups).getAllByRole('row').find(r => r.textContent?.includes('Ada Lovelace'))!;
    fireEvent.click(within(ada).getAllByRole('cell')[1]);
    expect(opened).toHaveLength(1);
    fireEvent.click(within(ada).getByRole('button', { name: 'Ada Lovelace' }));
    expect(where()).toBe(interviewerPath('gh-hm-1'));
    expect(opened).toHaveLength(1);
  });

  it('a scheduler links only when they have a recruiter page', () => {
    const { unmount } = inRouter(<ReschedulesView report={report()} mask={mask} />);
    const groups = () => screen.getByText(/by scheduled by/, { selector: 'caption' }).closest('table') as HTMLElement;
    expect(within(groups()).queryByRole('button', { name: 'Sigrid Coordinator' })).toBeNull();
    unmount();
    inRouter(<ReschedulesView report={report()} mask={mask} recruiterPageIds={new Set(['gh-recruiter-50'])} />);
    fireEvent.click(within(groups()).getByRole('button', { name: 'Sigrid Coordinator' }));
    expect(where()).toBe(recruiterPath('gh-recruiter-50'));
  });
});

describe('the drill drawer', () => {
  it('a person\'s name closes the drawer and opens their view; the row still opens their interviews', () => {
    const r = report();
    const onClose = jest.fn();
    const onPickPerson = jest.fn();
    inRouter(<InterviewerDrillDrawer drill={{ kind: 'people', title: 'Everyone', rows: r.interviewers }} report={r} mask={mask} onClose={onClose} onPickPerson={onPickPerson} />);
    const table = screen.getByRole('table');
    const row = within(table).getAllByRole('row').find(x => x.textContent?.includes('Ada Lovelace'))!;
    fireEvent.click(within(row).getAllByRole('cell')[1]);
    expect(onPickPerson).toHaveBeenCalledTimes(1);
    fireEvent.click(within(row).getByRole('button', { name: 'Ada Lovelace' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(where()).toBe(interviewerPath('gh-hm-1'));
    expect(onPickPerson).toHaveBeenCalledTimes(1);
  });

  it('a ledger row links its role, its recruiter and each panelist', () => {
    const r = report();
    const onClose = jest.fn();
    inRouter(<InterviewerDrillDrawer drill={{ kind: 'ledger', title: 'All', rows: r.ledger }} report={r} mask={mask} onClose={onClose} onPickPerson={jest.fn()} />);
    const table = screen.getByRole('table');
    fireEvent.click(within(table).getAllByRole('button', { name: 'Rita Recruiter' })[0]);
    expect(where()).toBe(recruiterPath('gh-recruiter-7'));
    fireEvent.click(within(table).getAllByRole('button', { name: 'Platform Engineer' })[0]);
    expect(where()).toBe(rolePath('REQ-1'));
    fireEvent.click(within(table).getAllByRole('button', { name: 'Ada Lovelace' })[0]);
    expect(where()).toBe(interviewerPath('gh-hm-1'));
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
