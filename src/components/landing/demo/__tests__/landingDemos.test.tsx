/**
 * Each demo is the app's own screen on the example data: render it with the
 * day pinned, click the number the page points at, and the shared evidence
 * drawer opens with that many rows, named people, and no way out to a page
 * behind sign-in (the role page, Greenhouse).
 */
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DemoTodayContext } from '../LandingDemoProvider';
import { demoModel } from '../demoModel';
import OpenReqsDemo from '../OpenReqsDemo';
import InterviewsDemo from '../InterviewsDemo';
import RolePageDemo from '../RolePageDemo';
import HiresStartsDemo from '../HiresStartsDemo';
import LeaderDemo from '../LeaderDemo';
import * as names from '../../../../productivity-dashboard/services/candidateNamesService';

jest.mock('../../../../productivity-dashboard/services/candidateNamesService', () => ({
  ...jest.requireActual('../../../../productivity-dashboard/services/candidateNamesService'),
  resolveCandidateNames: jest.fn(),
}));

// The app's provider module comes along with useDashboard; its workers need a
// bundler. The demos read the context object it fills, so the read is the same.
jest.mock('../../../../productivity-dashboard/hooks/useDashboardContext', () => {
  const { useContext } = jest.requireActual('react');
  const { DashboardContext } = jest.requireActual('../../../../productivity-dashboard/hooks/dashboardContextObject');
  const { AiContext } = jest.requireActual('../../../../productivity-dashboard/contexts/AiContext');
  return { useDashboard: () => ({ ...useContext(DashboardContext), ...useContext(AiContext) }) };
});

const TODAY = new Date(2026, 9, 8, 16, 40);

beforeEach(() => {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: false, media: query, addEventListener: jest.fn(), removeEventListener: jest.fn(), addListener: jest.fn(), removeListener: jest.fn(),
  }));
  HTMLElement.prototype.scrollIntoView = jest.fn();
  if (!(window as unknown as { ResizeObserver?: unknown }).ResizeObserver) {
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  }
});

function show(Demo: React.ComponentType) {
  return render(
    <MemoryRouter>
      <DemoTodayContext.Provider value={TODAY}><Demo /></DemoTodayContext.Provider>
    </MemoryRouter>,
  );
}

/** The open drawer, its row count, and checks that apply to every one. */
function drawer() {
  const dialog = screen.getAllByRole('dialog').pop() as HTMLElement;
  const rows = dialog.querySelectorAll('tbody tr');
  const text = dialog.textContent ?? '';
  expect(text).not.toMatch(/Person_|Candidate \d/);
  // In-drawer jumps (#section) stay; nothing leads off the page.
  expect(within(dialog).queryAllByRole('link').map(link => link.getAttribute('href')).filter(href => !href?.startsWith('#'))).toEqual([]);
  expect(within(dialog).queryByRole('button', { name: 'Open the role page' })).toBeNull();
  return { dialog, rows: rows.length, text };
}

const model = demoModel(TODAY);
const someName = (text: string) => [...model.candidateNames.values()].some(name => text.includes(name));

it('Open req status: a stage box opens the people waiting in it', () => {
  show(OpenReqsDemo);
  const box = screen.getAllByRole('button', { name: /^Recruiter screen: 8 /i })[0];
  fireEvent.click(box);
  const { rows, text } = drawer();
  expect(rows).toBe(8);
  expect(someName(text)).toBe(true);
});

it('Interview calendar: Scorecards overdue opens that many interviews', () => {
  show(InterviewsDemo);
  const chip = screen.getByRole('button', { name: /Scorecards overdue/ });
  const n = Number(chip.textContent!.replace(/\D+/g, ''));
  expect(n).toBeGreaterThanOrEqual(5);
  expect(n).toBeLessThanOrEqual(10);
  fireEvent.click(chip);
  const { rows, text } = drawer();
  expect(rows).toBe(n);
  expect(someName(text)).toBe(true);
});

it('Role page: an interview row opens that sitting, with names', () => {
  const spy = names.resolveCandidateNames as jest.Mock;
  show(RolePageDemo);
  const table = screen.getByRole('table', { name: /Interviews for this role/ });
  const candidateRow = within(table).getAllByRole('row')[1];
  fireEvent.click(candidateRow);
  const interviewRow = within(table).getAllByRole('row')[2];
  fireEvent.click(interviewRow);
  const dialog = screen.getAllByRole('dialog').pop() as HTMLElement;
  expect(dialog.textContent).not.toMatch(/Person_|Candidate \d/);
  expect(someName(dialog.textContent ?? '')).toBe(true);
  expect(spy).not.toHaveBeenCalled();
});

