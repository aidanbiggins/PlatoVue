/**
 * The interview calendar on screen: the week board draws one block per
 * candidate, a block opens its panel with each interviewer's experience,
 * the stage chips and search narrow it, the list view is a table, and a
 * "Needs a look" count opens its rows in the shared drawer. A busy day folds
 * past six blocks per stage, and the arrow keys move a week.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { addDays, format, isSameDay, startOfWeek } from 'date-fns';
import { InterviewCalendarV2 } from '../InterviewCalendarV2';
import { EvidenceProvider } from '../../evidence/EvidenceProvider';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useDashboard } from '../../../../hooks/useDashboardContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import { useInterviewCalendar } from '../../../../hooks/useInterviewCalendar';
import { EventType, type Event } from '../../../../types';

jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));
jest.mock('../../../../hooks/useInterviewCalendar', () => ({ useInterviewCalendar: jest.fn() }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org' }, canViewCandidateNames: false }) }));
jest.mock('../../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: async () => ({ names: new Map(), status: 'denied' }),
  organizationHasCandidateNames: async () => false,
}));

// Tuesday of this week, so the board has the day whatever day the test runs.
const tuesday = addDays(startOfWeek(new Date()), 1);
const slot = (hour: number, minute = 0) => { const d = new Date(tuesday); d.setHours(hour, minute, 0, 0); return d; };
let seq = 0;
function iv(type: EventType, candidate: string, stage: string, kit: string, start: Date, interviewers: string[]): Event {
  const end = new Date(start.getTime() + 45 * 60000);
  return {
    event_id: `evt-${++seq}`, candidate_id: candidate, req_id: 'req-1', event_type: type, from_stage: null, to_stage: stage,
    actor_user_id: 'gh-recruiter-9', event_at: end,
    metadata_json: JSON.stringify({ interview_name: kit, gh_interview_id: 7, interviewer_ids: interviewers, responses: {}, reschedule_count: 0, started_at: start.toISOString(), ended_at: end.toISOString(), duration_min: 45 }),
  } as Event;
}
// Ada has sat the Technical Interview three times this year; Grace never has.
// The loaded history reaches back more than a year, so the counts are whole.
const history = [
  ...[60, 90, 120].map((days, i) => iv(EventType.INTERVIEW_COMPLETED, `old-${i}`, 'ONSITE', 'Technical Interview', addDays(slot(10), -days), ['gh-hm-1'])),
  iv(EventType.INTERVIEW_COMPLETED, 'old-3', 'ONSITE', 'Site Walk', addDays(slot(10), -500), ['gh-hm-9']),
];
const events = [
  ...history,
  iv(EventType.INTERVIEW_COMPLETED, 'gh-app-1', 'ONSITE', 'Technical Interview', slot(9), ['gh-hm-1']),
  iv(EventType.INTERVIEW_COMPLETED, 'gh-app-1', 'ONSITE', 'Culture Chat', slot(10), ['gh-hm-2']),
  iv(EventType.SCREEN_COMPLETED, 'gh-app-2', 'SCREEN', 'Recruiter Screen', slot(11), ['gh-hm-3']),
  // Booked for next week: it counts beside this week, not in it.
  iv(EventType.INTERVIEW_SCHEDULED, 'gh-app-5', 'SCREEN', 'Recruiter Screen', addDays(slot(11), 7), ['gh-hm-3']),
];
const dataStore = {
  requisitions: [{ req_id: 'req-1', req_title: 'Platform Software Engineer', req_number: 'JR100', recruiter_id: 'gh-recruiter-5', hiring_manager_id: 'gh-hm-8' }],
  candidates: [{ candidate_id: 'gh-app-1', req_id: 'req-1', ats_candidate_id: '101', disposition: 'Active' }, { candidate_id: 'gh-app-2', req_id: 'req-1', ats_candidate_id: '102', disposition: 'Active' }, { candidate_id: 'gh-app-5', req_id: 'req-1', ats_candidate_id: '105', disposition: 'Active' }, ...[0, 1, 2, 3].map(i => ({ candidate_id: `old-${i}`, req_id: 'req-1', disposition: 'Rejected' }))],
  events,
  users: [
    { user_id: 'gh-hm-1', name: 'Ada Lovelace' }, { user_id: 'gh-hm-2', name: 'Grace Hopper' }, { user_id: 'gh-hm-3', name: 'Rita Recruiter' },
    { user_id: 'gh-recruiter-5', name: 'Rita Recruiter' }, { user_id: 'gh-hm-8', name: 'Hank Manager' }, { user_id: 'gh-recruiter-9', name: 'Cody Coordinator' },
  ],
  config: {},
};

// A block's details are a themed tooltip, which opens when a block takes
// focus and measures itself; jsdom has no ResizeObserver.
const originalResizeObserver = global.ResizeObserver;
beforeAll(() => { global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver; });
afterAll(() => { global.ResizeObserver = originalResizeObserver; });

beforeEach(() => {
  (useIsMobile as jest.Mock).mockReturnValue(false);
  (useInterviewCalendar as jest.Mock).mockImplementation(jest.requireActual('../../../../hooks/useInterviewCalendar').useInterviewCalendar);
  (useDashboard as jest.Mock).mockReturnValue({ state: { dataStore, filters: { dateRange: { startDate: new Date(0), endDate: new Date() } } }, rawDataStore: dataStore });
  localStorage.setItem('dataMaskingEnabled', 'false');
});

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function renderPage(search = '') {
  return render(
    <MemoryRouter initialEntries={[`/diagnose/interview-calendar${search}`]}>
      <DataMaskingProvider><EvidenceProvider><InterviewCalendarV2 /></EvidenceProvider></DataMaskingProvider>
    </MemoryRouter>
  );
}

it('draws one block per candidate per stage and day, with the stage totals', async () => {
  renderPage();
  const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  const blocks = within(board).getAllByRole('button', { name: /with Application/ });
  expect(blocks).toHaveLength(2);
  expect(blocks.find(b => /Onsite/.test(b.getAttribute('aria-label') ?? ''))?.textContent).toContain('2 interviews · Platform Software Engineer');
  expect(within(board).getByRole('button', { name: '1 onsite this week. Show it.' })).toBeTruthy();
});

it('counts next week beside this week, says it is only what is booked so far, and opens its rows', async () => {
  renderPage();
  const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  const nextWeek = within(board).getByRole('button', { name: '1 recruiter screen next week booked so far. Show it.' });
  expect(within(nextWeek).getByText('1')).toBeTruthy();
  expect(within(nextWeek).getByText('booked so far')).toBeTruthy();
  fireEvent.click(nextWeek);
  const drawer = await screen.findByRole('dialog');
  expect(drawer.textContent).toContain('Recruiter screen · next week');
  expect(within(within(drawer).getByRole('table')).getAllByRole('row').slice(1)).toHaveLength(1);
});

it('opens a block on its panel: each interviewer, how practised they are, and the scorecard', async () => {
  renderPage();
  const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  fireEvent.click(within(board).getAllByRole('button', { name: /Onsite with/ })[0]);
  const drawer = await screen.findByRole('dialog');
  expect(within(within(drawer).getByTestId('visit-interviews')).getByText('Ada Lovelace').closest('li')?.textContent).toContain('3 of this interview in the past year');
  expect(within(within(drawer).getByTestId('visit-interviews')).getByText('Ada Lovelace').closest('li')?.textContent).toContain('Experienced');
  expect(within(within(drawer).getByTestId('visit-interviews')).getByText('Grace Hopper').closest('li')?.textContent).toContain('New to this interview');
  // The summary above the slots says the same cards are owed, at a glance.
  expect(within(drawer).getByTestId('scorecard-summary').textContent).toMatch(/0 of 2 in · 2 owed/);
  expect(within(drawer).getAllByText(/Scorecard owed/).length).toBeGreaterThan(0);
  expect(drawer?.textContent).toContain('Hank Manager');
  expect(drawer?.textContent).toContain('Cody Coordinator');
});

it('narrows by stage and by search, and says when nothing matches', async () => {
  renderPage('?stages=SCREEN');
  const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  expect(within(board).getAllByRole('button', { name: /with Application/ })).toHaveLength(1);
  expect(within(board).queryByRole('button', { name: /onsites? this week/ })).toBeNull();

  fireEvent.change(screen.getByRole('searchbox', { name: 'Search interviews' }), { target: { value: 'grace' } });
  expect(await screen.findByText('No interviews match')).toBeTruthy();
});

it('says nothing matches, never that nothing was on the calendar, when the master filters narrow it', async () => {
  // A recruiter filter that leaves req-1 out: the week's interviews exist but are not shown.
  (useDashboard as jest.Mock).mockReturnValue({ state: { dataStore, filters: { dateRange: { startDate: new Date(0), endDate: new Date() }, recruiterIds: ['gh-recruiter-other'] } }, rawDataStore: dataStore });
  const { unmount } = renderPage();
  expect(await screen.findByText('No interviews match')).toBeTruthy();
  expect(screen.getByText('Nothing this week matches the current filters.')).toBeTruthy();
  expect(screen.queryByText(/were on the calendar|Greenhouse calendar for this week/)).toBeNull();
  // The page's own filters are off, so there is nothing here to clear.
  expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  unmount();

  renderPage(`?view=day&day=${ymd(tuesday)}`);
  expect(await screen.findByText('Nothing that day matches the current filters.')).toBeTruthy();
  expect(screen.queryByText(/Greenhouse calendar (today|for that day|that day)/)).toBeNull();
});

it('counts the master Source filter as narrowing the calendar', async () => {
  // The Source filter swaps in a narrower candidate list at the data boundary.
  (useDashboard as jest.Mock).mockReturnValue({ state: { dataStore: { ...dataStore, candidates: [] }, filters: { dateRange: { startDate: new Date(0), endDate: new Date() } } }, rawDataStore: dataStore });
  renderPage();
  expect(await screen.findByText('Nothing this week matches the current filters.')).toBeTruthy();
});

it('keeps the chosen interviewer named in the picker on a week they are not in, and names the filter in the empty state', async () => {
  renderPage(`?interviewer=gh-hm-2&week=${ymd(addDays(tuesday, 7))}`);
  expect(await screen.findByText('No interviews match')).toBeTruthy();
  expect(screen.getByRole('combobox', { name: 'Interviewer' }).textContent).toContain('Grace Hopper');
  // The filter that emptied the week, removable on its own, beside Clear filters.
  expect(screen.getByText('Interviewer: Grace Hopper')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remove the interviewer filter' }));
  expect(screen.getByRole('combobox', { name: 'Interviewer' }).textContent).toContain('Every interviewer');
});

it('says when an interviewer id is not in the loaded data, instead of "Unknown interviewer"', async () => {
  renderPage('?interviewer=nobody-123');
  expect(await screen.findByText('No interviews match')).toBeTruthy();
  expect(screen.getByRole('combobox', { name: 'Interviewer' }).textContent).toContain('Interviewer not in the loaded data');
  expect(screen.queryByText(/Unknown interviewer/)).toBeNull();
  // One chip per filter: a stage filter is lifted on its own.
  fireEvent.click(screen.getByRole('button', { name: 'Onsite' }));
  expect(screen.getByText('Stage: Onsite')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remove the Onsite filter' }));
  expect(screen.queryByText('Stage: Onsite')).toBeNull();
  expect(screen.getByText('Interviewer: Interviewer not in the loaded data')).toBeTruthy();
});

it('disables the interviewer picker, saying why, when no interviewer is recorded this week', async () => {
  const nobody = events.map(e => ({ ...e, metadata_json: JSON.stringify({ ...JSON.parse(e.metadata_json as string), interviewer_ids: [] }) }));
  const store = { ...dataStore, events: nobody };
  (useDashboard as jest.Mock).mockReturnValue({ state: { dataStore: store, filters: { dateRange: { startDate: new Date(0), endDate: new Date() } } }, rawDataStore: store });
  renderPage();
  await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  const picker = screen.getByRole('combobox', { name: 'Interviewer' });
  expect(picker.textContent).toContain('No interviewers this week');
  expect(picker.hasAttribute('disabled')).toBe(true);
});

it('names the calendar week, Monday to Sunday, the same way in every view', async () => {
  const monday = startOfWeek(new Date());
  const expected = `${format(monday, 'MMM d')} – ${format(addDays(monday, 6), 'MMM d, yyyy')}`;
  for (const view of ['', '?view=day', '?view=list']) {
    const { unmount } = renderPage(view);
    expect((await screen.findAllByText(expected)).length).toBeGreaterThan(0);
    unmount();
  }
});

it('keys the marks on the day and list views too, with only the entries each uses', async () => {
  const { unmount } = renderPage(`?view=day&day=${ymd(tuesday)}`);
  await screen.findByRole('group', { name: 'Day' });
  expect(screen.getByText('Needs a look')).toBeTruthy();
  // The key names only the marks on screen: nothing here is recorded by scorecard or has no end.
  expect(screen.queryByText(/Dashed: recorded by scorecard, or no end time recorded/)).toBeNull();
  expect(screen.queryByText(/^Interviewers; coloured/)).toBeNull();
  unmount();
  renderPage('?view=list');
  await screen.findByRole('table', { name: 'Interviews this week' });
  expect(screen.getByText('Needs a look')).toBeTruthy();
  expect(screen.queryByText('scorecard votes', { exact: false })).toBeNull();
  expect(screen.queryByText(/Struck through/)).toBeNull();
  expect(screen.queryByText(/Dashed/)).toBeNull();
  expect(screen.queryByText(/Now, on today/)).toBeNull();
});

it('folds the legend on a phone, and moves the intro into the help', async () => {
  (useIsMobile as jest.Mock).mockReturnValue(true);
  renderPage('?view=week');
  await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  const legend = screen.getByRole('button', { name: 'What the marks mean' });
  expect(legend.getAttribute('aria-expanded')).toBe('false');
  // A phone-only control, so it keeps the 44 px tap height, not the footnote's 36 px.
  expect(legend.className).toContain('min-h-11');
  expect(legend.className).not.toContain('min-h-9');
  expect(screen.queryByText('Needs a look')).toBeNull();
  fireEvent.click(legend);
  expect(screen.getByText('Needs a look')).toBeTruthy();
  expect(screen.queryByText(/Every interview on the Greenhouse calendar, a week at a time, in/)).toBeNull();
  // The empty-stage note travels with the pinned stage column, so a scrolled row is never a blank band.
  const hm = screen.getByText('HM screen').closest('[role="rowheader"]');
  expect(hm?.textContent).toContain('None this week');
});

it('tells the reader a day header opens the day, and leaves the arrow keys to the buttons and the help', async () => {
  renderPage();
  const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  const header = within(board).getByRole('button', { name: new RegExp(`^${format(tuesday, 'EEEE, MMMM d')}:`) });
  expect(header.textContent).toContain('Open day');
  expect(header.querySelector('svg')).toBeTruthy();
  expect(screen.queryByText('← → move a week')).toBeNull();
  const previous = screen.getByRole('button', { name: 'Previous week' });
  expect(previous.getAttribute('aria-keyshortcuts')).toBe('ArrowLeft');
  expect(previous.getAttribute('title')).toBe('Previous week (←)');
  expect(screen.getByRole('button', { name: 'Next week' }).getAttribute('aria-keyshortcuts')).toBe('ArrowRight');
});

it('says a week before the calendar keeps it is not kept, instead of showing it empty', async () => {
  renderPage('?week=2020-01-06&view=day');
  expect(await screen.findByText("Before the calendar's window")).toBeTruthy();
  expect(screen.queryByText('No interviews this week')).toBeNull();
  // Nothing on the page counts a week the calendar did not keep as zero.
  expect(screen.queryByRole('group', { name: 'Day' })).toBeNull();
  expect(screen.queryByText('nothing this week')).toBeNull();
});

it('names each list row for screen readers by time, interview, candidate and role', async () => {
  renderPage('?view=list');
  const table = await screen.findByRole('table', { name: 'Interviews this week' });
  const first = within(table).getAllByRole('row')[1];
  expect(first.getAttribute('aria-label')).toMatch(/Technical Interview with Application \d+ for Platform Software Engineer/);
});

it('lists the week as a sortable table', async () => {
  renderPage('?view=list');
  const table = await screen.findByRole('table', { name: 'Interviews this week' });
  const rows = within(table).getAllByRole('row').slice(1);
  expect(rows).toHaveLength(3);
  expect(rows[0]?.textContent).toContain('Technical Interview');
  expect(rows[0]?.textContent).toContain('Ada Lovelace · 3×');
  expect(rows[1]?.textContent).toContain('Grace Hopper · new');
});

it('opens a "Needs a look" count on its rows in the shared drawer', async () => {
  renderPage();
  await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  fireEvent.click(screen.getByRole('button', { name: /^No experienced interviewer/ }));
  const drawer = await screen.findByRole('dialog');
  expect(drawer?.textContent).toContain('No experienced interviewer');
  const rows = within(within(drawer).getByRole('table')).getAllByRole('row').slice(1);
  expect(rows).toHaveLength(2);
  expect(rows.map(r => r.textContent).join(' ')).toMatch(/Culture Chat/);
});

it('shows an outline of the board while the calendar builds', () => {
  (useInterviewCalendar as jest.Mock).mockReturnValue({ data: null, error: null, building: true, retry: jest.fn() });
  renderPage();
  expect(screen.getByRole('status', { name: 'Building the calendar' })).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
});

/** The details a block's tooltip shows, as its accessible description carries them. */
const descriptionOf = (el: HTMLElement) => document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent ?? '';

