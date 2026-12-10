import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { OpenReqActivityChart } from '../OpenReqActivityChart';
import { buildOpenReqPipelineEvidence } from '../../../services/openReqPipelineEvidence';
import { buildOpenReqInventory } from '../../../services/openReqStatusService';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, EventType, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Event, Requisition } from '../../../types/entities';
import type { EvidenceRequest } from '../../../types/evidence';
import { OVERLAY_ENTER_MS } from '../../common/overlay/overlayConstants';
import { STAGE_COLORS } from '../../../chartColors';
import { ROLE_PANEL_HELP } from '../../../help/pageHelp';

let mockReducedMotion = false;
jest.mock('../../common/overlay/useOverlayTransition', () => ({
  ...jest.requireActual('../../common/overlay/useOverlayTransition'),
  usePrefersReducedMotion: () => mockReducedMotion,
}));

// The week drilldown is the shared evidence drawer; the chart never mounts one.
const mockOpen = jest.fn();
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpen }) }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: mockStore } }) }));
// useDashboard lives beside the context object; these screens import it from there.
jest.mock('../../../hooks/dashboardContextObject', () => ({
  ...jest.requireActual('../../../hooks/dashboardContextObject'),
  useDashboard: (...args: unknown[]) => jest.requireMock('../../../hooks/useDashboardContext').useDashboard(...args),
}));

const cutoff = new Date('2026-09-12T12:00:00');
const req = { req_id: 'role', status: RequisitionStatus.Open } as Requisition;
const people = Array.from({ length: 9 }, (_, index) => ({ candidate_id: `gh-app-${100 + index}`, ats_candidate_id: `${500 + index}`, name: 'Private name', req_id: 'role', disposition: CandidateDisposition.Active, current_stage: 'SCREEN', applied_at: new Date('2026-09-01T12:00:00'), stage_timestamps: { screen_at: new Date('2026-09-09T12:00:00') } } as Candidate));
const mockStore = { requisitions: [{ ...req, req_title: 'Senior Software Engineer' } as Requisition], users: [], candidates: people };
const row = buildOpenReqInventory([req], people, [], DEFAULT_CONFIG, cutoff)[0];
const evidence = buildOpenReqPipelineEvidence([req], people, [], DEFAULT_CONFIG, cutoff)(row);

beforeEach(() => { mockReducedMotion = false; mockOpen.mockReset(); });

jest.mock('recharts', () => {
  const React = require('react');
  return {
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    ComposedChart: ({ children, data, onClick }: { children: React.ReactNode; data: { week: string }[]; onClick: (state: { activeLabel: string }) => void }) => <div><button onClick={() => onClick({ activeLabel: data[data.length - 1].week })}>Chart point</button>{children}</div>,
    Area: ({ name, isAnimationActive, animationBegin, animationDuration, animationEasing }: { name: string; isAnimationActive: boolean; animationBegin: number; animationDuration: number; animationEasing: string }) => <span data-series data-animate={String(isAnimationActive)} data-begin={animationBegin} data-duration={animationDuration} data-easing={animationEasing}>{name}</span>,
    Line: ({ name }: { name: string }) => <span>{name}</span>,
    CartesianGrid: () => null, XAxis: () => null, YAxis: () => null, Tooltip: () => null,
  };
});

