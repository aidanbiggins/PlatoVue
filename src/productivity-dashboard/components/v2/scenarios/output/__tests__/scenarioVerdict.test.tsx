import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { buildScenarioVerdict, FEASIBILITY_STATUS } from '../scenarioVerdict';
import { ScenarioOutputPanelV2 } from '../ScenarioOutputPanelV2';
import { DataMaskingProvider } from '../../../../../contexts/DataMaskingContext';
import type { Bottleneck, ScenarioOutput } from '../../../../../types/scenarioTypes';
import { Users } from 'lucide-react';

// The exec narration button needs the AI provider; it is not under test here.
jest.mock('../../actions/ExplainForExecsButtonV2', () => ({ ExplainForExecsButtonV2: () => null }));

function makeOutput(overrides: Partial<ScenarioOutput> = {}): ScenarioOutput {
  return {
    scenario_id: 'spin_up_team',
    scenario_name: 'Spin up 4-person Engineering team',
    generated_at: new Date('2026-10-01T12:00:00Z'),
    feasibility: 'AT_RISK',
    deltas: { expected_hires_delta: 4, offers_delta: null, pipeline_gap_delta: null, time_to_offer_delta: null },
    bottlenecks: [],
    resource_impact: null,
    action_plan: [],
    confidence: {
      level: 'MED',
      reasons: ['Some metrics have limited sample sizes'],
      sample_sizes: [{ metric_key: 'historical_hires', n: 12, threshold: 3, sufficient: true }],
    },
    citations: [{ key_path: 'ttf_prediction.median_days', label: 'Predicted median TTF (days)', value: 74, source_service: 'forecasting_service' }],
    deep_links: [],
    blocked: null,
    ...overrides,
  };
}

const ttfMiss: Bottleneck = {
  rank: 1,
  constraint_type: 'VELOCITY_DECAY',
  description: 'Predicted TTF (74d) exceeds target (60d)',
  severity: 'MEDIUM',
  evidence: { metric_key: 'ttf_prediction.median_days', current_value: 74, threshold: 60, source_citation: 'forecasting_service' },
  mitigation: 'Reduce interview stages',
};