it('names the panel, the recruiter and why a block needs a look, and prints the why on the block', async () => {
  renderPage();
  const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  const onsite = within(board).getByRole('button', { name: /Onsite with/ });
  expect(onsite.hasAttribute('title')).toBe(false);
  // The sitting is on this week's Tuesday, so later in the week its
  // scorecards also come due ("Scorecards overdue"): the clock decides
  // that line, so only the lines that never change are pinned.
  expect(descriptionOf(onsite).split('. ').slice(0, 5)).toEqual([
    '9:00 AM – 10:45 AM · Technical Interview, Culture Chat',
    'Interviewers: Ada Lovelace, Grace Hopper',
    'Recruiter: Rita Recruiter',
    'Scheduled by: Cody Coordinator',
    'Needs a look: No experienced interviewer on the panel',
  ]);
  // Seen without hovering: a tooltip never shows on a phone. The visible
  // line, not the hidden description the button also carries.
  const reasonLine = onsite.querySelector('.text-warning');
  expect(reasonLine?.closest('[hidden]')).toBeNull();
  expect(reasonLine?.textContent).toContain('No experienced panel');
  // The label says it needs a look; the reasons are said once, in the description.
  expect(onsite.getAttribute('aria-label')).toMatch(/, needs a look$/);
});

it('folds a stage with nothing this week into one line that still opens last week', async () => {
  renderPage();
  const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  // No HM screens anywhere in the fixture: one line, no zero count to click.
  expect(within(board).getByText('No HM screens this week')).toBeTruthy();
  expect(within(board).queryByRole('button', { name: /HM screens? this week/ })).toBeNull();
  expect(within(board).getByRole('button', { name: '0 HM screens next week booked so far. Show them.' })).toBeTruthy();
});