const following = (first: Node, second: Node) => !!(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
const lastRequest = (): EvidenceRequest => mockOpen.mock.calls[mockOpen.mock.calls.length - 1][0];

it('shows selectable stage series without candidate records until a deliberate drilldown', () => {
  render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
  expect(screen.getByRole('heading', { name: 'Weekly pipeline activity' })).not.toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
  expect(mockOpen).not.toHaveBeenCalled();
  const series = within(screen.getByRole('group', { name: 'Visible role activity series' }));
  expect(series.getByRole('button', { name: 'Recruiter screen' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(series.getByRole('button', { name: 'Recruiter screen' }));
  expect(screen.getByRole('status').textContent).toContain('Choose a series');
  fireEvent.click(series.getByRole('button', { name: 'Review' }));
  expect(screen.queryByRole('status')).toBeNull();
});

// The recruiter-screen line's colour from the chart palette. jsdom hands back
// a border colour verbatim and a background colour as rgb().
const SCREEN_COLOR = STAGE_COLORS.SCREEN;
const SCREEN_COLOR_COMPUTED = 'rgb(6, 182, 212)';

it('keeps the series colour visible on the toggle, selected or not', () => {
  render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
  const series = within(screen.getByRole('group', { name: 'Visible role activity series' }));
  const screenChip = series.getByRole('button', { name: 'Recruiter screen' });
  // Selected: an outlined pill whose border and dot carry the series colour.
  expect(screenChip.getAttribute('aria-pressed')).toBe('true');
  expect(screenChip.className).toContain('bg-transparent');
  expect(screenChip.className).toContain('min-h-[44px]');
  expect(screenChip.className).toContain('focus-visible:ring-2');
  expect(screenChip.style.borderColor).toBe(SCREEN_COLOR);
  const dot = screenChip.querySelector('span') as HTMLElement;
  expect(dot.style.backgroundColor).toBe(SCREEN_COLOR_COMPUTED);
  expect(dot.style.opacity).toBe('1');
  // Deselected: a muted outlined pill, the dot dimmed but still its own colour.
  fireEvent.click(screenChip);
  const idle = series.getByRole('button', { name: 'Recruiter screen' });
  expect(idle.getAttribute('aria-pressed')).toBe('false');
  expect(idle.className).toContain('border-border');
  expect(idle.style.borderColor).toBe('');
  const idleDot = idle.querySelector('span') as HTMLElement;
  expect(idleDot.style.backgroundColor).toBe(SCREEN_COLOR_COMPUTED);
  expect(idleDot.style.opacity).toBe('0.4');
});

it('opens the shared evidence drawer for the week clicked on the chart, one section per series', () => {
  render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
  fireEvent.click(screen.getByRole('button', { name: 'Chart point' }));
  const request = lastRequest();
  expect(request.title).toBe('Week of Sep 7');
  expect(request.subtitle).toBe('Weekly pipeline activity');
  expect(request.description).toBe('Applications first recorded in each stage during the week of Sep 7 – Sep 12, for Senior Software Engineer.');
  expect(request.note).toContain('once per stage they entered that week');
  // The current week holds nine recruiter screens and nothing else; a series
  // with no rows opens no section.
  expect(request.sections.map(section => [section.label, section.rows.length])).toEqual([['Recruiter screen', 9]]);
  expect(request.sections[0].shape).toBe('source');
  expect(request.sections[0].dateHeader).toBe('Arrived');
});

it('carries the arrival date, the current status and the recorded source on every row', () => {
  render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
  fireEvent.click(screen.getByRole('button', { name: 'Chart point' }));
  const [first] = lastRequest().sections[0].rows;
  expect(first.at?.toISOString()).toBe(new Date('2026-09-09T12:00:00').toISOString());
  expect(first.currentStage).toBe('Recruiter screen');
  expect(first.source).toBe('Unknown');
  expect(first.candidateId).toBe('gh-app-100');
  expect(first.reqTitle).toBe('Senior Software Engineer');
});

it('opens the same drawer from the week picker, with the counts of that week', () => {
  render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
  // The drawer lists the series the chart draws: Review is drawn once its chip is on.
  fireEvent.click(within(screen.getByRole('group', { name: 'Visible role activity series' })).getByRole('button', { name: 'Review' }));
  fireEvent.click(screen.getByLabelText('Explore a week'));
  fireEvent.click(screen.getByRole('option', { name: 'Week of Aug 31' }));
  const request = lastRequest();
  expect(request.title).toBe('Week of Aug 31');
  expect(request.description).toContain('week of Aug 31 – Sep 6');
  expect(request.sections.map(section => [section.label, section.rows.length])).toEqual([['Review', 9]]);
  expect(request.sections[0].rows[0].currentStage).toBe('Recruiter screen');
  // Nothing renders inline: the rows live in the shared drawer.
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByText('Private name')).toBeNull();
});

it('lists only the series the chart draws when a week opens, not every series with arrivals', () => {
  render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
  // By default Review is not drawn, though the week of Aug 31 has 9 Review arrivals.
  expect(screen.queryAllByText('Review', { selector: '[data-series]' })).toHaveLength(0);
  fireEvent.click(screen.getByLabelText('Explore a week'));
  fireEvent.click(screen.getByRole('option', { name: 'Week of Aug 31' }));
  expect(lastRequest().sections).toEqual([]);
  // The week of Sep 7 (the chart's last point): its drawn series, Recruiter screen, and nothing else.
  fireEvent.click(screen.getByRole('button', { name: 'Chart point' }));
  const drawn = Array.from(document.querySelectorAll('[data-series]')).map(element => element.textContent);
  expect(lastRequest().sections.map(section => section.label)).toEqual(['Recruiter screen']);
  expect(lastRequest().sections.every(section => drawn.includes(section.label))).toBe(true);
});

// Screens say less: how the chart counts sits behind the title's ?, in the
// same words the role page's help drawer and its Help article use.
it('keeps the counting method behind the title\'s ?, with no fold-out on the screen', () => {
  render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
  expect(screen.queryByText(/Recorded arrivals, not current inventory/)).toBeNull();
  expect(screen.queryByText(ROLE_PANEL_HELP.activity.lead)).toBeNull();
  const help = screen.getByRole('button', { name: 'About Weekly pipeline activity' });
  expect(help.getAttribute('aria-expanded')).not.toBe('true');
  fireEvent.click(help);
  expect(screen.getByText(ROLE_PANEL_HELP.activity.lead)).toBeTruthy();
  expect(screen.getByText(/^Each application counts once per stage/)).toBeTruthy();
  // The ? is the only help button: the old disclosure is gone.
  expect(screen.getAllByRole('button', { name: /About Weekly pipeline activity/ })).toHaveLength(1);
});

it('puts the window and Trend in the header row, and the partial-week note under the chart', () => {
  render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
  const heading = screen.getByRole('heading', { name: 'Weekly pipeline activity' });
  expect(heading.tagName).toBe('H3');
  const header = heading.parentElement!.parentElement!.parentElement!;
  expect(within(header).getByRole('group', { name: 'Activity history window' })).toBeTruthy();
  expect(within(header).getByRole('button', { name: /^Trend (on|off)$/ })).toBeTruthy();
  const chips = screen.getByRole('group', { name: 'Visible role activity series' });
  expect(following(screen.getByRole('button', { name: /^Trend (on|off)$/ }), chips)).toBe(true);
  const partial = screen.getByText('Current week is partial');
  expect(following(screen.getByRole('button', { name: 'Chart point' }), partial)).toBe(true);
  expect(partial.parentElement!.className).toContain('justify-end');
  // Every record here is dated, so there is no undated line.
  expect(screen.queryByText(/undated stage/)).toBeNull();
});

it('says how many stage records it cannot place, beside the partial-week note', () => {
  const undatedPeople = [...people, { candidate_id: 'gh-app-undated', ats_candidate_id: '599', name: 'Private name', req_id: 'role', disposition: CandidateDisposition.Active, current_stage: 'ONSITE', applied_at: new Date('2026-09-01T12:00:00') } as Candidate];
  const undatedRow = buildOpenReqInventory([req], undatedPeople, [], DEFAULT_CONFIG, cutoff)[0];
  const undatedEvidence = buildOpenReqPipelineEvidence([req], undatedPeople, [], DEFAULT_CONFIG, cutoff)(undatedRow);
  render(<OpenReqActivityChart evidence={undatedEvidence} cutoff={cutoff} />);
  const line = screen.getByText(/^\d+ undated stage records? left out$/);
  expect(line.parentElement).toBe(screen.getByText('Current week is partial').parentElement);
});

it('offers historical trend lines without projecting future weeks', () => {
  render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
  fireEvent.click(screen.getByRole('button', { name: 'Trend off' }));
  expect(screen.getByText('Recruiter screen trend')).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Trend on' }).getAttribute('aria-pressed')).toBe('true');
});

it('builds the activity series after the drawer entrance using the main chart timing', () => {
  const { container } = render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
  const series = container.querySelector('[data-series]')!;
  expect(series.getAttribute('data-animate')).toBe('true');
  expect(series.getAttribute('data-begin')).toBe(String(OVERLAY_ENTER_MS));
  expect(series.getAttribute('data-duration')).toBe('1500');
  expect(series.getAttribute('data-easing')).toBe('ease');
});

it('renders immediately for reduced motion and responds to preference changes', () => {
  mockReducedMotion = true;
  const { container, rerender } = render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
  expect(container.querySelector('[data-series]')!.getAttribute('data-animate')).toBe('false');
  expect(container.querySelector('[data-series]')!.getAttribute('data-begin')).toBe('0');
  mockReducedMotion = false;
  rerender(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
  expect(container.querySelector('[data-series]')!.getAttribute('data-animate')).toBe('true');
});

describe('daily activity calendar', () => {
  const cell = (name: RegExp) => within(screen.getByRole('group', { name: 'Daily activity calendar' })).getByRole('button', { name });

  it('shows one square per counted day, saturated by the selected series', () => {
    render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
    const busy = cell(/^Wed Sep 9 · 9 events: 9 Recruiter screen$/);
    expect(busy.getAttribute('data-level')).toBe('4');
    expect(cell(/^Thu Sep 10 · No recorded activity$/).getAttribute('data-level')).toBe('0');
    // Today is outlined; days after it are blank, not buttons.
    const today = cell(/^Sat Sep 12 .*\(today\)$/);
    expect(today.className).toContain('outline-foreground');
    expect(screen.queryByRole('button', { name: /Sun Sep 13/ })).toBeNull();
    // Deselecting the series empties the day: the calendar counts what the chart draws.
    fireEvent.click(within(screen.getByRole('group', { name: 'Visible role activity series' })).getByRole('button', { name: 'Recruiter screen' }));
    expect(cell(/^Wed Sep 9 · No recorded activity$/)).not.toBeNull();
  });

  it('opens a day in the shared evidence drawer and selects its week in the picker', () => {
    render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
    fireEvent.click(cell(/^Wed Sep 9/));
    const request = lastRequest();
    expect(request.title).toBe('Wed Sep 9');
    expect(request.subtitle).toBe('Daily pipeline activity');
    expect(request.description).toBe('Applications first recorded in each stage on Wednesday, Sep 9, for Senior Software Engineer.');
    expect(request.sections.map(section => [section.label, section.rows.length, section.dateHeader, section.shape])).toEqual([['Recruiter screen', 9, 'Arrived', 'source']]);
    expect(request.sections[0].rows[0].at?.toISOString()).toBe(new Date('2026-09-09T12:00:00').toISOString());
    expect(screen.getByLabelText('Explore a week').textContent).toContain('Week of Sep 7');
  });

  it('selects the week of an empty day without opening an empty drawer', () => {
    render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
    fireEvent.click(cell(/^Tue Sep 1 /));
    expect(mockOpen).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Explore a week').textContent).toContain('Week of Aug 31');
  });

  it('marks days before the role opened as unknown rather than zero', () => {
    render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} openedAt={new Date('2026-09-02T09:00:00')} />);
    expect(screen.queryByRole('button', { name: /Mon Aug 31/ })).toBeNull();
    expect(screen.getByTitle('Mon Aug 31 · Before the role opened')).not.toBeNull();
    expect(cell(/^Wed Sep 2 /)).not.toBeNull();
  });

  it('names the day in a tooltip on hover and focus, and walks days with the arrow keys', () => {
    render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
    fireEvent.mouseEnter(cell(/^Wed Sep 9/));
    expect(screen.getByRole('tooltip').textContent).toBe('Wed Sep 9 · 9 events: 9 Recruiter screen');
    fireEvent.mouseLeave(cell(/^Wed Sep 9/));
    expect(screen.queryByRole('tooltip')).toBeNull();
    cell(/^Wed Sep 9/).focus();
    fireEvent.keyDown(cell(/^Wed Sep 9/), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(cell(/^Thu Sep 10/));
    fireEvent.keyDown(cell(/^Thu Sep 10/), { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(cell(/^Thu Sep 3/));
    expect(screen.getByRole('tooltip').textContent).toBe('Thu Sep 3 · No recorded activity');
  });

  it('sizes a day for a fingertip on a phone; how to open a day is behind the chart\'s ?', () => {
    render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
    // 28px squares below sm (16px was a quarter of a fingertip), 20px from sm, 28px from lg.
    const day = cell(/^Wed Sep 9/);
    expect(day.className).toContain('h-7 w-7');
    expect(day.className).toContain('sm:h-5 sm:w-5');
    // Screens say less: the caption keeps its figures; the how-to is in the help's fine print.
    expect(screen.queryByText(/a day for its candidates/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'About Weekly pipeline activity' }));
    fireEvent.click(screen.getByRole('button', { name: /How it's counted/ }));
    expect(screen.getByText(/^Click a week or a day, or pick one in Explore a week, to see the people\.$/)).toBeTruthy();
  });

  it('keeps the week picker as the keyboard path after the calendar, in a fixed column beside the Daily activity header', () => {
    render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
    const calendar = screen.getByRole('group', { name: 'Daily activity calendar' });
    const picker = screen.getByLabelText('Explore a week');
    expect(calendar.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('img', { name: /Less to more/ })).not.toBeNull();
    // The picker has its own fixed column on the header's row, so the week count
    // (8 or 12 squares wide) never moves it.
    const column = screen.getByText('Explore a week').parentElement!.parentElement!;
    expect(column.className).toContain('lg:col-start-2');
    expect(column.className).toContain('lg:row-start-1');
    expect(column.parentElement!.className).toContain('lg:grid-cols-[minmax(0,1fr)_16rem]');
  });
});

describe('candidate outcome series', () => {
  const outcomePeople = [
    // Declined an offer on Thu Sep 10; the source also stamps withdrawn_at on a decline.
    { candidate_id: 'declined', req_id: 'role', disposition: CandidateDisposition.Withdrawn, current_stage: 'OFFER', applied_at: new Date('2026-09-01T12:00:00'), offer_extended_at: new Date('2026-09-08T12:00:00'), offer_declined_at: new Date('2026-09-10T12:00:00'), withdrawn_at: new Date('2026-09-10T12:00:00') },
    // Withdrew on Thu Sep 3 (previous week), and again by event only on Fri Sep 11.
    { candidate_id: 'withdrew', req_id: 'role', disposition: CandidateDisposition.Withdrawn, current_stage: 'SCREEN', applied_at: new Date('2026-09-01T12:00:00'), withdrawn_at: new Date('2026-09-03T12:00:00') },
    { candidate_id: 'by-event', req_id: 'role', disposition: CandidateDisposition.Withdrawn, current_stage: 'SCREEN', applied_at: new Date('2026-09-01T12:00:00') },
    // The company said no: neither series.
    { candidate_id: 'rejected', req_id: 'role', disposition: CandidateDisposition.Rejected, current_stage: 'SCREEN', applied_at: new Date('2026-09-01T12:00:00'), rejected_at: new Date('2026-09-10T12:00:00'), offer_extended_at: new Date('2026-09-08T12:00:00'), offer_declined_at: new Date('2026-09-10T12:00:00'), withdrawn_at: new Date('2026-09-10T12:00:00') },
  ].map(item => ({ ...item, ats_candidate_id: item.candidate_id, name: 'Private name' }) as unknown as Candidate);
  const outcomeEvents = [{ event_id: 'w1', candidate_id: 'by-event', req_id: 'role', event_type: EventType.CANDIDATE_WITHDREW, to_stage: 'WITHDREW', event_at: new Date('2026-09-11T12:00:00'), metadata_json: null } as unknown as Event];
  const outcomeRow = buildOpenReqInventory([req], outcomePeople, outcomeEvents, DEFAULT_CONFIG, cutoff)[0];
  const outcomeEvidence = buildOpenReqPipelineEvidence([req], outcomePeople, outcomeEvents, DEFAULT_CONFIG, cutoff)(outcomeRow);
  const chips = () => within(screen.getByRole('group', { name: 'Visible role activity series' }));
  const cell = (name: RegExp) => within(screen.getByRole('group', { name: 'Daily activity calendar' })).getByRole('button', { name });

  it('adds Declined and Withdrew chips after Accepted, off by default, in the chip style', () => {
    render(<OpenReqActivityChart evidence={outcomeEvidence} cutoff={cutoff} />);
    const labels = Array.from(screen.getByRole('group', { name: 'Visible role activity series' }).querySelectorAll('button')).map(button => button.textContent);
    expect(labels.slice(-3)).toEqual(['Accepted', 'Declined', 'Withdrew']);
    for (const name of ['Declined', 'Withdrew']) expect(chips().getByRole('button', { name }).getAttribute('aria-pressed')).toBe('false');
    const declined = chips().getByRole('button', { name: 'Declined' });
    fireEvent.click(declined);
    expect(declined.getAttribute('aria-pressed')).toBe('true');
    expect(declined.className).toContain('bg-transparent');
    expect(declined.style.borderColor).toBe('#ef4444');
    fireEvent.click(declined);
    expect(declined.getAttribute('aria-pressed')).toBe('false');
  });

  it('counts a decline once, in the week it happened, and keeps it out of Withdrew', () => {
    render(<OpenReqActivityChart evidence={outcomeEvidence} cutoff={cutoff} />);
    fireEvent.click(chips().getByRole('button', { name: 'Declined' }));
    fireEvent.click(chips().getByRole('button', { name: 'Withdrew' }));
    fireEvent.click(screen.getByRole('button', { name: 'Chart point' }));
    const request = lastRequest();
    expect(request.title).toBe('Week of Sep 7');
    const sections = Object.fromEntries(request.sections.map(section => [section.label, section.rows.map(item => item.candidateId)]));
    expect(sections['Declined']).toEqual(['declined']);
    expect(sections['Withdrew']).toEqual(['by-event']);
    expect(request.sections.find(section => section.label === 'Declined')!.rows[0].at?.toISOString()).toBe(new Date('2026-09-10T12:00:00').toISOString());
    fireEvent.click(screen.getByLabelText('Explore a week'));
    fireEvent.click(screen.getByRole('option', { name: 'Week of Aug 31' }));
    expect(Object.fromEntries(lastRequest().sections.map(section => [section.label, section.rows.map(item => item.candidateId)]))).toMatchObject({ Withdrew: ['withdrew'] });
  });

  it('lists the outcome candidates when their day is opened, and counts nothing for a rejection', () => {
    render(<OpenReqActivityChart evidence={outcomeEvidence} cutoff={cutoff} />);
    fireEvent.click(chips().getByRole('button', { name: 'Declined' }));
    fireEvent.click(chips().getByRole('button', { name: 'Withdrew' }));
    fireEvent.click(cell(/^Thu Sep 10 · 1 event: 1 Declined$/));
    expect(lastRequest().sections.map(section => [section.label, section.rows.map(item => item.candidateId)])).toEqual([['Declined', ['declined']]]);
    fireEvent.click(cell(/^Fri Sep 11 · 1 event: 1 Withdrew$/));
    expect(lastRequest().sections.map(section => [section.label, section.rows.map(item => item.candidateId)])).toEqual([['Withdrew', ['by-event']]]);
    expect(screen.queryByRole('button', { name: /Rejected/ })).toBeNull();
  });

  it('explains both series behind the ? without calling them a rejection', () => {
    render(<OpenReqActivityChart evidence={outcomeEvidence} cutoff={cutoff} />);
    fireEvent.click(screen.getByRole('button', { name: 'About Weekly pipeline activity' }));
    expect(screen.getByText(/Declined: the candidate said no to an offer\. Withdrew: the candidate left before an offer\./)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /How it's counted/ }));
    expect(screen.getByText('A company rejection counts in neither Declined nor Withdrew.')).toBeTruthy();
    expect(chips().queryByRole('button', { name: /reject/i })).toBeNull();
  });
});
