/**
 * Hosted sittings (a lunch, a walk-out: the step expects no scorecard) in the
 * role's interviews table: the default sort breaks a tie on the interview
 * count the cell shows, which leaves them out, and a booked lunch a host
 * declined says nothing about it.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { RoleInterviewsByCandidate } from '../RoleInterviewsByCandidate';
import { CandidateNamesScope } from '../../common/CandidateLabel';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { DEFAULT_INTERVIEWER_LOAD_CONFIG } from '../../../../services/interviewerLoadConfig';
import type { CalendarInterview, CalendarInterviewer } from '../../../../services/interviewCalendarService';
import { CandidateDisposition, type Candidate } from '../../../../types/entities';

// A wide screen unless a test says it is a phone.
let mockNarrow = false;
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockNarrow, default: () => mockNarrow }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: null, canViewCandidateNames: true }) }));
const mockNames = new Map<string, string>();
jest.mock('../../../../hooks/useCandidateNames', () => ({ useCandidateNames: () => ({ names: mockNames, status: 'ok', loading: false }) }));
jest.mock('../../../../services/candidateNamesService', () => ({
  prefetchCandidateNames: () => undefined,
  organizationHasCandidateNames: async () => true,
}));

const now = new Date(2026, 9, 5, 12);
const config = { ...DEFAULT_INTERVIEWER_LOAD_CONFIG };
/** `scorecard` false: owed. A string or null: filed, with that overall recommendation (null = filed, none recorded). */
const panelist = (id: string, name: string, scorecard: string | null | false, submittedAt = now): CalendarInterviewer => ({
  id, name, response: 'accepted', kitCount: 4, windowCount: 9, experienced: true, partial: false,
  scorecard: scorecard === false ? null : { submittedAt, recommendation: scorecard },
});
function iv(eventId: string, candidateId: string, start: Date, stage: CalendarInterview['stage'], kit: string, interviewers: CalendarInterviewer[], status: CalendarInterview['status'] = 'completed'): CalendarInterview {
  return {
    eventId, status, datedBy: status === 'recorded' ? 'interview_day' : 'slot', closedBefore: null, candidateClosed: false, stage, kit, startedAt: start, endedAt: status === 'recorded' ? null : new Date(start.getTime() + 45 * 60000),
    durationMin: 45, rescheduleCount: 0, candidateId, atsCandidateId: candidateId.replace('gh-app-', ''), reqId: 'gh-job-100', reqTitle: 'Platform Software Engineer',
    reqNumber: 'JR100', recruiterId: 'gh-recruiter-5', recruiterName: 'Rita Recruiter', hiringManagerId: 'gh-hm-8', hiringManagerName: 'Hank Manager',
    scheduledByName: null, scheduledById: null, interviewers,
  } as CalendarInterview;
}
const ada = (scorecard: string | null | false = 'yes') => panelist('gh-u-1', 'Ada Lovelace', scorecard);
const grace = (scorecard: string | null | false = 'yes') => panelist('gh-u-2', 'Grace Hopper', scorecard);

const interviews = [
  // Filed, but Greenhouse recorded no overall recommendation.
  iv('e1', 'gh-app-1', new Date(2026, 8, 10, 9), 'SCREEN', 'Recruiter Screen', [ada(null)]),
  iv('e2', 'gh-app-1', new Date(2026, 8, 20, 10), 'HM_SCREEN', 'Hiring Manager Interview', [ada('yes'), grace('strong_yes')]),
  iv('e3', 'gh-app-1', new Date(2026, 9, 1, 13), 'ONSITE', 'Technical Interview', [grace(false), ada('definitely_not')]),
  iv('e4', 'gh-app-2', new Date(2026, 8, 25, 11), 'SCREEN', 'Recruiter Screen', [grace('no_decision')]),
];
const candidates = new Map<string, Candidate>([
  ['gh-app-1', { candidate_id: 'gh-app-1', req_id: 'gh-job-100', disposition: CandidateDisposition.Hired, current_stage: 'HIRED', hired_at: new Date(2026, 9, 5), offer_extended_at: new Date(2026, 9, 2), offer_accepted_at: new Date(2026, 9, 5) } as unknown as Candidate],
  ['gh-app-2', { candidate_id: 'gh-app-2', req_id: 'gh-job-100', disposition: CandidateDisposition.Rejected, current_stage: 'REJECTED', hired_at: null, offer_extended_at: null, offer_accepted_at: null } as unknown as Candidate],
]);

function renderTable(onOpen = jest.fn(), rows = interviews) {
  localStorage.setItem('dataMaskingEnabled', 'false');
  render(
    <DataMaskingProvider>
      <CandidateNamesScope candidateIds={['gh-app-1', 'gh-app-2']} notice={false}>
        <RoleInterviewsByCandidate interviews={rows} candidateById={candidates} now={now} config={config} onOpenInterview={onOpen} caption="Interviews for this role" />
      </CandidateNamesScope>
    </DataMaskingProvider>
  );
  return { table: screen.getByRole('table', { name: 'Interviews for this role' }), onOpen };
}
const bodyRows = (table: HTMLElement) => within(table).getAllByRole('row').slice(1);

beforeEach(() => {
  mockNarrow = false;
  mockNames.clear();
  mockNames.set('gh-app-1', 'Arlo Yates');
  mockNames.set('gh-app-2', 'Tamsin Vasquez');
});


const lunch = (eventId: string, candidateId: string, start: Date, status: CalendarInterview['status'] = 'completed', response = 'accepted') => ({
  ...iv(eventId, candidateId, start, 'ONSITE', 'Candidate Lunch', [{ ...panelist('gh-u-9', 'Lou Host', false), response }], status),
  hosted: true as const,
});

it('breaks a tie on latest interview by the interviews the cell counts, not lunches', () => {
  const latest = new Date(2026, 9, 1, 13);
  const rows = [
    // Arlo: one interview and two lunches. Tamsin: two interviews. Same latest slot.
    iv('b1', 'gh-app-1', latest, 'ONSITE', 'Technical Interview', [ada('yes')]),
    lunch('b2', 'gh-app-1', new Date(2026, 8, 29, 12)),
    lunch('b3', 'gh-app-1', new Date(2026, 8, 28, 12)),
    iv('i1', 'gh-app-2', latest, 'ONSITE', 'Technical Interview', [grace('yes')]),
    iv('i2', 'gh-app-2', new Date(2026, 8, 20, 11), 'SCREEN', 'Recruiter Screen', [grace('yes')]),
  ];
  const { table } = renderTable(jest.fn(), rows);
  const [first, second] = bodyRows(table);
  expect(first.textContent).toContain('Tamsin Vasquez');
  expect(first.textContent).toContain('2 interviews');
  expect(second.textContent).toContain('Arlo Yates');
  expect(second.textContent).toContain('1 interview');
});

it('says nothing about a booked lunch its host declined', () => {
  const { table } = renderTable(jest.fn(), [
    iv('b1', 'gh-app-1', new Date(2026, 8, 30, 10), 'ONSITE', 'Technical Interview', [ada('yes')]),
    lunch('b2', 'gh-app-1', new Date(2026, 9, 7, 12), 'booked', 'declined'),
  ]);
  fireEvent.click(screen.getByRole('row', { name: /^Arlo Yates, 1 interview.*Show their interviews$/ }));
  expect(within(table).queryByText(/interviewer declined/)).toBeNull();
});
