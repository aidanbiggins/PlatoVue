import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import * as probabilisticEngine from '../../../../services/probabilisticEngine';
import { OracleConfidenceWidgetV2 } from '../OracleConfidenceWidgetV2';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { CanonicalStage, CandidateDisposition } from '../../../../types/entities';
import type { Candidate } from '../../../../types/entities';
import type { SimulationParameters } from '../../../../services/probabilisticEngine';

// The widget reads the no-forecast reasons from forecastingService, which pulls
// in the worker loader; its `import.meta.url` cannot be parsed by CJS Jest.
jest.mock('../../../../workers/forecastingWorkerLoader', () => ({
  getForecastingWorker: jest.fn(() => null),
}));

// The explain panel reads the store to open a row's evidence.
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { candidates: [], requisitions: [], users: [] } } }),
}));

// The Oracle used to invent a candidate when the pipeline was empty, so a req
// with zero candidates showed a confident P50 fill date; and its explain panel
// printed a hardcoded 50% prior for every stage because no prior was passed.

const params: SimulationParameters = {
  stageConversionRates: {
    [CanonicalStage.SCREEN]: 0.5,
    [CanonicalStage.HM_SCREEN]: 0.5,
    [CanonicalStage.ONSITE]: 0.5,
    [CanonicalStage.OFFER]: 0.8,
  },
  stageDurations: {
    [CanonicalStage.SCREEN]: { type: 'constant', days: 7 },
    [CanonicalStage.HM_SCREEN]: { type: 'constant', days: 7 },
    [CanonicalStage.ONSITE]: { type: 'constant', days: 7 },
    [CanonicalStage.OFFER]: { type: 'constant', days: 7 },
  },
  sampleSizes: {
    [`${CanonicalStage.SCREEN}_rate`]: 40,
    [`${CanonicalStage.HM_SCREEN}_rate`]: 20,
    [`${CanonicalStage.ONSITE}_rate`]: 10,
    [`${CanonicalStage.OFFER}_rate`]: 5,
  },
};

function makeCandidate(stage: string, id: string): Candidate {
  return {
    candidate_id: id,
    name: null,
    req_id: 'REQ-1',
    source: 'Referral',
    applied_at: new Date('2024-01-05'),
    first_contacted_at: null,
    current_stage: stage,
    current_stage_entered_at: new Date('2024-01-10'),
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
  };
}

const startDate = new Date('2024-03-01');

describe('Oracle what-if cache scope', () => {
  it('recalculates adjusted forecasts when benchmark inputs change', () => {
    const simulation = jest.spyOn(probabilisticEngine, 'runPipelineSimulation');
    try {
      const pipeline = [makeCandidate(CanonicalStage.SCREEN, 'cache-candidate')];
      const rates = {};
      const props = { forecast: null, startDate, pipelineCandidates: pipeline, reqId: 'cache-role', stageMapping: DEFAULT_CONFIG.stageMapping, observedRates: rates, priorRates: rates };
      const { rerender } = render(<OracleConfidenceWidgetV2 {...props} simulationParams={params} />);
      fireEvent.click(screen.getByRole('button', { name: 'What-if analysis' }));
      fireEvent.change(screen.getByRole('slider', { name: 'Screen conversion rate adjustment' }), { target: { value: '5' } });
      simulation.mockClear();
      const refreshed = { ...params, stageConversionRates: { ...params.stageConversionRates, [CanonicalStage.SCREEN]: 0.7 } };
      rerender(<OracleConfidenceWidgetV2 {...props} simulationParams={refreshed} />);
      expect(simulation.mock.calls.some(call => call[1].stageConversionRates[CanonicalStage.SCREEN] === 0.75)).toBe(true);
    } finally { simulation.mockRestore(); }
  });

  it('does not share adjusted forecasts with another mounted role widget', () => {
    const simulation = jest.spyOn(probabilisticEngine, 'runPipelineSimulation');
    try {
      const pipeline = [makeCandidate(CanonicalStage.SCREEN, 'same-candidate-id')];
      const props = { forecast: null, startDate, pipelineCandidates: pipeline, reqId: 'same-role-id', stageMapping: DEFAULT_CONFIG.stageMapping };
      const first = render(<OracleConfidenceWidgetV2 {...props} simulationParams={params} />);
      fireEvent.click(screen.getByRole('button', { name: 'What-if analysis' }));
      fireEvent.change(screen.getByRole('slider', { name: 'Screen conversion rate adjustment' }), { target: { value: '5' } });
      first.unmount();
      const refreshed = { ...params, stageConversionRates: { ...params.stageConversionRates, [CanonicalStage.SCREEN]: 0.8 } };
      render(<OracleConfidenceWidgetV2 {...props} simulationParams={refreshed} />);
      fireEvent.click(screen.getByRole('button', { name: 'What-if analysis' }));
      simulation.mockClear();
      fireEvent.change(screen.getByRole('slider', { name: 'Screen conversion rate adjustment' }), { target: { value: '5' } });
      expect(simulation.mock.calls.some(call => Math.abs(call[1].stageConversionRates[CanonicalStage.SCREEN] - 0.85) < 0.0001)).toBe(true);
    } finally { simulation.mockRestore(); }
  });
});

