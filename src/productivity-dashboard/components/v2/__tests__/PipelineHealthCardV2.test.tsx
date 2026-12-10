// The Pipeline Health card must never turn an unknown fill time into a number
// or a verdict. The service used to hand it `median(...) || 0`, so a window
// with no measurable hire rendered "0d" and — because 0 grades better than any
// target — an AHEAD badge off zero evidence.

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { PipelineHealthCardV2, pipelineHealthSummaryLine, scoreLossLine } from '../PipelineHealthCardV2';
import { usePipelineHealthEvidence } from '../pipelineHealthEvidence';
import { NA } from '../format';
import { CanonicalStage } from '../../../types/entities';
import type { PipelineHealthSummary, StagePerformance } from '../../../types/pipelineTypes';

// The evidence hook reads the dashboard store, which needs its provider; the
// card only needs the three openers. Bare jest.fn() here, re-established in
// beforeEach (CRA's resetMocks clears implementations between tests).
jest.mock('../pipelineHealthEvidence', () => ({ usePipelineHealthEvidence: jest.fn() }));
// The card borrows the inline evidence-button classes from dwellEvidence, which
// imports the dashboard context (and through it the worker loaders).
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
const openDuration = jest.fn();
const openPassRate = jest.fn();
const openTTF = jest.fn();
beforeEach(() => {
  (usePipelineHealthEvidence as jest.Mock).mockReturnValue({ openDuration, openPassRate, openTTF });
});

function ungradedStage(stage: CanonicalStage): StagePerformance {
  return {
    stage,
    stageName: stage,
    targetDays: 3,
    maxDays: 7,
    actualMedianDays: null,
    actualP25Days: null,
    actualP75Days: null,
    durationVariance: null,
    durationStatus: 'no-data',
    durationSampleSize: 0,
    targetPassRate: 0.5,
    minPassRate: 0.3,
    actualPassRate: null,
    passRateVariance: null,
    passRateStatus: 'no-data',
    passRateSampleSize: 0,
    candidatesEntered: 0,
    candidatesPassed: 0,
    candidatesRejected: 0,
    candidatesWithdrawn: 0,
    insights: [],
    primaryBlocker: null,
  };
}

function summary(overrides: Partial<PipelineHealthSummary> = {}): PipelineHealthSummary {
  return {
    overallStatus: 'no-data',
    healthScore: null,
    targetTTF: 45,
    actualMedianTTF: null,
    ttfVariance: null,
    ttfStatus: 'no-data',
    stagePerformance: [ungradedStage(CanonicalStage.SCREEN)],
    stagesAhead: 0,
    stagesOnTrack: 0,
    stagesBehind: 0,
    stagesCritical: 0,
    topInsights: [],
    periodStart: new Date('2024-01-01'),
    periodEnd: new Date('2024-12-31'),
    sampleSize: 0,
    ...overrides,
  };
}

