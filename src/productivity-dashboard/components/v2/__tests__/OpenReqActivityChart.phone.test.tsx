/**
 * The weekly activity chart on a phone: the window and Trend beside the
 * title and its ?, the stage chips in one row that swipes, the notes under the chart,
 * and the daily squares folded, each a full finger wide, with weeks as rows.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { OpenReqActivityChart } from '../OpenReqActivityChart';
import { buildOpenReqPipelineEvidence } from '../../../services/openReqPipelineEvidence';
import { buildOpenReqInventory } from '../../../services/openReqStatusService';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Requisition } from '../../../types/entities';

// The screen's width: a phone unless a test says otherwise.
let mockWidth = 390;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: (breakpoint = 768) => mockWidth < breakpoint, default: (breakpoint = 768) => mockWidth < breakpoint }));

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

beforeEach(() => { mockWidth = 390; mockReducedMotion = false; mockOpen.mockReset(); });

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

describe('the weekly activity chart on a phone', () => {
  it('puts the window and Trend beside the title, and every stage chip in one row that swipes', () => {
    render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
    const chips = screen.getByRole('group', { name: 'Visible role activity series' });
    const trend = screen.getByRole('button', { name: /^Trend (on|off)$/ });
    expect(following(trend, chips)).toBe(true);
    expect(chips.className).toContain('overflow-x-auto');
    expect(chips.className).not.toContain('flex-wrap');
    expect(within(chips).getByRole('button', { name: 'Recruiter screen' })).toBeTruthy();
    // The notes follow the chart.
    const chart = screen.getByRole('button', { name: 'Chart point' });
    expect(following(chart, screen.getByText('Current week is partial'))).toBe(true);
    // What the chart counts is behind the title's ?, not a line on screen.
    expect(screen.queryByText(/^Recorded arrivals, not current inventory/)).toBeNull();
    expect(screen.getByRole('button', { name: 'About Weekly pipeline activity' })).toBeTruthy();
  });

  it('says a series cap under the chart, so choosing a fifth series never pushes it down', () => {
    render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
    const chips = screen.getByRole('group', { name: 'Visible role activity series' });
    within(chips).getAllByRole('button').filter(chip => chip.getAttribute('aria-pressed') === 'false').forEach(chip => fireEvent.click(chip));
    const cap = screen.getByText(/^Showing the first \d+ of \d+ selected series/);
    expect(following(screen.getByRole('button', { name: 'Chart point' }), cap)).toBe(true);
  });

  it('folds the daily squares; opened, each week is a row of seven full-size days', () => {
    render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
    expect(screen.queryByRole('group', { name: 'Daily activity calendar' })).toBeNull();
    // Explore a week stays outside the fold.
    expect(screen.getByLabelText('Explore a week').textContent).toContain('Select a week');
    const fold = screen.getByRole('button', { name: 'Daily activity · 9 recorded arrivals' });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(fold);
    const calendar = screen.getByRole('group', { name: 'Daily activity calendar' });
    expect(screen.getByText('Busiest day 9')).toBeTruthy();
    const day = within(calendar).getByRole('button', { name: /^Wed Sep 9/ });
    expect(day.className).toContain('h-11 w-full');
    expect(day.parentElement?.className).toContain('grid-cols-7');
    // Left and right walk the days, up and down the weeks.
    day.focus();
    fireEvent.keyDown(day, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(within(calendar).getByRole('button', { name: /^Thu Sep 10/ }));
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(within(calendar).getByRole('button', { name: /^Thu Sep 3/ }));
    // Every day still opens its rows.
    fireEvent.click(within(calendar).getByRole('button', { name: /^Wed Sep 9/ }));
    expect(mockOpen.mock.calls[mockOpen.mock.calls.length - 1][0].title).toBe('Wed Sep 9');
  });

  it('keeps the wide chart from 768px up', () => {
    mockWidth = 1024;
    render(<OpenReqActivityChart evidence={evidence} cutoff={cutoff} />);
    expect(screen.getByRole('group', { name: 'Daily activity calendar' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Daily activity ·/ })).toBeNull();
    const chips = screen.getByRole('group', { name: 'Visible role activity series' });
    expect(chips.className).toContain('flex-wrap');
  });
});

// A phone draws at most four series. A week or a day opens the series the
// chart draws, never one the cap left off it, so the drawer's sections are
// the lines on screen.
describe('the drawers follow the series the chart draws', () => {
  // A tenth application withdrew on Sep 9, the day the other nine reached Recruiter screen.
  const withdrew = { candidate_id: 'gh-app-200', ats_candidate_id: '600', name: 'Private name', req_id: 'role', disposition: CandidateDisposition.Withdrawn, current_stage: 'SCREEN', applied_at: new Date('2026-09-01T12:00:00'), withdrawn_at: new Date('2026-09-09T15:00:00'), stage_timestamps: { screen_at: new Date('2026-09-09T12:00:00') } } as unknown as Candidate;
  const everyone = [...people, withdrew];
  const capRow = buildOpenReqInventory([req], everyone, [], DEFAULT_CONFIG, cutoff)[0];
  const capEvidence = buildOpenReqPipelineEvidence([req], everyone, [], DEFAULT_CONFIG, cutoff)(capRow);
  const lastRequest = () => mockOpen.mock.calls[mockOpen.mock.calls.length - 1][0] as { sections: { label: string; rows: unknown[] }[] };
  const selectAll = () => {
    const chips = within(screen.getByRole('group', { name: 'Visible role activity series' }));
    for (const chip of chips.getAllByRole('button')) if (chip.getAttribute('aria-pressed') !== 'true') fireEvent.click(chip);
  };
  const drawnLabels = () => Array.from(document.querySelectorAll('[data-series]')).map(element => element.textContent);

  it('has Withdrew arrivals in the week, selected but past the cap', () => {
    expect(capEvidence.withdrew?.length).toBe(1);
    render(<OpenReqActivityChart evidence={capEvidence} cutoff={cutoff} />);
    selectAll();
    expect(drawnLabels()).toHaveLength(4);
    expect(drawnLabels()).not.toContain('Withdrew');
    expect(screen.getByText(/^Showing the first 4 of \d+ selected series/)).toBeTruthy();
  });

  it('opens a week with only the drawn series', () => {
    render(<OpenReqActivityChart evidence={capEvidence} cutoff={cutoff} />);
    selectAll();
    fireEvent.click(screen.getByRole('button', { name: 'Chart point' }));
    const labels = lastRequest().sections.map(section => section.label);
    expect(labels).toEqual(['Recruiter screen']);
    expect(labels.every(label => drawnLabels().includes(label))).toBe(true);
  });

  it('opens a day with the same series the week does', () => {
    render(<OpenReqActivityChart evidence={capEvidence} cutoff={cutoff} />);
    selectAll();
    fireEvent.click(screen.getByText(/^Daily activity · /));
    fireEvent.click(within(screen.getByRole('group', { name: 'Daily activity calendar' })).getByRole('button', { name: /^Wed Sep 9/ }));
    expect(lastRequest().sections.map(section => [section.label, section.rows.length])).toEqual([['Recruiter screen', 10]]);
  });
});