/** The stage-rate table is the one with a "Prior" column. */
function stageRateRow(stageLabel: string): HTMLElement {
  const priorHeader = screen.getByRole('columnheader', { name: /prior/i });
  const table = priorHeader.closest('table');
  if (!table) throw new Error('stage rate table not found');
  const row = within(table)
    .getAllByRole('row')
    .find((r) => within(r).queryByText(stageLabel));
  if (!row) throw new Error(`no row for ${stageLabel}`);
  return row;
}

describe('OracleConfidenceWidgetV2 — empty pipeline', () => {
  test('shows no fill date when there are no candidates to forecast', () => {
    render(
      <OracleConfidenceWidgetV2
        forecast={null}
        startDate={startDate}
        simulationParams={params}
        pipelineCandidates={[]}
        reqId="REQ-1"
        stageMapping={DEFAULT_CONFIG.stageMapping}
      />
    );

    expect(screen.getByText(/nothing to forecast/i)).toBeTruthy();
    // P50 / P10 / P90 all read as unknown, not as a date.
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByText(/days from today/i)).toBeNull();
    expect(screen.queryByText(/\d{4}$/)).toBeNull();
  });

  test('renders percentile dates once the pipeline has candidates', () => {
    render(
      <OracleConfidenceWidgetV2
        forecast={null}
        startDate={startDate}
        simulationParams={params}
        pipelineCandidates={[makeCandidate(CanonicalStage.SCREEN, 'C1')]}
        reqId="REQ-1"
        stageMapping={DEFAULT_CONFIG.stageMapping}
      />
    );

    expect(screen.queryByText(/nothing to forecast/i)).toBeNull();
    expect(screen.getByText(/days from today/i)).toBeTruthy();
  });
});