describe('PipelineHealthCardV2 — unmeasurable time to fill', () => {
  test('renders the dash for a null fill time, never 0d', () => {
    const { container } = render(
      <PipelineHealthCardV2 healthSummary={summary()} onConfigureClick={() => {}} />
    );

    expect(container.textContent).not.toContain('0d');
    // The fill time is its own labelled reading: the dash beside its target.
    expect(container.textContent).toContain(`Median time to fill${NA}target ≤45d`);
  });

  test('claims no verdict: No data, not Ahead, and a dash for the score', () => {
    render(<PipelineHealthCardV2 healthSummary={summary()} onConfigureClick={() => {}} />);

    expect(screen.getByText('No data')).toBeTruthy();
    expect(screen.queryByText('Ahead')).toBeNull();
    expect(screen.queryByText('On track')).toBeNull();
    // Nothing measured is not "0 stages over target".
    expect(screen.getByText('Stages slower than target')).toBeTruthy();
    expect(screen.queryByText(/of \d+ measured/)).toBeNull();

    // The score sits in the same line as the badge; a null score is the dash.
    const score = screen.getAllByText(NA).find(el => el.className.includes('text-3xl'));
    expect(score).toBeDefined();
  });

  test('a null fill time is not painted with a status colour', () => {
    const { container } = render(
      <PipelineHealthCardV2 healthSummary={summary()} onConfigureClick={() => {}} />
    );

    expect(container.innerHTML).not.toContain('text-success');
    expect(container.innerHTML).not.toContain('text-warning');
    expect(container.innerHTML).not.toContain('text-destructive');
  });

  test('still renders a measured fill time and its verdict', () => {
    render(
      <PipelineHealthCardV2
        healthSummary={summary({
          actualMedianTTF: 52,
          ttfVariance: 7,
          ttfStatus: 'behind',
          healthScore: 71,
          overallStatus: 'on-track',
          sampleSize: 12,
        })}
        onConfigureClick={() => {}}
      />
    );

    expect(screen.getByText('52d')).toBeTruthy();
    expect(screen.getByText('71')).toBeTruthy();
    expect(screen.getByText('On track')).toBeTruthy();
    // The number is named: a score, not a bare 71.
    expect(screen.getByText('Health score')).toBeTruthy();
  });

  test('counts the stages whose median days run over their target, out of those measured', () => {
    const measured = (stage: CanonicalStage, days: number | null, target: number): StagePerformance => ({
      ...ungradedStage(stage), actualMedianDays: days, targetDays: target, durationStatus: days === null ? 'no-data' : days > target ? 'critical' : 'ahead',
    });
    const { container } = render(
      <PipelineHealthCardV2
        healthSummary={summary({
          healthScore: 64,
          overallStatus: 'on-track',
          stagePerformance: [
            measured(CanonicalStage.SCREEN, 40, 3),
            measured(CanonicalStage.HM_SCREEN, 4, 5),
            measured(CanonicalStage.ONSITE, null, 5),
          ],
        })}
        onConfigureClick={() => {}}
      />
    );

    expect(container.textContent).toContain('Stages slower than target1of 2 measured');
    expect(container.textContent).toContain('40d · target ≤3d');
    expect(container.textContent).not.toContain('near target)');
  });

  test('says when a stage counted as over target is still near target, and names the four states', () => {
    const stage = (s: CanonicalStage, days: number, target: number, status: StagePerformance['durationStatus']): StagePerformance => ({
      ...ungradedStage(s), actualMedianDays: days, targetDays: target, durationStatus: status,
    });
    const { container } = render(
      <PipelineHealthCardV2
        healthSummary={summary({
          healthScore: 96,
          overallStatus: 'ahead',
          stagePerformance: [
            stage(CanonicalStage.SCREEN, 2, 3, 'ahead'),
            // Over its 5d target, inside the tolerance: blue, and counted.
            stage(CanonicalStage.HM_SCREEN, 6, 5, 'on-track'),
            stage(CanonicalStage.ONSITE, 4, 5, 'ahead'),
            stage(CanonicalStage.OFFER, 9, 5, 'behind'),
          ],
        })}
        onConfigureClick={() => {}}
      />
    );
    expect(container.textContent).toContain('Stages slower than target2of 4 measured');
    // No colour name in the copy: the state is named, the legend carries the colour.
    expect(container.textContent).toContain('incl. 1 near target');
    expect(container.textContent).not.toContain('(blue)');
    const legend = screen.getByRole('list', { name: 'Stage status colours' });
    // The same four words the Command Center funnel uses.
    expect(Array.from(legend.querySelectorAll('li')).map(li => li.textContent)).toEqual(['Meets target', 'Near target', 'Behind', 'Critical']);
  });

  test('prints the median time to fill in whole days, as the Overview tile and Command Center do', () => {
    render(
      <PipelineHealthCardV2
        healthSummary={summary({ actualMedianTTF: 43.5, ttfStatus: 'ahead', healthScore: 90, overallStatus: 'ahead' })}
        onConfigureClick={() => {}}
      />
    );
    expect(screen.getByText('44d')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Median time to fill 44 days against a 45 day target/ })).toBeTruthy();
  });

  test('folds to one line for a phone: the score, its verdict and the stages slower than target', () => {
    const stage = (s: CanonicalStage, days: number | null, target: number): StagePerformance => ({
      ...ungradedStage(s), actualMedianDays: days, targetDays: target, durationStatus: days === null ? 'no-data' : 'ahead',
    });
    expect(pipelineHealthSummaryLine(summary({
      healthScore: 96, overallStatus: 'ahead',
      stagePerformance: [stage(CanonicalStage.SCREEN, 6, 3), stage(CanonicalStage.HM_SCREEN, 4, 5), stage(CanonicalStage.ONSITE, null, 5)],
    }))).toBe('Score 96 · Ahead · 1 of 2 stages slower than target');
    // A stage over its target but graded On track is named as near target.
    expect(pipelineHealthSummaryLine(summary({
      healthScore: 96, overallStatus: 'ahead',
      stagePerformance: [
        { ...stage(CanonicalStage.SCREEN, 6, 3), durationStatus: 'on-track' },
        { ...stage(CanonicalStage.HM_SCREEN, 9, 5), durationStatus: 'behind' },
        stage(CanonicalStage.ONSITE, 4, 5),
      ],
    }))).toBe('Score 96 · Ahead · 2 of 3 stages slower than target (1 near target)');
    expect(pipelineHealthSummaryLine(summary())).toBe('No score');
  });
});

