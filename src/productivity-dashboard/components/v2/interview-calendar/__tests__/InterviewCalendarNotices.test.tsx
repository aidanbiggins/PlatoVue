/**
 * What the calendar's toolbar says about the data behind it: a source with no
 * interviewer names turns the panel checks off (and says so once), interviews
 * the step mapping cannot place are counted with the way to fix it, and
 * reschedules get a neutral chip that opens their rows.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { addDays, startOfWeek } from 'date-fns';
import { InterviewCalendarV2 } from '../InterviewCalendarV2';
import { WeekLegend, legendMarks } from '../WeekBoard';
import { EvidenceProvider } from '../../evidence/EvidenceProvider';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useDashboard } from '../../../../hooks/useDashboardContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import { useInterviewCalendar } from '../../../../hooks/useInterviewCalendar';
import { EventType, type Event } from '../../../../types';
import { buildInterviewCalendar, groupVisits, organizerOf, visitFlags } from '../../../../services/interviewCalendarService';
import { visitDetailLines } from '../calendarFormat';

const mockAuth = { canManageMembers: false };
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));
jest.mock('../../../../hooks/useInterviewCalendar', () => ({ useInterviewCalendar: jest.fn() }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org' }, canViewCandidateNames: false, canManageMembers: mockAuth.canManageMembers }) }));
jest.mock('../../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: async () => ({ names: new Map(), status: 'denied' }),
  organizationHasCandidateNames: async () => false,
}));

const tuesday = addDays(startOfWeek(new Date()), 1);
const slot = (hour: number) => { const d = new Date(tuesday); d.setHours(hour, 0, 0, 0); return d; };
let seq = 0;
function iv(candidate: string, kit: string, start: Date, interviewers: string[], extra: { reschedules?: number; stage?: string | null; actor?: string } = {}): Event {
  const end = new Date(start.getTime() + 45 * 60000);
  return {
    event_id: `evt-${++seq}`, candidate_id: candidate, req_id: 'req-1', event_type: EventType.INTERVIEW_COMPLETED, from_stage: null,
    to_stage: extra.stage === undefined ? 'ONSITE' : extra.stage,
    actor_user_id: extra.actor ?? 'gh-recruiter-9', event_at: end,
    metadata_json: JSON.stringify({ interview_name: kit, gh_interview_id: 7, interviewer_ids: interviewers, responses: {}, reschedule_count: extra.reschedules ?? 0, started_at: start.toISOString(), ended_at: end.toISOString(), duration_min: 45 }),
  } as Event;
}
const base = {
  requisitions: [{ req_id: 'req-1', req_title: 'Platform Software Engineer', req_number: 'JR100', recruiter_id: 'gh-recruiter-5', hiring_manager_id: 'gh-hm-8' }],
  candidates: ['gh-app-1', 'gh-app-2', 'gh-app-3'].map((id, i) => ({ candidate_id: id, req_id: 'req-1', ats_candidate_id: `10${i}`, disposition: 'Active' })),
  users: [
    { user_id: 'gh-hm-1', name: 'Ada Lovelace' }, { user_id: 'gh-recruiter-5', name: 'Rita Recruiter' },
    { user_id: 'gh-hm-8', name: 'Hank Manager' }, { user_id: 'gh-recruiter-9', name: 'Cody Coordinator' },
  ],
  config: {},
};

const originalResizeObserver = global.ResizeObserver;
beforeAll(() => { global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver; });
afterAll(() => { global.ResizeObserver = originalResizeObserver; });

function renderWith(events: Event[]) {
  const dataStore = { ...base, events };
  (useIsMobile as jest.Mock).mockReturnValue(false);
  (useInterviewCalendar as jest.Mock).mockImplementation(jest.requireActual('../../../../hooks/useInterviewCalendar').useInterviewCalendar);
  (useDashboard as jest.Mock).mockReturnValue({ state: { dataStore, filters: { dateRange: { startDate: new Date(0), endDate: new Date() } } }, rawDataStore: dataStore });
  localStorage.setItem('dataMaskingEnabled', 'false');
  return render(
    <MemoryRouter initialEntries={['/diagnose/interview-calendar']}>
      <DataMaskingProvider><EvidenceProvider><InterviewCalendarV2 /></EvidenceProvider></DataMaskingProvider>
    </MemoryRouter>
  );
}

describe('panel checks when the source records no interviewer names', () => {
  it('turns the per-interview flag off and says so once', async () => {
    renderWith([iv('gh-app-1', 'Technical Interview', slot(9), []), iv('gh-app-2', 'Culture Chat', slot(11), [])]);
    await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
    expect(screen.getByText(/Your ATS data has no interviewer names, so panel checks are off\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^No interviewer recorded/ })).toBeNull();
    expect(screen.queryByText('No interviewer')).toBeNull();
  });

  it('keeps the flag, and no notice, when some interviews do record interviewers', async () => {
    renderWith([iv('gh-app-1', 'Technical Interview', slot(9), ['gh-hm-1']), iv('gh-app-2', 'Culture Chat', slot(11), [])]);
    await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
    expect(screen.queryByText(/has no interviewer names/)).toBeNull();
    expect(screen.getByRole('button', { name: /^No interviewer recorded/ })).toBeTruthy();
  });

  it('is a flag the service switches by whether any interview carries an interviewer', () => {
    const none = buildInterviewCalendar({ ...base, events: [iv('gh-app-1', 'Technical Interview', slot(9), [])] } as never);
    expect(none.config.interviewersRecorded).toBe(false);
    const visit = groupVisits(none.interviews)[0];
    expect(visitFlags(visit, new Date(), none.config).noInterviewers).toBe(0);
    // The hover does not print the line either.
    expect(visitDetailLines(visit, visitFlags(visit, new Date(), none.config), n => n, 'Greenhouse', false)).not.toContain('No interviewer recorded');
    const some = buildInterviewCalendar({ ...base, events: [iv('gh-app-1', 'Technical Interview', slot(9), ['gh-hm-1']), iv('gh-app-2', 'Culture Chat', slot(11), [])] } as never);
    expect(some.config.interviewersRecorded).toBeUndefined();
    const flagged = groupVisits(some.interviews).filter(v => visitFlags(v, new Date(), some.config).noInterviewers > 0);
    expect(flagged).toHaveLength(1);
  });
});

describe('scheduled by', () => {
  it('names an organizer only where the sync recorded one', () => {
    expect(organizerOf({ actor_user_id: 'gh-recruiter-9' })).toBe('gh-recruiter-9');
    expect(organizerOf({ actor_user_id: 'gh-recruiter-unknown' })).toBeNull();
    expect(organizerOf({ actor_user_id: 'importer@example.com' })).toBeNull();
    expect(organizerOf({ actor_user_id: '' })).toBeNull();
  });

  it('leaves Scheduled by empty for an interview whose actor is not an organizer', () => {
    const data = buildInterviewCalendar({ ...base, events: [iv('gh-app-1', 'Technical Interview', slot(9), ['gh-hm-1'], { actor: 'importer@example.com' }), iv('gh-app-2', 'Culture Chat', slot(11), ['gh-hm-1'])] } as never);
    const byCandidate = new Map(data.interviews.map(i => [i.candidateId, i]));
    expect(byCandidate.get('gh-app-1')?.scheduledById).toBeNull();
    expect(byCandidate.get('gh-app-1')?.scheduledByName).toBeNull();
    expect(byCandidate.get('gh-app-2')?.scheduledByName).toBe('Cody Coordinator');
  });

  it('says Not recorded in the drawer when a booked interview has no organizer', async () => {
    renderWith([iv('gh-app-1', 'Technical Interview', slot(9), ['gh-hm-1'], { actor: 'importer@example.com' })]);
    const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
    fireEvent.click(within(board).getAllByRole('button', { name: /Onsite with/ })[0]);
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByText('Scheduled by').nextElementSibling?.textContent).toBe('Not recorded');
  });
});

describe('interviews the page cannot place', () => {
  it('counts them and tells a member who fixes it', async () => {
    mockAuth.canManageMembers = false;
    renderWith([iv('gh-app-1', 'Technical Interview', slot(9), ['gh-hm-1']), iv('gh-app-2', 'Mystery Step', slot(11), ['gh-hm-1'], { stage: null })]);
    await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
    expect(screen.getByText(/1 interview is not shown: its step isn't mapped to a stage\./)).toBeTruthy();
    expect(screen.getByText(/Ask an admin to map them\./)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Map steps' })).toBeNull();
  });

  it('links an admin to the step mapping', async () => {
    mockAuth.canManageMembers = true;
    renderWith([iv('gh-app-1', 'Technical Interview', slot(9), ['gh-hm-1']), iv('gh-app-2', 'Mystery Step', slot(11), ['gh-hm-1'], { stage: null })]);
    await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
    expect(screen.getByRole('button', { name: 'Map steps' })).toBeTruthy();
    expect(screen.queryByText(/Ask an admin/)).toBeNull();
    mockAuth.canManageMembers = false;
  });
});

describe('reschedules', () => {
  it('shows a neutral chip with the count and opens those rows with a way to every reschedule', async () => {
    renderWith([iv('gh-app-1', 'Technical Interview', slot(9), ['gh-hm-1'], { reschedules: 2 }), iv('gh-app-2', 'Culture Chat', slot(11), ['gh-hm-1'])]);
    await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
    const chip = screen.getByRole('button', { name: /^Rescheduled 1$/ });
    fireEvent.click(chip);
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByRole('button', { name: 'See every reschedule' })).toBeTruthy();
    expect(within(within(drawer).getByRole('table')).getAllByRole('row').slice(1)).toHaveLength(1);
  });

  it('has no chip when nothing moved', async () => {
    renderWith([iv('gh-app-1', 'Technical Interview', slot(9), ['gh-hm-1'])]);
    await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
    expect(screen.queryByRole('button', { name: /^Rescheduled/ })).toBeNull();
  });
});

describe('the key to the marks', () => {
  it('names only the marks the visits on screen carry', () => {
    const data = buildInterviewCalendar({ ...base, events: [iv('gh-app-1', 'Technical Interview', slot(9), ['gh-hm-1'])] } as never);
    const visits = groupVisits(data.interviews);
    const marks = legendMarks(visits, new Date(), data.config);
    expect(marks.votes).toBe(false);
    expect(marks.recorded).toBe(false);
    render(<WeekLegend current={false} mode="week" marks={marks} />);
    expect(screen.queryByText(/scorecard votes/)).toBeNull();
    expect(screen.queryByText(/Dashed/)).toBeNull();
    expect(screen.queryByText(/Struck through/)).toBeNull();
  });

  it('names the org\'s own ATS on the dashed edge when a recorded sitting is on screen', () => {
    render(<WeekLegend current mode="week" atsName="your ATS" />);
    expect(screen.getByText(/not scheduled in your ATS/)).toBeTruthy();
    expect(screen.getByText(/Now, on today/)).toBeTruthy();
  });

  it('draws nothing when no mark applies', () => {
    const { container } = render(<WeekLegend current={false} mode="list" marks={{ attention: false, live: false, struck: false, recorded: false, noEnd: false, votes: false, initials: false }} />);
    expect(container.textContent).toBe('');
  });
});

describe('the page header', () => {
  it('puts only the time zone on the notice line: no question and no description of the calendar', async () => {
    renderWith([iv('gh-app-1', 'Technical Interview', slot(9), ['gh-hm-1'])]);
    await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
    expect(screen.queryByText('What interviews are happening this week?')).toBeNull();
    expect(screen.getByText(/^Times in /)).toBeTruthy();
    expect(screen.queryByText(/Every interview on .*, a week at a time/)).toBeNull();
  });

  it('on a phone, shows the clock in the state line', async () => {
    const dataStore = { ...base, events: [iv('gh-app-1', 'Technical Interview', slot(9), ['gh-hm-1'])] };
    (useInterviewCalendar as jest.Mock).mockImplementation(jest.requireActual('../../../../hooks/useInterviewCalendar').useInterviewCalendar);
    (useDashboard as jest.Mock).mockReturnValue({ state: { dataStore, filters: { dateRange: { startDate: new Date(0), endDate: new Date() } } }, rawDataStore: dataStore });
    (useIsMobile as jest.Mock).mockReturnValue(true);
    render(
      <MemoryRouter initialEntries={['/diagnose/interview-calendar']}>
        <DataMaskingProvider><EvidenceProvider><InterviewCalendarV2 /></EvidenceProvider></DataMaskingProvider>
      </MemoryRouter>
    );
    // The line under the week row names the view and the clock every time reads in.
    expect((await screen.findAllByText(/^Day · times in /)).length).toBeGreaterThan(0);
  });
});
