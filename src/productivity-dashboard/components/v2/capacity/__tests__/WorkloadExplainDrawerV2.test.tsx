/**
 * The recruiter workload drawer reads like the table row that opens it.
 *
 * The table prints hours to one decimal ("8.0", "0.0 / 8.0") and calls the two
 * phases "Filling pipelines" / "Moving candidates". The drawer used to print
 * the raw values ("8 hrs/week", "0h") and, in the calculation trace under a
 * "Filling pipeline" chip, the model's own "Build hours (base)" / "Run hours
 * (base)" labels, so one drawer spoke both vocabularies.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { WorkloadExplainDrawerV2, gapText } from '../WorkloadExplainDrawerV2';
import type { RecruiterWorkloadSummary, ReqWorkloadBreakdown } from '../../../../types/workloadTypes';

function makeReq(): ReqWorkloadBreakdown {
  return {
    reqId: 'req-1',
    reqTitle: 'Process Engineer',
    recruiterId: 'rec-1',
    recruiterName: 'Rae Nolan',
    hiringManagerId: 'hm-1',
    currentPipelineCount: 0,
    pipelineTarget: 12,
    candidatesNeeded: 12,
    stageCounts: { hmScreen: 0, onsite: 0, final: 0, offer: 0 },
    complexityFactors: {
      seniority: { level: 'Mid', factor: 1 },
      location: { type: 'Remote', factor: 1 },
      market: { level: 'Neutral', factor: 1 },
      hmQuality: { level: 'Average', factor: 1 },
      loopComplexity: { level: 'Standard', factor: 1, hasTakeHome: false },
    },
    complexityMultiplier: 1,
    buildHoursBase: 8,
    buildHours: 8,
    runHoursBase: 0,
    runHours: 0,
    totalHours: 8,
    phase: 'Build',
    provenance: {
      steps: [
        { label: 'Build hours (base)', formula: '12 needed × 40 min/cand / 1 weeks / 60', value: 8, source: 'config' },
        { label: 'Run hours (base)', formula: '0 active × 0.3 attn × 60 min', value: 0, source: 'config' },
        { label: 'Seniority', formula: '×1 (Mid)', value: 1, source: 'inferred' },
      ],
      confidence: 'MED',
      confidenceReasons: [],
    },
  } as ReqWorkloadBreakdown;
}

function makeSummary(): RecruiterWorkloadSummary {
  return {
    recruiterId: 'rec-1',
    recruiterName: 'Rae Nolan',
    reqCount: 1,
    totalCandidates: 0,
    buildHours: 8,
    runHours: 0,
    totalHours: 8,
    capacityHours: 40,
    utilization: 0.2,
    status: 'underutilized',
    confidence: 'MED',
    activityBreakdown: { sourcing: 3, screens: 2.5, scheduling: 1, coordination: 0, offers: 0 },
    bottlenecks: [],
    reqBreakdowns: [makeReq()],
  };
}

function renderDrawer() {
  return render(
    <WorkloadExplainDrawerV2 isOpen recruiterSummary={makeSummary()} onClose={() => undefined} />
  );
}

describe('WorkloadExplainDrawerV2', () => {
  it('prints hours to one decimal, like the table row that opened it', () => {
    renderDrawer();

    expect(screen.getByText('8.0 h/wk')).toBeTruthy();
    // Gap: 8.0 - 40 = -32.0, said as hours spare, not "-32" or "-32.0 hrs".
    expect(screen.getByText('32.0h spare')).toBeTruthy();
    // Filling pipelines / moving candidates.
    expect(screen.getAllByText(/^8\.0h/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/^0\.0h/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/^0h/)).toBeNull();
    // Activity breakdown lines up on the point: 3.0 and 2.5, not 3 and 2.5.
    expect(screen.getByText('3.0h')).toBeTruthy();
    expect(screen.getByText('2.5h')).toBeTruthy();
    expect(screen.queryByText('8 h/wk')).toBeNull();
  });

  it('speaks one vocabulary: the phase chip and the calculation trace', () => {
    renderDrawer();

    expect(screen.getByText('Filling pipelines', { selector: 'span.rounded' })).toBeTruthy();
    // The req row's confidence is a word, not the raw enum.
    expect(screen.getAllByText('Medium').length).toBe(2); // recruiter and req
    expect(screen.queryByText('MED')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Process Engineer/ }));

    expect(screen.getByText('Filling pipelines (base hours)')).toBeTruthy();
    expect(screen.getByText('Moving candidates (base hours)')).toBeTruthy();
    expect(screen.queryByText(/Build hours|Run hours/)).toBeNull();
    // Other steps keep their own names.
    expect(screen.getByText('Seniority')).toBeTruthy();
  });
});

describe('WorkloadExplainDrawerV2 screen load', () => {
  function summaryWithAssumedScreens(): RecruiterWorkloadSummary {
    return {
      ...makeSummary(),
      screenLoad: {
        source: 'assumed',
        screensPerWeek: null,
        weeklyCounts: [],
        windowWeeks: 3,
        screenMinutes: 30,
        screenMinutesSource: 'config',
        overheadMinutes: 15,
        hoursPerWeek: 4.2,
        assumedHoursReplaced: 0,
        headroomScreens: null,
        steps: [{
          label: 'Screen hours (assumed)',
          formula: 'Σ needed ÷ 4 wk × 45 min × complexity ÷ 60',
          value: 4.2,
          source: 'config',
          sourceDetail: 'No completed screens recorded for anyone in the last 3 full weeks; 30m screen + 5m review + 10m scheduling per candidate the pipelines still need',
        }],
      },
    };
  }

  it('leads with the sentence and keeps the formula in the tooltip, with no config chip', () => {
    render(<WorkloadExplainDrawerV2 isOpen recruiterSummary={summaryWithAssumedScreens()} onClose={() => undefined} />);

    expect(screen.getByTestId('screen-load-assumed-reason').textContent).toBe(
      'No screens were recorded for anyone in the last 3 full weeks, so this is modelled: 45 minutes for each candidate the pipelines still need, times role complexity.'
    );
    // The arithmetic is there for whoever hovers, not printed as a line.
    expect(screen.queryByText(/Σ needed/)).toBeNull();
    expect(screen.getByTitle('Σ needed ÷ 4 wk × 45 min × complexity ÷ 60')).toBeTruthy();
    expect(screen.queryByText('config')).toBeNull();
    expect(screen.getByText(/capacity model's defaults \(30 min screen/)).toBeTruthy();
  });

  it('says screen data was not available when the model was given none, not that no screens happened', () => {
    const summary = summaryWithAssumedScreens();
    summary.screenLoad!.steps[0].sourceDetail = 'No screen observations supplied; 30m screen + 5m review + 10m scheduling per candidate the pipelines still need';
    render(<WorkloadExplainDrawerV2 isOpen recruiterSummary={summary} onClose={() => undefined} />);

    expect(screen.getByTestId('screen-load-assumed-reason').textContent).toBe(
      'Screen data was not available, so this is modelled: 45 minutes for each candidate the pipelines still need, times role complexity.'
    );
    expect(screen.queryByText(/No screens were recorded/)).toBeNull();
  });

  it('leaves the observed path\'s steps as they were', () => {
    const observed: RecruiterWorkloadSummary = {
      ...makeSummary(),
      screenLoad: {
        source: 'observed',
        screensPerWeek: 4,
        weeklyCounts: [3, 4, 5],
        windowWeeks: 3,
        screenMinutes: 30,
        screenMinutesSource: 'observed',
        overheadMinutes: 15,
        hoursPerWeek: 3,
        assumedHoursReplaced: 1.2,
        headroomScreens: 10,
        steps: [{
          label: 'Screens per week',
          formula: 'median of [3, 4, 5] over 3 full weeks',
          value: 4,
          source: 'observed',
          sourceDetail: 'Completed screens this recruiter ran, from the ATS',
        }],
      },
    };
    render(<WorkloadExplainDrawerV2 isOpen recruiterSummary={observed} onClose={() => undefined} />);

    expect(screen.getByText('median of [3, 4, 5] over 3 full weeks')).toBeTruthy();
    expect(screen.queryByTestId('screen-load-assumed-reason')).toBeNull();
    // Every screen had a booked length: nothing is called estimated.
    expect(screen.queryByTestId('screen-load-estimated')).toBeNull();
    expect(screen.getByTestId('screen-load-hours').textContent).toBe('3.0h');
  });

  it('says how much of the screen hours is estimated, and opens the screens behind them', () => {
    const screens = [
      { candidateId: 'c-1', at: new Date(2026, 8, 1), reason: 'Recorded interviewer · 30 min booked slot' },
      { candidateId: 'c-2', at: new Date(2026, 8, 2), reason: 'Recorded interviewer · Recorded by scorecard, not scheduled in Greenhouse · est. 15 min, own median of 12 booked screens' },
    ];
    const observed: RecruiterWorkloadSummary = {
      ...makeSummary(),
      screenLoad: {
        source: 'observed',
        screensPerWeek: 12,
        weeklyCounts: [10, 12, 14],
        windowWeeks: 3,
        screenMinutes: 30,
        screenMinutesSource: 'observed',
        overheadMinutes: 15,
        hoursPerWeek: 9,
        assumedHoursReplaced: 1.2,
        headroomScreens: 10,
        steps: [],
        bookedScreens: 24,
        estimatedLengthScreens: 10,
        unknownLengthScreens: 2,
        estimatedHoursPerWeek: 3,
        unknownLengthPricedAt: "the median length of this recruiter's other screens (30 min)",
        screens,
      },
    };
    const onOpenScreens = jest.fn();
    render(<WorkloadExplainDrawerV2 isOpen recruiterSummary={observed} onClose={() => undefined} onOpenScreens={onOpenScreens} />);

    expect(screen.getByTestId('screen-load-hours').textContent).toBe('9.0h, 3.0h estimated');
    expect(screen.getByTestId('screen-load-estimated').textContent).toBe(
      "12 of 36 screens had no booked length, so 3.0h of these hours is estimated: 10 priced at booked screen lengths (this recruiter's own, else the team's); 2 with no booked length anywhere to estimate from, priced at the median length of this recruiter's other screens (30 min)."
    );
    fireEvent.click(screen.getByRole('button', { name: 'See the 2 screens held in the last 3 full weeks' }));
    expect(onOpenScreens).toHaveBeenCalledWith(screens, 3);
  });

  it('names the default in settings, not booked lengths, when no screen anywhere had a booked length (a CSV import)', () => {
    const observed: RecruiterWorkloadSummary = {
      ...makeSummary(),
      screenLoad: {
        source: 'observed',
        screensPerWeek: 12,
        weeklyCounts: [12, 12, 12],
        windowWeeks: 3,
        screenMinutes: 30,
        screenMinutesSource: 'config',
        overheadMinutes: 15,
        hoursPerWeek: 9,
        assumedHoursReplaced: 1.2,
        headroomScreens: 10,
        steps: [],
        bookedScreens: 0,
        estimatedLengthScreens: 0,
        unknownLengthScreens: 36,
        estimatedHoursPerWeek: 9,
        unknownLengthPricedAt: 'the default screen length in settings (30 min)',
        screens: [],
      },
    };
    render(<WorkloadExplainDrawerV2 isOpen recruiterSummary={observed} onClose={() => undefined} />);
    const text = screen.getByTestId('screen-load-estimated').textContent!;
    expect(text).toBe('36 of 36 screens had no booked length, so 9.0h of these hours is estimated: 36 with no booked length anywhere to estimate from, priced at the default screen length in settings (30 min).');
    expect(text).not.toMatch(/booked screen lengths/);
  });
});

describe('gapText', () => {
  it('says hours spare at or under capacity and hours over above it', () => {
    expect(gapText(-25.9)).toBe('25.9h spare');
    expect(gapText(0)).toBe('0.0h spare');
    expect(gapText(3.2)).toBe('+3.2h over');
  });
});