describe('PipelineHealthCardV2 — every number opens its rows', () => {
  const graded = (): StagePerformance => ({
    ...ungradedStage(CanonicalStage.SCREEN),
    stageName: 'Screen',
    actualMedianDays: 6,
    durationStatus: 'behind',
    durationSampleSize: 2,
    actualPassRate: 0.4,
    passRateStatus: 'behind',
    candidatesEntered: 5,
    candidatesPassed: 2,
  });

  test('clicking a median opens its stays; a pass rate opens its candidates', () => {
    const stage = graded();
    render(<PipelineHealthCardV2 healthSummary={summary({ stagePerformance: [stage] })} onConfigureClick={() => {}} />);

    fireEvent.click(screen.getByRole('button', { name: /Screen median 6 days against a 3 day target/ }));
    expect(openDuration).toHaveBeenCalledWith(stage);

    fireEvent.click(screen.getByRole('button', { name: /Screen pass rate 40% against a 50% target/ }));
    expect(openPassRate).toHaveBeenCalledWith(stage);
  });

  test('a measured time to fill opens its hires', () => {
    render(<PipelineHealthCardV2 healthSummary={summary({ actualMedianTTF: 52, ttfStatus: 'behind' })} onConfigureClick={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Median time to fill 52 days/ }));
    expect(openTTF).toHaveBeenCalled();
  });

  test('an unknown value is plain text, not a button', () => {
    render(<PipelineHealthCardV2 healthSummary={summary()} onConfigureClick={() => {}} />);
    // Only the panel's "?", the configure button and the score's help tip:
    // the dashes for median days, pass rate and TTF open nothing.
    const labels = screen.getAllByRole('button').map(b => b.getAttribute('aria-label')).sort();
    expect(labels).toEqual(['About Pipeline health', 'Configure pipeline targets', 'How the health score is worked out']);
    for (const dash of screen.getAllByText(NA)) expect(dash.tagName).not.toBe('BUTTON');
  });
});

