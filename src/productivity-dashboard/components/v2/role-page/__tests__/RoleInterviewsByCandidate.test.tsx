/**
 * The role's interviews, one row per candidate: a candidate with three
 * interviews reads as one person with three interviews, the panel is listed
 * once each, scorecards and outcome are counted per candidate, and the row
 * opens to the individual interviews, each of which opens the visit. Each
 * interviewer's result sits beside their name: the filed scorecard's
 * recommendation, or owed / overdue / not filed, or when they are booked.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { RoleInterviewsByCandidate, outcomeText } from '../RoleInterviewsByCandidate';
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

it('shows each candidate once, however many interviews they had', () => {
  const { table } = renderTable();
  const rows = bodyRows(table);
  expect(rows).toHaveLength(2);
  expect(within(table).getAllByText('Arlo Yates')).toHaveLength(1);
  // Latest interview first: Arlo's onsite on Oct 1 is after Tamsin's screen on Sep 25.
  expect(rows[0].textContent).toContain('Arlo Yates');
  expect(rows[0].textContent).toContain('3 interviews');
  expect(rows[0].textContent).toContain('Last Oct 1');
  expect(rows[0].textContent).not.toContain('2026');
  // The scorecards lead with a tally: votes, then what is overdue.
  expect(rows[0].textContent).toContain('2 yes · 1 no · 1 overdue');
  // The panel once each, in the order they first interviewed.
  expect(within(rows[0]).getAllByText('Ada Lovelace')).toHaveLength(1);
  expect(within(rows[0]).getAllByText('Grace Hopper')).toHaveLength(1);
  expect(rows[0].textContent).toContain('Hired');
  expect(rows[1].textContent).toContain('1 interview');
  expect(rows[1].textContent).toContain('Rejected');
});

it('puts what each interviewer gave beside their name, interview by interview, earliest first', () => {
  const { table } = renderTable();
  const rows = bodyRows(table);
  // Ada: the screen filed with no recommendation (a dash), yes at the HM interview, definitely not at the onsite.
  const ada = within(rows[0]).getByText('Ada Lovelace').closest('li')!;
  expect(ada.textContent).toBe('Ada Lovelace · — no recommendation recorded, Yes, Definitely not');
  expect(within(ada).getByText('Definitely not').className).toContain('text-destructive');
  // Grace: strong yes at the HM interview; her onsite card is past the chase line.
  const grace = within(rows[0]).getByText('Grace Hopper').closest('li')!;
  expect(grace.textContent).toBe('Grace Hopper · Strong yes, overdue scorecard');
  expect(within(grace).getByText('Strong yes').className).toContain('text-success');
  expect(within(grace).getByText('overdue').className).toContain('text-warning');
  // Tamsin: one card, no decision.
  expect(within(rows[1]).getByText('Grace Hopper').closest('li')!.textContent).toBe('Grace Hopper · No decision');
  // No drawer to open: the results are on the row.
  expect(within(rows[0]).queryByRole('button', { name: /scorecards? in for/ })).toBeNull();
});

it('reads a run of the same result once, with its count, keeping the order', () => {
  const sat = (id: string, day: number, card: string | null | false) => iv(id, 'gh-app-2', new Date(2026, 8, day, 11), 'ONSITE', 'Technical Interview', [panelist('gh-u-1', 'Ada Lovelace', card)]);
  const { table } = renderTable(jest.fn(), [sat('r4', 25, false), sat('r3', 24, false), sat('r2', 23, 'yes'), sat('r1', 22, 'yes')]);
  expect(within(bodyRows(table)[0]).getByText('Ada Lovelace').closest('li')!.textContent).toBe('Ada Lovelace · Yes ×2, overdue scorecard ×2');
});

it('says booked for someone who has not sat with the candidate yet, and not filed once the candidate is closed', () => {
  const later = new Date(2026, 9, 9, 10);
  const closed = { ...iv('e7', 'gh-app-2', new Date(2026, 8, 25, 11), 'SCREEN', 'Recruiter Screen', [grace(false)]), candidateClosed: true };
  const { table } = renderTable(jest.fn(), [closed, iv('e6', 'gh-app-2', later, 'ONSITE', 'Technical Interview', [ada(false)], 'booked')]);
  const row = bodyRows(table)[0];
  expect(within(row).getByText('Ada Lovelace').closest('li')!.textContent).toBe('Ada Lovelace · booked Oct 9');
  expect(within(row).getByText('Grace Hopper').closest('li')!.textContent).toBe('Grace Hopper · not filed');
});

it('opens a candidate to their interviews, each person\'s result for that interview beside them, and an interview to its visit', () => {
  const { table, onOpen } = renderTable();
  fireEvent.click(screen.getByRole('row', { name: /^Arlo Yates, 3 interviews.*Show their interviews$/ }));
  const rows = bodyRows(table);
  expect(rows).toHaveLength(5);
  // Latest first under the candidate, before the next candidate.
  expect(rows[1].textContent).toContain('Technical Interview');
  expect(rows[2].textContent).toContain('Hiring Manager Interview');
  expect(rows[3].textContent).toContain('Recruiter Screen');
  // The onsite: Grace's card still owed (overdue), Ada's definitely not; each after how often they ran the kit.
  expect(rows[1].textContent).toContain('Grace Hopper · 4× · overdue');
  expect(rows[1].textContent).toContain('Ada Lovelace · 4× · Definitely not');
  expect(within(rows[1]).getByText('Definitely not').className).toContain('text-destructive');
  // The HM interview: both in.
  expect(rows[2].textContent).toContain('Ada Lovelace · 4× · Yes');
  expect(rows[2].textContent).toContain('Grace Hopper · 4× · Strong yes');
  expect(within(rows[2]).getByText('Strong yes').className).toContain('text-success');
  // The screen: filed with no recommendation recorded shows a dash, never a vote.
  expect(rows[3].textContent).toContain('Ada Lovelace · 4× · —');
  expect(rows[3].textContent).toContain('no recommendation recorded');
  fireEvent.click(rows[1]);
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ eventId: 'e3' }));
  fireEvent.click(screen.getByRole('row', { name: /^Arlo Yates, 3 interviews.*Hide their interviews$/ }));
  expect(bodyRows(table)).toHaveLength(2);
});

it('unfolds an opened candidate\'s interviews out of their row, one after another', () => {
  const { table } = renderTable();
  fireEvent.click(screen.getByRole('row', { name: /^Arlo Yates, 3 interviews.*Show their interviews$/ }));
  const rows = bodyRows(table);
  expect(rows[0].className).not.toContain('row-unfold');
  expect(rows.slice(1, 4).map(r => r.className.includes('row-unfold'))).toEqual([true, true, true]);
  expect(rows.slice(1, 4).map(r => r.style.getPropertyValue('--unfold-delay'))).toEqual(['0ms', '35ms', '70ms']);
  expect(rows[1].querySelector('td > .row-unfold-inner')).not.toBeNull();
  expect(rows[4].className).not.toContain('row-unfold');
});

it('sorts by candidate', () => {
  const { table } = renderTable();
  fireEvent.click(within(table).getByRole('columnheader', { name: /Candidate/ }));
  const first = bodyRows(table).map(row => row.textContent ?? '');
  fireEvent.click(within(table).getByRole('columnheader', { name: /Candidate/ }));
  const second = bodyRows(table).map(row => row.textContent ?? '');
  expect(first[0]).not.toEqual(second[0]);
  expect([first[0], second[0]].some(text => text.includes('Tamsin Vasquez'))).toBe(true);
});

it('counts a sitting recorded only by its scorecard as held, with its day, no clock, and the words', () => {
  // Grace filed a card for an onsite never booked in Greenhouse; the card names Sep 29 (kept at a placeholder noon).
  const { table } = renderTable(jest.fn(), [iv('e8', 'gh-app-2', new Date(2026, 8, 29, 12), 'ONSITE', 'Technical Interview', [grace('yes')], 'recorded')]);
  expect(within(bodyRows(table)[0]).getByText('Grace Hopper').closest('li')!.textContent).toBe('Grace Hopper · Yes');
  fireEvent.click(screen.getByRole('row', { name: /^Tamsin Vasquez, 1 interview.*Show their interviews$/ }));
  const row = bodyRows(table)[1];
  expect(row.textContent).toContain('Tue Sep 29, 2026');
  expect(row.textContent).toContain('time not recorded');
  expect(row.textContent).not.toMatch(/12:00 PM/);
  expect(row.textContent).toContain('Grace Hopper · 4× · Yes');
  expect(row.textContent).toContain('Recorded by scorecard, not scheduled in Greenhouse');
  expect(row.textContent).not.toMatch(/owed|Scheduled by/);
  expect(row.getAttribute('aria-label')).toMatch(/^Tue Sep 29 time not recorded, Technical Interview with Tamsin Vasquez/);
});

it('names an active application\'s stage as the Stages column does', () => {
  expect(outcomeText({ kind: 'active', stage: 'SCREEN' }).text).toBe('Active · Recruiter screen');
  expect(outcomeText({ kind: 'active', stage: 'HM_SCREEN' }).text).toBe('Active · HM screen');
  expect(outcomeText({ kind: 'active', stage: 'ONSITE' }).text).toBe('Active · Onsite');
  // A stage name from the ATS passes through as written.
  expect(outcomeText({ kind: 'active', stage: 'Take-home' }).text).toBe('Active · Take-home');
  expect(outcomeText({ kind: 'active', stage: null }).text).toBe('Active');
});

it('keeps the in-cell chevron on a wide screen, where a row unfolds in place', () => {
  const { table } = renderTable();
  expect(bodyRows(table)[0].querySelector('svg.lucide-chevron-right')).not.toBeNull();
});

it('draws one chevron per card on a phone, the card\'s own, with the outcome a full line under the name', () => {
  mockNarrow = true;
  localStorage.setItem('dataMaskingEnabled', 'false');
  render(
    <DataMaskingProvider>
      <CandidateNamesScope candidateIds={['gh-app-1', 'gh-app-2']} notice={false}>
        <RoleInterviewsByCandidate interviews={interviews} candidateById={candidates} now={now} config={config} onOpenInterview={jest.fn()} caption="Interviews for this role" />
      </CandidateNamesScope>
    </DataMaskingProvider>
  );
  const card = screen.getByRole('button', { name: /^Arlo Yates, 3 interviews/ }).closest('li') as HTMLElement;
  // The card's button is the only arrow: the name has none of its own.
  expect(card.querySelectorAll('svg.lucide-chevron-right')).toHaveLength(1);
  expect(within(card).getByRole('button', { name: /^Arlo Yates, 3 interviews/ }).querySelector('svg.lucide-chevron-right')).not.toBeNull();
  // The outcome is the line under the name, not a half-width labeled cell.
  expect(within(card).getByText('Hired')).toBeTruthy();
  expect(within(card).queryByText('Outcome')).toBeNull();
  expect(within(card).getByText('Interviews')).toBeTruthy();
  expect(within(card).getByText('Stages')).toBeTruthy();
});

it('colours the tally\'s totals and keeps a name\'s overdue word quiet', () => {
  const { table } = renderTable();
  const row = bodyRows(table)[0];
  expect(within(row).getByText('2 yes').className).toContain('text-success');
  expect(within(row).getByText('1 no').className).toContain('text-destructive');
  expect(within(row).getByText('1 overdue').className).toContain('text-warning');
  // Beside the name, "overdue" is one word among many: muted.
  const word = within(within(row).getByText('Grace Hopper').closest('li')!).getByText('overdue');
  expect(word.closest('[class*="text-muted-foreground"]')).not.toBeNull();
  // Nothing filed or owed reads as such.
  const booked = iv('e9', 'gh-app-2', new Date(2026, 9, 9, 10), 'ONSITE', 'Technical Interview', [ada(false)], 'booked');
  document.body.innerHTML = '';
  const second = renderTable(jest.fn(), [booked]);
  expect(bodyRows(second.table)[0].textContent).toContain('No scorecards due');
});

it('shows the three people most behind, and "+n more" opens the row once', () => {
  const person = (n: number, card: string | null | false) => panelist(`gh-u-${n}`, `Person ${n}`, card);
  const big = iv('b1', 'gh-app-1', new Date(2026, 9, 1, 13), 'ONSITE', 'Technical Interview', [person(1, 'yes'), person(2, false), person(3, 'no'), person(4, false), person(5, 'yes')]);
  const { table } = renderTable(jest.fn(), [big]);
  const row = bodyRows(table)[0];
  expect(row.textContent).toContain('2 yes · 1 no · 2 overdue');
  // Overdue first, then the order they interviewed.
  expect(within(row).getAllByText(/^Person \d/).map(name => name.closest('li')!.textContent)).toEqual(['Person 2 · overdue scorecard', 'Person 4 · overdue scorecard', 'Person 1 · Yes']);
  fireEvent.click(within(row).getByRole('button', { name: '2 more interviewers. Show every interview' }));
  expect(bodyRows(table)).toHaveLength(2);
  expect(within(bodyRows(table)[0]).getByRole('button', { name: '2 more interviewers. Hide every interview' })).toBeTruthy();
});

it('says Next for an interview booked ahead, and names an active candidate\'s stage under Status', () => {
  const active = new Map<string, Candidate>([['gh-app-2', { candidate_id: 'gh-app-2', req_id: 'gh-job-100', disposition: CandidateDisposition.Active, current_stage: 'ONSITE', hired_at: null, offer_extended_at: null, offer_accepted_at: null } as unknown as Candidate]]);
  localStorage.setItem('dataMaskingEnabled', 'false');
  render(
    <DataMaskingProvider>
      <CandidateNamesScope candidateIds={['gh-app-2']} notice={false}>
        <RoleInterviewsByCandidate interviews={[interviews[3], iv('e10', 'gh-app-2', new Date(2026, 9, 9, 10), 'ONSITE', 'Technical Interview', [ada(false)], 'booked')]} candidateById={active} now={now} config={config} onOpenInterview={jest.fn()} caption="Interviews for this role" />
      </CandidateNamesScope>
    </DataMaskingProvider>
  );
  const table = screen.getByRole('table', { name: 'Interviews for this role' });
  expect(within(table).getByRole('columnheader', { name: /^Status/ })).toBeTruthy();
  const row = bodyRows(table)[0];
  expect(row.textContent).toContain('Next Oct 9');
  expect(row.textContent).not.toContain('booked ahead');
  expect(row.textContent).toContain('Onsite');
  expect(row.textContent).not.toContain('Active ·');
});

it('puts the candidates still in play first on a phone, with the tally on the card', () => {
  mockNarrow = true;
  const mixed = new Map<string, Candidate>([...candidates, ['gh-app-2', { ...candidates.get('gh-app-2')!, disposition: CandidateDisposition.Active, current_stage: 'SCREEN' } as unknown as Candidate]]);
  localStorage.setItem('dataMaskingEnabled', 'false');
  render(
    <DataMaskingProvider>
      <CandidateNamesScope candidateIds={['gh-app-1', 'gh-app-2']} notice={false}>
        <RoleInterviewsByCandidate interviews={interviews} candidateById={mixed} now={now} config={config} onOpenInterview={jest.fn()} caption="Interviews for this role" />
      </CandidateNamesScope>
    </DataMaskingProvider>
  );
  // Tamsin (active) before Arlo (hired), though Arlo's interview is later.
  const cards = screen.getAllByRole('button', { name: /, \d+ interviews?, last / });
  expect(cards.map(card => card.getAttribute('aria-label')?.split(',')[0])).toEqual(['Tamsin Vasquez', 'Arlo Yates']);
  const card = cards[1].closest('li') as HTMLElement;
  expect(within(card).getByText('Scorecards')).toBeTruthy();
  expect(card.textContent).toContain('2 yes · 1 no · 1 overdue');
});

it('says Last for the latest interview held, never a cancelled slot still ahead', () => {
  const cancelled = iv('e11', 'gh-app-2', new Date(2026, 9, 20, 10), 'ONSITE', 'Technical Interview', [ada(false)], 'cancelled');
  const { table } = renderTable(jest.fn(), [interviews[3], cancelled]);
  const row = bodyRows(table)[0];
  expect(row.textContent).toContain('Last Sep 25');
  expect(row.textContent).not.toMatch(/Next|Oct 20/);
});

it('counts a card filed with no recommendation as "no vote", never "No scorecards due"', () => {
  const blank = iv('e12', 'gh-app-2', new Date(2026, 8, 10, 9), 'SCREEN', 'Recruiter Screen', [ada(null)]);
  const { table } = renderTable(jest.fn(), [blank]);
  const row = bodyRows(table)[0];
  expect(row.textContent).toContain('1 no vote');
  expect(row.textContent).not.toContain('No scorecards due');
});

it('says "not filed" for a closed candidate\'s cards that never came in', () => {
  const closed = { ...iv('e13', 'gh-app-2', new Date(2026, 8, 10, 9), 'SCREEN', 'Recruiter Screen', [ada(false), grace('yes')]), candidateClosed: true };
  const { table } = renderTable(jest.fn(), [closed]);
  const row = bodyRows(table)[0];
  expect(row.textContent).toContain('1 yes · 1 not filed');
  expect(row.textContent).not.toContain('No scorecards due');
});

it('says Last for the latest held interview, never a cancelled slot already past', () => {
  const held = iv('e14', 'gh-app-2', new Date(2026, 8, 10, 9), 'SCREEN', 'Recruiter Screen', [ada('yes')]);
  const cancelled = iv('e15', 'gh-app-2', new Date(2026, 8, 30, 10), 'HM_SCREEN', 'Hiring Manager Interview', [grace(false)], 'cancelled');
  const { table } = renderTable(jest.fn(), [held, cancelled]);
  const row = bodyRows(table)[0];
  expect(row.textContent).toContain('Last Sep 10');
  expect(row.textContent).not.toContain('Sep 30');
});