describe('OracleConfidenceWidgetV2 — prior rates in the explain panel', () => {
  test('shows the prior it was given, not a hardcoded 50%', () => {
    render(
      <OracleConfidenceWidgetV2
        forecast={null}
        startDate={startDate}
        simulationParams={params}
        pipelineCandidates={[makeCandidate(CanonicalStage.SCREEN, 'C1')]}
        reqId="REQ-1"
        observedRates={{ [CanonicalStage.SCREEN]: 0.31 }}
        priorRates={{ [CanonicalStage.SCREEN]: 0.12 }}
        stageMapping={DEFAULT_CONFIG.stageMapping}
      />
    );

    // Columns: Stage | Obs | Prior | Final | n
    const cells = within(stageRateRow('Screen')).getAllByRole('cell');
    expect(cells[1].textContent).toBe('31%'); // observed, as passed
    expect(cells[2].textContent).toBe('12%'); // prior, as passed — never 50%
    expect(cells[2].textContent).not.toBe('50%');
  });

  test('shows a dash for a stage with no prior and no observation', () => {
    render(
      <OracleConfidenceWidgetV2
        forecast={null}
        startDate={startDate}
        simulationParams={params}
        pipelineCandidates={[makeCandidate(CanonicalStage.SCREEN, 'C1')]}
        reqId="REQ-1"
        stageMapping={DEFAULT_CONFIG.stageMapping}
      />
    );

    // Columns: Stage | Obs | Prior | Final | n
    const cells = within(stageRateRow('Screen')).getAllByRole('cell');
    // No observation and no prior were passed: both read as unknown, not 50%.
    expect(cells[1].textContent).toBe('—');
    expect(cells[2].textContent).toBe('—');
    // "Final" still reports the rate the simulation actually ran with.
    expect(cells[3].textContent).toBe('50%');
  });

  test('reports the rate sample size it was given', () => {
    render(
      <OracleConfidenceWidgetV2
        forecast={null}
        startDate={startDate}
        simulationParams={params}
        pipelineCandidates={[makeCandidate(CanonicalStage.SCREEN, 'C1')]}
        reqId="REQ-1"
        priorRates={{ [CanonicalStage.SCREEN]: 0.12 }}
        stageMapping={DEFAULT_CONFIG.stageMapping}
      />
    );

    const row = stageRateRow('Screen');
    expect(within(row).getByText('40')).toBeTruthy();
  });
});