describe('buildScenarioVerdict', () => {
  it('maps every feasibility value onto the four Plan words', () => {
    expect(FEASIBILITY_STATUS).toEqual({
      ON_TRACK: 'on-track',
      AT_RISK: 'at-risk',
      IMPOSSIBLE: 'off-track',
      NOT_ENOUGH_DATA: 'unknown',
    });
  });

  it("keeps the page's own word for the verdict", () => {
    expect(buildScenarioVerdict(makeOutput({ feasibility: 'IMPOSSIBLE' })).statusLabel).toBe('Unlikely');
    expect(buildScenarioVerdict(makeOutput({ feasibility: 'ON_TRACK' })).statusLabel).toBe('On track');
    expect(buildScenarioVerdict(makeOutput({ feasibility: 'NOT_ENOUGH_DATA' })).statusLabel).toBe('Insufficient data');
  });

  it('a blocked run is unknown, whatever else it carries', () => {
    const v = buildScenarioVerdict(makeOutput({
      feasibility: 'NOT_ENOUGH_DATA',
      blocked: { reason: 'Cannot run', missing_data: [], fix_instructions: [] },
    }));
    expect(v.status).toBe('unknown');
    expect(v.headline).toMatch(/Not enough data/);
  });

  it('spin-up leads with predicted TTF against the target the engine cited', () => {
    const v = buildScenarioVerdict(makeOutput({ bottlenecks: [ttfMiss] }));
    expect(v.headline).toBe('Likely about 74 days to fill vs a 60-day target.');
    expect(v.detail).toBe('Predicted TTF (74d) exceeds target (60d)');
    expect(v.trust).toBe('Medium confidence. Historical hires n=12.');
    expect(v.next.map(n => n.to)).toEqual(['/plan/capacity', '/plan/hiring-blueprint']);
  });

  it('spin-up with no TTF miss says it is within target', () => {
    expect(buildScenarioVerdict(makeOutput()).headline).toBe('Likely about 74 days to fill, within your target.');
  });

  it('spin-up shows the P25 to P75 range beside the median', () => {
    const citations = [
      { key_path: 'ttf_prediction.median_days', label: '', value: 74, source_service: 'forecasting_service' },
      { key_path: 'ttf_prediction.p25_days', label: '', value: 60, source_service: 'forecasting_service' },
      { key_path: 'ttf_prediction.p75_days', label: '', value: 95, source_service: 'forecasting_service' },
    ];
    expect(buildScenarioVerdict(makeOutput({ citations })).headline)
      .toBe('Likely about 74 days to fill (typical range 60 to 95), within your target.');
  });

  it('spin-up says when the prediction is an estimate, not measured', () => {
    const citations = [
      { key_path: 'ttf_prediction.median_days', label: '', value: 45, source_service: 'forecasting_service' },
      { key_path: 'ttf_prediction.basis', label: '', value: 'Default estimate: no measured hires', source_service: 'forecasting_service' },
    ];
    expect(buildScenarioVerdict(makeOutput({ citations })).trust)
      .toBe('Default estimate: no measured hires. Medium confidence. Historical hires n=12.');
    const measured = [...citations.slice(0, 1), { key_path: 'ttf_prediction.basis', label: '', value: 'Measured from hires', source_service: 'forecasting_service' }];
    expect(buildScenarioVerdict(makeOutput({ citations: measured })).trust).toBe('Medium confidence. Historical hires n=12.');
  });

  it('hiring freeze names the reqs, candidates and expected hires change', () => {
    const v = buildScenarioVerdict(makeOutput({
      scenario_id: 'hiring_freeze',
      deltas: { expected_hires_delta: -3, offers_delta: null, pipeline_gap_delta: 3, time_to_offer_delta: 28 },
      citations: [
        { key_path: 'freeze_scope.affected_reqs_count', label: '', value: 12, source_service: 's' },
        { key_path: 'freeze_scope.affected_candidates_count', label: '', value: 1, source_service: 's' },
      ],
    }));
    expect(v.headline).toBe('Pauses 12 open reqs and 1 candidate still in process, with 3 fewer expected hires.');
    expect(v.next).toEqual([{ label: 'See affected reqs in Forecasting', to: '/plan/forecast' }]);
  });

  it('recruiter departs says how many reqs move and whether all are placed', () => {
    const cite = (toMove: number, placed: number): ScenarioOutput['citations'] => [
      { key_path: 'departing_recruiter.req_count', label: '', value: toMove, source_service: 's' },
      { key_path: 'reassignment_plan.total_reqs', label: '', value: placed, source_service: 's' },
    ];
    const all = buildScenarioVerdict(makeOutput({ scenario_id: 'recruiter_leaves', feasibility: 'ON_TRACK', citations: cite(5, 5) }));
    expect(all.headline).toBe('5 reqs to reassign, and all of them have a new recruiter.');
    expect(all.next).toEqual([{ label: 'Review moves in Capacity', to: '/plan/capacity' }]);
    const some = buildScenarioVerdict(makeOutput({ scenario_id: 'recruiter_leaves', feasibility: 'IMPOSSIBLE', citations: cite(5, 3) }));
    expect(some.headline).toBe('3 of 5 reqs to reassign have a new recruiter. 2 do not.');
  });

  it('never shows 0 for a number the run did not produce', () => {
    const v = buildScenarioVerdict(makeOutput({ citations: [{ key_path: 'ttf_prediction.median_days', label: '', value: '–', source_service: 's' }] }));
    expect(v.headline).not.toMatch(/\b0\b/);
  });
});

function Where() {
  const location = useLocation();
  return <div data-testid="where">{location.pathname + location.search}</div>;
}

describe('ScenarioOutputPanelV2', () => {
  const meta = { title: 'Spin up a team', description: '', icon: Users };

  function renderPanel(output: ScenarioOutput) {
    return render(
      <DataMaskingProvider>
        <MemoryRouter initialEntries={['/plan/scenarios?scenario=spin_up_team']}>
          <Routes>
            <Route path="*" element={<><ScenarioOutputPanelV2 output={output} scenarioMeta={meta} datasetId="default" /><Where /></>} />
          </Routes>
        </MemoryRouter>
      </DataMaskingProvider>,
    );
  }

  it('leads with the answer and shows the verdict word once', () => {
    renderPanel(makeOutput({ bottlenecks: [ttfMiss] }));
    expect(screen.getByRole('region', { name: 'Answer' })).toBeTruthy();
    expect(screen.getByText('Likely about 74 days to fill vs a 60-day target.')).toBeTruthy();
    expect(screen.getAllByText('At risk')).toHaveLength(1);
  });

  it('opens related views inside the app, without a page reload', () => {
    renderPanel(makeOutput({
      deep_links: [{ label: 'View capacity analysis', tab: 'capacity', params: {}, rationale: 'Review team capacity' }],
    }));
    const link = screen.getByRole('button', { name: /View capacity analysis/ });
    expect(link.closest('a')).toBeNull();
    fireEvent.click(link);
    expect(screen.getByTestId('where').textContent).toBe('/plan/capacity');
  });
});