it('Role page: the pipeline at a glance shows each visible stage\'s rate to the next, and each opens its rows', () => {
  show(RolePageDemo);
  const section = screen.getByRole('region', { name: 'Pipeline at a glance' });
  const role = model.role();
  const visible = role.evidence.stages.filter(stage => !role.evidence.visibleStageKeys || role.evidence.visibleStageKeys.includes(stage.key));
  // One rate line per visible stage, to the next visible stage (the last to an accepted offer).
  const lines = within(section).getAllByRole('button', { name: / to .*(moved on|no rate on this role yet)\. See who$/ });
  expect(lines).toHaveLength(visible.length);
  visible.forEach((stage, index) => {
    const next = visible[index + 1]?.label ?? 'Accepted';
    expect(lines[index].getAttribute('aria-label')).toMatch(new RegExp(`^${stage.label} to ${next}:`));
  });
  const measured = lines.find(line => /moved on/.test(line.getAttribute('aria-label') ?? ''))!;
  const rate = measured.getAttribute('aria-label')!.match(/: (\S+) moved on/)![1];
  fireEvent.click(measured);
  let open = drawer();
  expect(open.dialog.textContent).toContain(rate);
  expect(open.rows).toBeGreaterThan(0);
  act(() => { fireEvent.keyDown(open.dialog, { key: 'Escape' }); });
  // A cell opens who is in that stage; its full stage details open who is waiting there.
  const interview = visible.find(stage => stage.current.length > 0)!;
  fireEvent.click(within(section).getByRole('button', { name: new RegExp(`^${interview.label}: ${interview.current.length} current`) }));
  open = drawer();
  expect(open.rows).toBe(interview.current.length);
  fireEvent.click(within(open.dialog).getByRole('button', { name: 'View full stage details' }));
  open = drawer();
  expect(open.text).toContain(`${interview.label} · ${interview.current.length} waiting`);
  expect(open.rows).toBe(interview.current.length);
  expect(someName(open.text)).toBe(true);
});

it('Starts: the pending starts are listed by name, role and date, each opening its row', () => {
  show(HiresStartsDemo);
  const { starts } = model.hires();
  const list = screen.getByRole('list', { name: 'Pending starts, soonest first' });
  const lines = within(list).getAllByRole('button');
  expect(lines).toHaveLength(starts.pending.count);
  expect(someName(list.textContent ?? '')).toBe(true);
  fireEvent.click(lines[0]);
  const { rows, text } = drawer();
  expect(rows).toBe(1);
  expect(text).toContain('Pending start');
});

it('Hires: the total opens that many hires, and Pending starts its accepted offers', () => {
  show(HiresStartsDemo);
  const { outcomes, starts } = model.hires();
  const total = screen.getByTestId('hires-headline');
  expect(total.textContent).toBe(String(outcomes.total));
  fireEvent.click(total);
  let open = drawer();
  expect(open.rows).toBe(outcomes.total);
  expect(outcomes.total).toBeGreaterThanOrEqual(5);
  expect(outcomes.total).toBeLessThanOrEqual(15);
  act(() => { fireEvent.keyDown(open.dialog, { key: 'Escape' }); });
  const pending = screen.getByTestId('starts-pending');
  expect(pending.textContent).toContain(String(starts.pending.count));
  fireEvent.click(pending);
  open = drawer();
  expect(open.rows).toBe(starts.pending.count);
  expect(starts.pending.count).toBeGreaterThanOrEqual(4);
  expect(starts.pending.count).toBeLessThanOrEqual(9);
});

it('Leader view: Open roles opens the roles, and recruiters appear by name', () => {
  show(LeaderDemo);
  const pack = model.leader();
  for (const recruiter of ['Maya Chen', 'Jordan Ellis', 'Priya Raman', 'Marcus Webb']) expect(screen.getAllByText(recruiter).length).toBeGreaterThan(0);
  const tile = screen.getAllByRole('button', { name: /Open roles/ }).find(button => !/More info/.test(button.getAttribute('aria-label') ?? ''))!;
  expect(tile.closest('div')!.parentElement!.textContent).toContain(String(pack.summary.openRoles));
  fireEvent.click(tile);
  const dialog = screen.getAllByRole('dialog').pop() as HTMLElement;
  for (const title of ['Senior Backend Engineer', 'Product Designer', 'Account Executive', 'Data Analyst', 'Customer Success Manager', 'Engineering Manager']) expect(dialog.textContent).toContain(title);
  expect(dialog.textContent).not.toMatch(/Person_/);
  expect(within(dialog).queryAllByRole('link').map(link => link.getAttribute('href')).filter(href => !href?.startsWith('#'))).toEqual([]);
});

it('Open req status: To fill opens the role\'s openings, never the people still being considered', () => {
  show(OpenReqsDemo);
  fireEvent.click(screen.getAllByRole('button', { name: /^Opening evidence for / })[0]);
  const dialog = screen.getAllByRole('dialog').pop() as HTMLElement;
  expect(dialog.textContent).toMatch(/Openings/);
  expect(dialog.textContent).toMatch(/Opening 1/);
  expect(dialog.textContent).not.toMatch(/still being considered/);
});

it('shows the screens without their method notes', () => {
  for (const Demo of [OpenReqsDemo, RolePageDemo, HiresStartsDemo, LeaderDemo]) {
    const { container, unmount } = show(Demo);
    const text = container.textContent ?? '';
    for (const note of [/No delay flagged/, /Reported age/, /Recorded arrivals/, /How this chart is counted/, /History complete/, /does not record who actually showed up/, /Possible feeder relationships/, /Each bar is its own stage/, /≈/]) {
      expect([Demo.name, String(note), note.test(text)]).toEqual([Demo.name, String(note), false]);
    }
    unmount();
  }
});

it('Leader view: its drawer carries the one Example data label', () => {
  show(LeaderDemo);
  const tile = screen.getAllByRole('button', { name: /Open roles/ }).find(button => !/More info/.test(button.getAttribute('aria-label') ?? ''))!;
  fireEvent.click(tile);
  const dialog = screen.getAllByRole('dialog').pop() as HTMLElement;
  expect(dialog.textContent).toContain('Example data');
  expect(dialog.textContent).not.toContain('Leader view');
});