it('shows an interviewer with no recorded name as "?", never as initials', async () => {
  const unknown = iv(EventType.INTERVIEW_SCHEDULED, 'gh-app-9', 'FINAL', 'Final Interview', addDays(slot(15), 1), ['gh-hm-404']);
  const store = { ...dataStore, events: [...events, unknown] };
  (useDashboard as jest.Mock).mockReturnValue({ state: { dataStore: store, filters: { dateRange: { startDate: new Date(0), endDate: new Date() } } }, rawDataStore: store });
  renderPage();
  const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  const final = within(board).getByRole('button', { name: /Final with/ });
  expect(final.textContent).toContain('?');
  expect(final.textContent).not.toContain('UI');
  expect(descriptionOf(final)).toContain('Interviewers: Unknown interviewer');
});

it('shows a busy day\'s first six blocks per stage and opens the rest on request', async () => {
  // Eight screens on one past day, each by someone new to it: every one needs a look. Wednesday,
  // or Monday when Wednesday is today (today's column folds around the current time instead).
  const offset = isSameDay(addDays(tuesday, 1), new Date()) ? -1 : 1;
  const dayName = format(addDays(tuesday, offset), 'EEEE');
  const busy = Array.from({ length: 8 }, (_, i) => iv(EventType.SCREEN_COMPLETED, `gh-busy-${i}`, 'SCREEN', 'Recruiter Screen', addDays(slot(8 + i), offset), [`gh-hm-5${i}`]));
  const store = { ...dataStore, events: [...events, ...busy] };
  (useDashboard as jest.Mock).mockReturnValue({ state: { dataStore: store, filters: { dateRange: { startDate: new Date(0), endDate: new Date() } } }, rawDataStore: store });
  renderPage();
  const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  const screens = () => within(board).getAllByRole('button', { name: /Recruiter screen with/ });
  expect(screens()).toHaveLength(7);
  // Folded blocks that need a look are counted on the fold, not hidden without a trace.
  const more = within(board).getByRole('button', { name: new RegExp(`^2 (more|earlier) recruiter screens on ${dayName}, 2 need a look\\. Show all recruiter screens this week\\.$`) });
  expect(more.textContent).toMatch(/^\+2 (more|earlier)2 need a look$/);
  fireEvent.click(more);
  expect(screens()).toHaveLength(9);
  // Focus lands on the first block that came into view, not the top of the page.
  expect(document.activeElement?.getAttribute('aria-label')).toMatch(/Recruiter screen with/);
  fireEvent.click(within(board).getByRole('button', { name: 'Show fewer' }));
  expect(screens()).toHaveLength(7);
  expect(document.activeElement?.getAttribute('aria-label')).toBe('9 recruiter screens this week. Show them.');
  // A row opened in full stays with its week.
  fireEvent.click(more.isConnected ? more : within(board).getByRole('button', { name: new RegExp(`^2 (more|earlier) recruiter screens on ${dayName}`) }));
  fireEvent.click(screen.getByRole('button', { name: 'Next week' }));
  fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
  expect(screens()).toHaveLength(7);
});

