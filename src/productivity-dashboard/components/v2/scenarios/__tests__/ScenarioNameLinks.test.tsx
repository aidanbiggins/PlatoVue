/**
 * Scenarios: each recruiter in Resource impact opens their recruiter page. A
 * recruiter with a placeholder id stays text.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { Snowflake } from 'lucide-react';
import { ScenarioOutputPanelV2 } from '../output/ScenarioOutputPanelV2';
import type { ScenarioOutput } from '../../../../types/scenarioTypes';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false, default: () => false }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (v: string) => v }) }));
jest.mock('../actions/GenerateActionPlanButtonV2', () => ({ GenerateActionPlanButtonV2: () => null }));
jest.mock('../actions/ExplainForExecsButtonV2', () => ({ ExplainForExecsButtonV2: () => null }));

let location: { pathname: string; state: unknown } | null = null;
function Probe() {
  const here = useLocation();
  location = { pathname: here.pathname, state: here.state };
  return null;
}

const OUTPUT: ScenarioOutput = {
  scenario_id: 'hiring_freeze',
  scenario_name: 'Hiring freeze for 4 weeks',
  generated_at: new Date('2026-10-01T12:00:00Z'),
  feasibility: 'AT_RISK',
  deltas: { expected_hires_delta: -2, offers_delta: null, pipeline_gap_delta: null, time_to_offer_delta: null },
  bottlenecks: [],
  resource_impact: {
    team_utilization_delta: 0.1,
    recruiter_impacts: [
      { recruiter_id: 'rec-1', recruiter_name: 'Rec One', current_utilization: 0.9, projected_utilization: 1.1, status_change: 'BECOMES_OVERLOADED' },
      { recruiter_id: 'rec-unassigned', recruiter_name: 'Nobody Assigned', current_utilization: 0.9, projected_utilization: 0.5, status_change: 'BECOMES_AVAILABLE' },
    ],
  },
  action_plan: [],
  confidence: { level: 'MED', reasons: [], sample_sizes: [] },
  citations: [],
  deep_links: [],
  blocked: null,
} as unknown as ScenarioOutput;

describe('ScenarioOutputPanelV2', () => {
  it('a recruiter in Resource impact opens their page; a placeholder stays text', () => {
    render(
      <MemoryRouter initialEntries={['/plan/scenarios']}>
        <Routes><Route path="*" element={<><ScenarioOutputPanelV2 output={OUTPUT} scenarioMeta={{ title: 'Hiring freeze', icon: Snowflake }} datasetId="d1" /><Probe /></>} /></Routes>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rec One' }));
    expect(location).toEqual({ pathname: '/diagnose/recruiter/rec-1', state: { from: '/plan/scenarios', fromLabel: 'Scenarios' } });
    expect(screen.getByText('Nobody Assigned').closest('button')).toBeNull();
  });
});