describe('OracleConfidenceWidgetV2 — What-If pass-rate labels show the rate the model runs', () => {
  // A lever keeps the rate it moves inside 5–99%. The labels used to print
  // baseline + lever, so a 98% Screen pushed +20 read "118%" while the model
  // ran 99%. Then every stage was clamped as soon as any lever moved, so an
  // untouched 100% stage read "100% capped at 99%" and quietly dropped to 99%
  // when another lever moved, inside that lever's P50 delta.
  const high: SimulationParameters = {
    ...params,
    stageConversionRates: {
      ...params.stageConversionRates,
      [CanonicalStage.SCREEN]: 0.9,
      [CanonicalStage.HM_SCREEN]: 1,
      [CanonicalStage.ONSITE]: 0.99,
      [CanonicalStage.OFFER]: 0.27,
    },
  };
  const renderWith = (simulationParams: SimulationParameters) => {
    render(
      <OracleConfidenceWidgetV2
        forecast={null}
        startDate={startDate}
        simulationParams={simulationParams}
        pipelineCandidates={[makeCandidate(CanonicalStage.SCREEN, 'C1')]}
        reqId="REQ-CAP"
        stageMapping={DEFAULT_CONFIG.stageMapping}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'What-if analysis' }));
  };
  const lever = (label: string) => screen.getByRole('slider', { name: `${label} conversion rate adjustment` });

  test('a lever stops short of the cap and says the cap is its limit', () => {
    renderWith(high);
    const screenLever = lever('Screen');
    // 90% leaves 9 points of headroom: one 5-point step.
    expect(screenLever.getAttribute('max')).toBe('5');
    expect(screenLever.getAttribute('min')).toBe('-30');
    expect(screenLever.getAttribute('aria-valuetext')).toBe('90 percent');
    fireEvent.change(screenLever, { target: { value: '5' } });
    // 95% is not the cap, so it does not say "capped"; it says where the lever stops.
    expect(screenLever.getAttribute('aria-valuetext')).toBe('95 percent, max 99 percent');
    expect(screen.getByText('max 99%')).toBeTruthy();
  });

  test('"capped" appears only beside a rate that is the cap', () => {
    renderWith(high);
    expect(lever('Onsite').getAttribute('aria-valuetext')).toBe('99 percent, capped at 99 percent');
    expect(lever('Onsite').getAttribute('max')).toBe('0');
    for (const slider of screen.getAllByRole('slider', { name: /conversion rate adjustment/ })) {
      const text = slider.getAttribute('aria-valuetext') ?? '';
      if (text.includes('capped')) expect(text.startsWith('99 percent')).toBe(true);
    }
  });

  test('an untouched stage keeps the rate the simulation runs, even above the cap', () => {
    const simulation = jest.spyOn(probabilisticEngine, 'runPipelineSimulation');
    try {
      renderWith(high);
      const hm = lever('HM Interview');
      expect(hm.getAttribute('aria-valuetext')).toBe('100 percent, can only lower');
      expect(hm.getAttribute('max')).toBe('0');
      expect(hm.getAttribute('min')).toBe('-30');

      fireEvent.change(lever('Offer'), { target: { value: '5' } });
      // Moving Offer leaves every other stage as the simulation had it, so the
      // P50 delta is Offer's alone.
      expect(hm.getAttribute('aria-valuetext')).toBe('100 percent, can only lower');
      const ran = simulation.mock.calls[simulation.mock.calls.length - 1][1].stageConversionRates;
      expect(ran[CanonicalStage.HM_SCREEN]).toBe(1);
      expect(ran[CanonicalStage.ONSITE]).toBe(0.99);
      expect(ran[CanonicalStage.SCREEN]).toBe(0.9);
      expect(ran[CanonicalStage.OFFER]).toBeCloseTo(0.32, 10);
      expect(lever('Offer').getAttribute('aria-valuetext')).toBe('32 percent');

      // Lowered, the lever's rate is base + lever, inside the bounds.
      fireEvent.change(hm, { target: { value: '-5' } });
      expect(hm.getAttribute('aria-valuetext')).toBe('95 percent');
      const ran2 = simulation.mock.calls[simulation.mock.calls.length - 1][1].stageConversionRates;
      expect(ran2[CanonicalStage.HM_SCREEN]).toBeCloseTo(0.95, 10);
    } finally { simulation.mockRestore(); }
  });

  test('the floor reads the same way as the cap', () => {
    renderWith({ ...high, stageConversionRates: { ...high.stageConversionRates, [CanonicalStage.OFFER]: 0.08 } });
    const offer = lever('Offer');
    expect(offer.getAttribute('min')).toBe('0');
    expect(offer.getAttribute('aria-valuetext')).toBe('8 percent, min 5 percent');
    renderWith({ ...high, stageConversionRates: { ...high.stageConversionRates, [CanonicalStage.OFFER]: 0.02 } });
    expect(screen.getAllByRole('slider', { name: 'Offer conversion rate adjustment' })[1].getAttribute('aria-valuetext')).toBe('2 percent, can only raise');
  });

  test('a stage with no rate reads N/A and its lever is off', () => {
    const rates = { ...high.stageConversionRates };
    delete rates[CanonicalStage.OFFER];
    renderWith({ ...high, stageConversionRates: rates });
    const offer = lever('Offer') as HTMLInputElement;
    expect(offer.disabled).toBe(true);
    expect(offer.getAttribute('aria-valuetext')).toBe('Unknown');
  });
});

// The face turned away is hidden half-way through the flip (index.css), and
// the button that turned the card goes with it. Focus used to fall back to the
// drawer; it now follows the reader to the face they turned to.
describe('OracleConfidenceWidgetV2 — focus follows the flip', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('moves focus to "Back to forecast" on the back, and back to the explain button', () => {
    render(
      <OracleConfidenceWidgetV2
        forecast={null}
        startDate={startDate}
        simulationParams={params}
        pipelineCandidates={[makeCandidate(CanonicalStage.SCREEN, 'C1')]}
        reqId="REQ-1"
        stageMapping={DEFAULT_CONFIG.stageMapping}
      />
    );

    const explain = screen.getByRole('button', { name: 'Explain this forecast' });
    explain.focus();
    fireEvent.click(explain);
    act(() => { jest.advanceTimersByTime(300); });
    const back = screen.getByRole('button', { name: 'Back to forecast' });
    expect(document.activeElement).toBe(back);

    fireEvent.click(back);
    act(() => { jest.advanceTimersByTime(300); });
    expect(document.activeElement).toBe(explain);
  });
});