it('moves a week with the arrow keys when nothing is focused, and leaves the keys alone elsewhere', async () => {
  renderPage();
  const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  const relative = () => screen.queryByText(/^(This|Next|Last) week$/, { selector: 'p' })?.textContent ?? null;
  expect(relative()).toBe('This week');
  fireEvent.keyDown(document.body, { key: 'ArrowRight' });
  expect(relative()).toBe('Next week');
  // No single-letter shortcut.
  fireEvent.keyDown(document.body, { key: 't' });
  expect(relative()).toBe('Next week');
  fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
  expect(relative()).toBe('This week');
  // In the search, on a block, or with a modifier, the arrows keep their own jobs.
  fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Search interviews' }), { key: 'ArrowLeft' });
  fireEvent.keyDown(within(board).getAllByRole('button', { name: /with Application/ })[0], { key: 'ArrowRight' });
  fireEvent.keyDown(document.body, { key: 'ArrowLeft', metaKey: true });
  expect(relative()).toBe('This week');
  // On the week's own buttons they move the week.
  fireEvent.keyDown(screen.getByRole('button', { name: 'Previous week' }), { key: 'ArrowLeft' });
  expect(relative()).toBe('Last week');
});

describe('a sitting recorded only by its scorecard', () => {
  // The card is filed Tuesday 5:20 PM this week: read the board from Thursday,
  // or on a Monday the card is still in the future and rightly not shown.
  beforeEach(() => { jest.useFakeTimers({ advanceTimers: true }); jest.setSystemTime(addDays(slot(12), 2)); });
  afterEach(() => { jest.useRealTimers(); });
  // Florian filed a card on Application 107 for an onsite never booked in
  // Greenhouse; the card names Tuesday (kept at a placeholder noon).
  const card = {
    event_id: 'card-107', candidate_id: 'gh-app-107', req_id: 'req-1', event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: 'ONSITE',
    actor_user_id: 'gh-hm-7', event_at: slot(17, 20),
    metadata_json: JSON.stringify({ interviewer_id: 'gh-hm-7', gh_interview_id: 9, interview_name: 'Technical Interview', overall_recommendation: 'yes', interviewed_at: slot(12).toISOString() }),
  } as Event;
  const withCard = (config: Record<string, unknown>) => ({
    ...dataStore,
    config,
    events: [...events, card],
    candidates: [...dataStore.candidates, { candidate_id: 'gh-app-107', req_id: 'req-1', ats_candidate_id: '107', disposition: 'Active' }],
    users: [...dataStore.users, { user_id: 'gh-hm-7', name: 'Florian Achebe' }],
  });

  it('shows as a block that says so, with no clock and no strike-through', async () => {
    const store = withCard({});
    (useDashboard as jest.Mock).mockReturnValue({ state: { dataStore: store, filters: { dateRange: { startDate: new Date(0), endDate: new Date() } } }, rawDataStore: store });
    renderPage();
    const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
    const block = within(board).getByRole('button', { name: /with Application 107/ });
    expect(block.getAttribute('aria-label')).toMatch(/^Recorded, Onsite with Application 107 for Platform Software Engineer, recorded by scorecard, scorecards: Yes$/);
    expect(descriptionOf(block)).toContain('Recorded by scorecard, not scheduled in Greenhouse');
    expect(descriptionOf(block)).not.toMatch(/12:00 PM|Scheduled by/);
    expect(block.querySelector('.line-through')).toBeNull();
    expect(block.style.borderLeft).toContain('dashed');
    // It counts as held beside the booked onsite.
    expect(within(board).getByRole('button', { name: '2 onsites this week. Show them.' })).toBeTruthy();
  });

  it('names the import, not Greenhouse, on the card and in the help for a file-import org (guidance-13)', async () => {
    const store = withCard({});
    (useDashboard as jest.Mock).mockReturnValue({ state: { dataStore: store, filters: { dateRange: { startDate: new Date(0), endDate: new Date() } } }, rawDataStore: store });
    render(
      <MemoryRouter initialEntries={['/diagnose/interview-calendar']}>
        <DataMaskingProvider><EvidenceProvider><InterviewCalendarV2 atsSynced={false} /></EvidenceProvider></DataMaskingProvider>
      </MemoryRouter>
    );
    const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
    const block = within(board).getByRole('button', { name: /with Application 107/ });
    expect(descriptionOf(block)).toContain('Recorded by scorecard, not scheduled in your ATS');
    expect(descriptionOf(block)).not.toContain('Greenhouse');
    fireEvent.click(screen.getByRole('button', { name: 'Show help' }));
    const help = await screen.findByRole('dialog');
    expect(help.textContent).toContain('not scheduled in your ATS');
    expect(help.textContent).not.toContain('Greenhouse');
  });

  it('is left out when the org turns scorecard-only interviews off', async () => {
    const store = withCard({ countScorecardOnlyInterviews: false });
    (useDashboard as jest.Mock).mockReturnValue({ state: { dataStore: store, filters: { dateRange: { startDate: new Date(0), endDate: new Date() } } }, rawDataStore: store });
    renderPage();
    const board = await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
    expect(within(board).queryByRole('button', { name: /with Application 107/ })).toBeNull();
    expect(within(board).getByRole('button', { name: '1 onsite this week. Show it.' })).toBeTruthy();
  });
});

