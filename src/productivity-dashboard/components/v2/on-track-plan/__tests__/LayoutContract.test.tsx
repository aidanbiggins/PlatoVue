// Layout contract tests for On-Track Plan visual refresh
// Validates structural invariants: tile count, compact columns, recommendation placement, touch targets

import React from 'react';
import { render, screen } from '@testing-library/react';
import { PlanCardSummary } from '../PlanCardSummary';
import { PrimaryRecommendationCard } from '../PrimaryRecommendationCard';
import { HiringWaterfall, WaterfallStage } from '../../../../types/waterfallTypes';
import { Recommendation } from '../../../../types/onTrackPlanTypes';

// The table reads candidates from the store to open a row's evidence.
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { candidates: [], requisitions: [], users: [] } } }),
}));

// ── Fixtures ──

const makeStage = (overrides: Partial<WaterfallStage> = {}): WaterfallStage => ({
  stage: 'SCREEN',
  label: 'Screen',
  ownerLabel: 'Recruiter',
  volumeNeeded: 10,
  volumeCurrent: 7,
  volumeGap: 3,
  calendarWindow: {
    start: new Date('2026-03-01'),
    end: new Date('2026-03-10'),
    durationBusinessDays: 7,
  },
  effortTotalHours: 5,
  effortPerUnit: { hoursPerAction: 0.5, actionsNeeded: 10 },
  capacity: {
    availableHoursPerWeek: 20,
    requiredHoursPerWeek: 5,
    utilizationPercent: 25,
  },
  stageStatus: 'ok',
  ...overrides,
});

const makeWaterfall = (overrides: Partial<HiringWaterfall> = {}): HiringWaterfall => ({
  targetStartDate: new Date('2026-04-15'),
  overallStatus: 'on_track',
  confidence: 'high',
  bottleneck: null,
  stages: [
    makeStage({ stage: 'SCREEN', label: 'Screen' }),
    makeStage({ stage: 'HM_SCREEN', label: 'HM Screen' }),
    makeStage({ stage: 'ONSITE', label: 'Onsite' }),
    makeStage({ stage: 'OFFER', label: 'Offer' }),
  ],
  commitments: [
    {
      action: 'Schedule onsites',
      owner: { role: 'recruiter', id: 'r1', displayName: 'Jane Smith' },
      byDate: new Date('2026-03-10'),
      effortDescription: '2h',
      isBusinessAsk: false,
      stageStatus: 'ok',
      urgency: 'normal',
    },
    {
      action: 'Add interview slots',
      owner: { role: 'hm', id: 'hm1', displayName: 'Bob Jones' },
      byDate: new Date('2026-03-12'),
      effortDescription: '1h/week',
      isBusinessAsk: true,
      stageStatus: 'ok',
      urgency: 'normal',
    },
  ],
  resolutionOptions: [],
  computedAt: new Date('2026-02-20'),
  ...overrides,
});

const makeRecommendation = (overrides: Partial<Recommendation> = {}): Recommendation => ({
  action: 'Source 5 more candidates',
  why: 'Pipeline volume is below target for Screen stage',
  etaDeltaDaysP75: -7,
  etaDeltaDaysP50: -5,
  cost: 'low',
  timeToEffect: '1 week',
  confidence: 'medium',
  constraintType: 'pipeline-volume',
  ...overrides,
});

// ── Tests ──

describe('PlanCardSummary: unknown capacity is never graded green', () => {
  const ungraded = () => makeWaterfall({
    overallStatus: null,
    stages: [
      makeStage({
        stage: 'HM_SCREEN',
        label: 'HM Screen',
        stageStatus: 'unknown',
        capacity: { availableHoursPerWeek: null, requiredHoursPerWeek: 5, utilizationPercent: null },
      }),
    ],
  });

  function renderUngraded() {
    return render(
      <PlanCardSummary
        waterfall={ungraded()}
        infeasibleError={null}
        targetStartDate={new Date('2026-04-15')}
        reqTitle="Sr. Software Engineer"
        computedAt={new Date()}
      />,
    );
  }

  test('shows the dash instead of an On Track badge', () => {
    const { container } = renderUngraded();
    expect(container.textContent).not.toMatch(/On Track/);
    expect(container.textContent).toMatch(/—/);
  });

  test('states the reason on one line, naming the unmeasured stage', () => {
    const { container } = renderUngraded();
    expect(container.textContent).toMatch(/No status: weekly capacity is unknown for HM Screen\./);
  });

  test('does not claim there is no bottleneck', () => {
    const { container } = renderUngraded();
    expect(container.textContent).not.toMatch(/BottleneckNone/);
    expect(container.textContent).toMatch(/Bottleneck—/);
  });
});