describe('PipelineHealthCardV2 — where the score points went', () => {
  const slowStage = (): StagePerformance => ({
    ...ungradedStage(CanonicalStage.SCREEN),
    actualMedianDays: 30,
    durationStatus: 'critical',
    actualPassRate: 0.6,
    passRateStatus: 'ahead',
  });

  test('names the signal on target and the points lost to the one that is not', () => {
    const s = summary({
      healthScore: 65,
      overallStatus: 'on-track',
      scoreLoss: { ttf: 0, durations: 24.4, passRates: 0 },
      actualMedianTTF: 40,
      ttfStatus: 'ahead',
      stagePerformance: [slowStage()],
    });
    expect(scoreLossLine(s)).toBe('Pass rates and time to fill on target · lost 24 pts to stage durations');
    render(<PipelineHealthCardV2 healthSummary={s} onConfigureClick={() => {}} />);
    expect(screen.getByText('On track')).toBeTruthy();
    expect(screen.getByText('Pass rates and time to fill on target · lost 24 pts to stage durations')).toBeTruthy();
  });

  test('says nothing when no points were lost, or there is no score', () => {
    expect(scoreLossLine(summary({ healthScore: 100, scoreLoss: { ttf: 0, durations: 0, passRates: 0 } }))).toBeNull();
    expect(scoreLossLine(summary())).toBeNull();
  });
});

describe('PipelineHealthCardV2 — stage values are phone-sized targets', () => {
  test('the median and pass-rate buttons are at least 44px wide on a phone', () => {
    const stage: StagePerformance = {
      ...ungradedStage(CanonicalStage.SCREEN),
      actualMedianDays: 5,
      durationStatus: 'on-track',
      actualPassRate: 0.5,
      passRateStatus: 'on-track',
    };
    render(<PipelineHealthCardV2 healthSummary={summary({ stagePerformance: [stage] })} onConfigureClick={() => {}} />);
    const median = screen.getByRole('button', { name: /SCREEN median 5 days/ });
    const passRate = screen.getByRole('button', { name: /SCREEN pass rate 50%/ });
    expect(median.className).toContain('max-md:min-w-[44px]');
    expect(passRate.className).toContain('max-md:min-w-[44px]');
    // Below md the hit area spans the whole 44px-tall row, label and target too.
    expect(median.className).toContain('max-md:after:absolute');
    expect(median.parentElement!.parentElement!.className).toContain('relative');
    expect(passRate.className).toContain('max-md:after:-inset-y-3');
  });
});

describe('PipelineHealthCardV2 — the offer rate names its basis', () => {
  test('the offer stage is accepted over decided offers, with pending and closed offers named beside it; other stages do not', () => {
    const offer: StagePerformance = {
      ...ungradedStage(CanonicalStage.OFFER),
      actualPassRate: 0.9,
      passRateStatus: 'ahead',
      candidatesEntered: 14,
      candidatesPassed: 9,
      candidatesDeclined: 1,
      candidatesDecided: 10,
      candidatesPending: 2,
      candidatesClosed: 2,
    };
    const screenStage: StagePerformance = { ...ungradedStage(CanonicalStage.SCREEN), actualPassRate: 0.5, passRateStatus: 'on-track' };
    render(<PipelineHealthCardV2 healthSummary={summary({ stagePerformance: [offer, screenStage] })} onConfigureClick={() => {}} />);
    // The offer rate is named for what it divides by; the others stay "Pass rate".
    expect(screen.getAllByText('Pass rate')).toHaveLength(1);
    const offerLabel = screen.getByText('Accepted of decided offers');
    // Same rule as the tile; the cohort is why the two can differ.
    expect(offerLabel.getAttribute('title')).toMatch(/accepted \+ declined/);
    expect(offerLabel.getAttribute('title')).toMatch(/not only the offers extended in the selected period/);
    expect(offerLabel.getAttribute('title')).toMatch(/not named the tile's name/);
    // The denominator, as text: 9 accepted of 10 decided; 2 pending and 2 closed sit outside it.
    expect(screen.getByText(/9 accepted of 10 decided · 2 pending · 2 closed, no decision/)).toBeTruthy();
    // The value itself is unchanged.
    expect(screen.getByRole('button', { name: /OFFER pass rate 90%/ }).textContent).toBe('90%');
  });
});