it('sets the list view in a titled panel whose count badge matches its rows', async () => {
  renderPage('?view=list');
  const table = await screen.findByRole('table', { name: 'Interviews this week' });
  const rows = within(table).getAllByRole('row').slice(1);
  const heading = screen.getByRole('heading', { name: 'Interviews' });
  const panel = heading.closest('section');
  expect(panel?.className).toContain('glass-panel');
  expect(panel?.contains(table)).toBe(true);
  expect(within(heading.parentElement as HTMLElement).getByText(String(rows.length))).toBeTruthy();
});

it('names the source by the org: Greenhouse when synced or not yet known, your ATS for a file-import org (guidance-13)', async () => {
  // The source is named in the page's help, which says what the calendar holds.
  const { unmount } = renderPage();
  await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  fireEvent.click(screen.getByRole('button', { name: 'Show help' }));
  expect(await screen.findByText(/on the Greenhouse calendar, a week at a time/)).toBeTruthy();
  unmount();
  render(
    <MemoryRouter initialEntries={['/diagnose/interview-calendar']}>
      <DataMaskingProvider><EvidenceProvider><InterviewCalendarV2 atsSynced={false} /></EvidenceProvider></DataMaskingProvider>
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole('button', { name: 'Show help' }));
  expect(await screen.findByText(/on your ATS calendar, a week at a time/)).toBeTruthy();
  expect(screen.queryByText(/Greenhouse calendar/)).toBeNull();
});

it('builds with the dashboard\'s booked kits (review queues included), the set every other page reads', async () => {
  const bookedKits = new Set(['write up review']);
  (useDashboard as jest.Mock).mockReturnValue({ state: { dataStore, filters: { dateRange: { startDate: new Date(0), endDate: new Date() } } }, rawDataStore: dataStore, bookedKits });
  renderPage();
  await screen.findByRole('table', { name: 'Interviews this week by stage and day' });
  const calls = (useInterviewCalendar as jest.Mock).mock.calls;
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.every(([input]) => input.bookedKits === bookedKits)).toBe(true);
});