describe('Layout contract: PlanCardSummary', () => {
  test('renders exactly 3 KPI tiles, with confidence as a header badge', () => {
    const waterfall = makeWaterfall();
    const { container } = render(
      <PlanCardSummary
        waterfall={waterfall}
        infeasibleError={null}
        targetStartDate={new Date('2026-04-15')}
        reqTitle="Sr. Software Engineer"
        computedAt={new Date()}
      />,
    );

    // KPI tiles are the shared KPICardV2 (a glass-panel each).
    const kpiTiles = container.querySelectorAll('.glass-panel');
    expect(kpiTiles).toHaveLength(3);

    // Verify expected labels are present (not "Status" which was removed)
    expect(screen.getByText('Bottleneck')).toBeTruthy();
    expect(screen.getByText('Effort left')).toBeTruthy();
    expect(screen.getByText('Open actions')).toBeTruthy();
    // Confidence describes the plan, so it sits beside the verdict, not in a tile.
    expect(screen.queryByText('Confidence')).toBeNull();
    expect(screen.getByText('High confidence')).toBeTruthy();
  });

  // The waterfall grades stage capacity, not the hire date: its badge says so,
  // and never prints a verdict word that could contradict the answer card.
  test('header shows the capacity read for on_track status', () => {
    const waterfall = makeWaterfall({ overallStatus: 'on_track' });
    render(
      <PlanCardSummary
        waterfall={waterfall}
        infeasibleError={null}
        targetStartDate={new Date('2026-04-15')}
        reqTitle="Sr. Software Engineer"
        computedAt={new Date()}
      />,
    );

    expect(screen.getByText('Capacity: OK')).toBeTruthy();
    expect(screen.queryByText('On track')).toBeNull();
  });

  test('header shows the capacity read for at_risk status', () => {
    const waterfall = makeWaterfall();
    waterfall.overallStatus = 'at_risk';
    render(
      <PlanCardSummary
        waterfall={waterfall}
        infeasibleError={null}
        targetStartDate={new Date('2026-04-15')}
        reqTitle="Sr. Software Engineer"
        computedAt={new Date()}
      />,
    );

    expect(screen.getByText('Capacity: tight')).toBeTruthy();
    expect(screen.queryByText('At risk')).toBeNull();
  });

  test('action cards render all commitments split by type', () => {
    const waterfall = makeWaterfall();
    render(
      <PlanCardSummary
        waterfall={waterfall}
        infeasibleError={null}
        targetStartDate={new Date('2026-04-15')}
        reqTitle="Sr. Software Engineer"
        computedAt={new Date()}
      />,
    );

    expect(screen.getByText('Recruiting actions')).toBeTruthy();
    expect(screen.getByText('Business asks')).toBeTruthy();
    expect(screen.getByText('Schedule onsites')).toBeTruthy();
    expect(screen.getByText('Add interview slots')).toBeTruthy();
  });
});

describe('Layout contract: PrimaryRecommendationCard effect line', () => {
  test('renders MetaPill badges (rounded-full pills) for cost, effect, confidence', () => {
    const rec = makeRecommendation();
    const { container } = render(
      <PrimaryRecommendationCard
        primary={rec}
        alternatives={[]}
        currentEtaP75={new Date('2026-05-01')}
      />,
    );

    // MetaPills use rounded-full class
    const pills = container.querySelectorAll('.rounded-full');
    expect(pills.length).toBeGreaterThanOrEqual(3); // Cost, Effect, Confidence
  });

  test('states the date the action moves the hire to, not a signed day count', () => {
    const rec = makeRecommendation({ etaDeltaDaysP75: -7 });
    render(
      <PrimaryRecommendationCard
        primary={rec}
        alternatives={[]}
        currentEtaP75={new Date('2026-05-01')}
      />,
    );

    const line = screen.getByTestId('rec-eta-line');
    // The line names its anchor: levers move the 75% confidence date, and
    // "projected" on this page means the median date.
    expect(line.textContent).toBe('75% confidence date May 1, 2026 \u2192 Apr 24, 2026, 7 days sooner');
    expect(line.textContent).not.toMatch(/ETA|projected/);
    expect(line.className).toContain('text-success');
  });

  test('without the current date an alternative still names the date it moves', () => {
    const rec = makeRecommendation({ etaDeltaDaysP75: -3 });
    render(<PrimaryRecommendationCard primary={rec} alternatives={[]} />);

    expect(screen.getByTestId('rec-eta-line').textContent)
      .toBe('Moves the 75% confidence date 3 days sooner');
  });

  test('a lever that pushes the date out reads later, in destructive colour', () => {
    const rec = makeRecommendation({ etaDeltaDaysP75: 5 });
    render(
      <PrimaryRecommendationCard
        primary={rec}
        alternatives={[]}
        currentEtaP75={new Date('2026-05-01')}
      />,
    );

    const line = screen.getByTestId('rec-eta-line');
    expect(line.textContent).toContain('5 days later');
    expect(line.className).toContain('text-destructive');
  });

  test('a lever with no date effect says so instead of printing "+0d"', () => {
    const rec = makeRecommendation({ etaDeltaDaysP75: 0, etaDeltaDaysP50: 0 });
    const { container } = render(
      <PrimaryRecommendationCard
        primary={rec}
        alternatives={[]}
        currentEtaP75={new Date('2026-05-01')}
      />,
    );

    expect(screen.getByTestId('rec-eta-line').textContent).toBe('Does not change the 75% confidence date');
    expect(container.textContent).not.toContain('+0d');
  });

  test('confidence chip reads as a word', () => {
    const rec = makeRecommendation({ confidence: 'medium' });
    const { container } = render(
      <PrimaryRecommendationCard primary={rec} alternatives={[]} />,
    );

    expect(container.textContent).toContain('Confidence: Medium');
  });

  test('lightbulb icon uses warning (amber) color', () => {
    const rec = makeRecommendation();
    const { container } = render(
      <PrimaryRecommendationCard
        primary={rec}
        alternatives={[]}
      />,
    );

    const lightbulb = container.querySelector('.text-warning');
    expect(lightbulb).toBeTruthy();
  });
});
