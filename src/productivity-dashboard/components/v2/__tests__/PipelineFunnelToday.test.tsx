/**
 * The funnel's second view: the pipeline as it stands today, with the hires
 * the live candidates should become, parked ones set aside and every row
 * opening its people.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { PipelineFunnelV2 } from '../PipelineFunnelV2';
import { CanonicalStage } from '../../../types/entities';
import type { RunwayTodayStage } from '../../../services/hiringRunwayService';

const row = (stage: CanonicalStage, active: number, parked: number, rate: number | null, unknownAge = 0): RunwayTodayStage => {
  const live = active - parked - unknownAge;
  return {
    stage, active, inFlight: live, parked, unknownAge,
    candidateIds: Array.from({ length: live }, (_, i) => `${stage}-${i}`),
    parkedCandidateIds: Array.from({ length: parked }, (_, i) => `${stage}-parked-${i}`),
    hireRate: rate, expectedHires: rate === null ? null : live * rate,
  };
};

const today: RunwayTodayStage[] = [
  row(CanonicalStage.APPLIED, 2234, 1800, null),
  row(CanonicalStage.SCREEN, 589, 187, 0.05),
  row(CanonicalStage.HM_SCREEN, 243, 60, 0.11),
  row(CanonicalStage.ONSITE, 109, 26, 0.26),
  row(CanonicalStage.FINAL, 0, 0, 0.76),
  row(CanonicalStage.OFFER, 433, 392, 0.82, 3),
];

const cohortStages = [
  { name: 'Applied', count: 24067, conversionRate: 15 },
  { name: 'Screen', count: 3492, conversionRate: 47 },
];

beforeEach(() => { localStorage.clear(); });

it('keeps the cohort funnel as the default and offers Today beside it', () => {
  render(<PipelineFunnelV2 stages={cohortStages} today={today} />);
  expect(screen.getAllByText('24,067').length).toBeGreaterThan(0);
  expect(screen.queryByTestId('funnel-today')).toBeNull();
  const view = screen.getByRole('group', { name: 'Funnel view' });
  expect(within(view).getAllByRole('button').map(b => b.textContent)).toEqual(['Cohort', 'Today']);
  // The totals under it read in sentence case; the last is "of them": the funnel's own applicants.
  expect(screen.getByText('Total applied')).toBeTruthy();
  expect(screen.getByText('Of them, reached screen')).toBeTruthy();
  expect(screen.getByText('Overall conversion')).toBeTruthy();
});

it('keeps an acronym stage name as it is in the totals', () => {
  render(<PipelineFunnelV2 stages={[{ name: 'HM Screen', count: 40, conversionRate: 50 }, { name: 'Hired', count: 4, conversionRate: 0 }]} />);
  expect(screen.getByText('Total HM Screen')).toBeTruthy();
  expect(screen.getByText('Of them, hired')).toBeTruthy();
});

it('shows who is at each stage today, the hires they should become, and what was set aside', () => {
  const onTodayStageClick = jest.fn();
  render(<PipelineFunnelV2 stages={cohortStages} today={today} onTodayStageClick={onTodayStageClick} />);
  fireEvent.click(within(screen.getByRole('group', { name: 'Funnel view' })).getByRole('button', { name: 'Today' }));
  const panel = screen.getByTestId('funnel-today');
  expect(within(panel).getByRole('button', { name: 'View 433 candidates at Offer today' })).toBeTruthy();
  // 38 live at Offer × 82% ≈ 31.2; Applied has no rate and says so with a dash.
  expect(within(panel).getByText('≈31.2 hires')).toBeTruthy();
  // Said once, in the footer, not under every bar.
  expect(within(panel).getByText('392 parked · 3 undated')).toBeTruthy();
  // What parked means, and where the rates come from, is in the section's "?", not under the totals.
  expect(within(panel).queryByText(/Parked means 30\+ days in the stage/)).toBeNull();
  // An empty stage (Final) is not drawn.
  expect(within(panel).queryByText('Final')).toBeNull();
  // Totals: live candidates counted, hires expected, parked or undated.
  expect(within(panel).getByText('Live candidates counted').previousSibling?.textContent).toBe('1,140');
  expect(within(panel).getByText('Parked or undated, not counted').previousSibling?.textContent).toBe('2,468');
  fireEvent.click(within(panel).getByRole('button', { name: 'View 433 candidates at Offer today' }));
  expect(onTodayStageClick).toHaveBeenCalledWith(expect.objectContaining({ stage: CanonicalStage.OFFER, inFlight: 38 }));
  // The choice is remembered for next time.
  expect(localStorage.getItem('platovue.funnelView')).toBe('today');
});

it('switches Today between counts and each stage\'s share of everyone at a stage, and a bar still opens its people', () => {
  const onTodayStageClick = jest.fn();
  render(<PipelineFunnelV2 stages={cohortStages} today={today} onTodayStageClick={onTodayStageClick} />);
  // On Cohort ("reached at least", not a mix) the switch is hidden but holds its place, so the Cohort/Today flip never moves the controls.
  expect(screen.queryByRole('group', { name: "Show today's pipeline as" })).toBeNull();
  const held = screen.getByRole('group', { name: "Show today's pipeline as", hidden: true });
  expect(held.closest('.invisible')).not.toBeNull();
  fireEvent.click(within(screen.getByRole('group', { name: 'Funnel view' })).getByRole('button', { name: 'Today' }));
  const shareSwitch = screen.getByRole('group', { name: "Show today's pipeline as" });
  expect(within(shareSwitch).getByRole('button', { name: '#' }).getAttribute('aria-pressed')).toBe('true');
  const panel = screen.getByTestId('funnel-today');
  fireEvent.click(within(shareSwitch).getByRole('button', { name: '%' }));
  // 433 of 3,608 active (2,234 + 589 + 243 + 109 + 433): 12%; the label carries both.
  const offer = within(panel).getByRole('button', { name: 'View 433 of 3,608 candidates at Offer today, 12%' });
  expect(within(panel).getByText('62%')).toBeTruthy();
  expect(within(panel).queryByText('2,234')).toBeNull();
  // The footer keeps its counts.
  expect(within(panel).getByText('Live candidates counted').previousSibling?.textContent).toBe('1,140');
  fireEvent.click(offer);
  expect(onTodayStageClick).toHaveBeenCalledWith(expect.objectContaining({ stage: CanonicalStage.OFFER, active: 433 }));
});

describe('the funnel\'s help', () => {
  // The "?" opens on a tap where the screen cannot hover; Radix needs these in jsdom.
  const originalMatchMedia = window.matchMedia;
  const originalResizeObserver = (global as unknown as { ResizeObserver?: unknown }).ResizeObserver;
  beforeAll(() => {
    (global as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    window.matchMedia = ((query: string) => ({
      matches: query === '(hover: none)', media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  });
  afterAll(() => {
    window.matchMedia = originalMatchMedia;
    (global as unknown as { ResizeObserver?: unknown }).ResizeObserver = originalResizeObserver;
  });

  it('says what parked means and where the Today rates come from', () => {
    render(<PipelineFunnelV2 stages={cohortStages} today={today} />);
    fireEvent.click(screen.getByRole('button', { name: 'About Pipeline funnel' }));
    expect(screen.getByText(/parked means 30\+ days in the stage; parked and undated candidates are not counted toward hires/)).toBeTruthy();
    expect(screen.getByText(/Applied has no rate/)).toBeTruthy();
  });
});

it('has no Today view to offer until the runway has been measured', () => {
  render(<PipelineFunnelV2 stages={cohortStages} today={null} />);
  expect(screen.queryByRole('group', { name: 'Funnel view' })).toBeNull();
});
