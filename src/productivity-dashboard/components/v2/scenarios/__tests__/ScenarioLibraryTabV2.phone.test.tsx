/**
 * Scenarios on a phone. After a run, Explain for execs and View citations
 * leave the result card for the header's ⋯ menu, so the card leads with Add
 * to action queue and the change against today. Each opens its own drawer.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ScenarioLibraryTabV2 } from '../ScenarioLibraryTabV2';
import type { ScenarioOutput } from '../../../../types/scenarioTypes';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: { dataStore: { requisitions: [{ req_id: 'r1' }], config: {} }, filters: {}, hmFriction: [] },
    hiringDataStore: null,
    bookedKits: undefined,
  }),
}));
jest.mock('../../../../hooks/useMetricsReadiness', () => ({ useMetricsReadiness: () => ({ computing: false }) }));
jest.mock('../../../../hooks/useForecastingBenchmarks', () => ({ useForecastingBenchmarks: () => ({ benchmarks: {}, status: 'ready' }) }));
jest.mock('../../../../services/scenarioContextBuilder', () => ({ buildScenarioContext: () => ({ requisitions: [], recruiters: [], hiringManagers: [] }) }));
jest.mock('../../../../services/scenarioEngine', () => ({ runScenario: jest.fn() }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (v: string) => v }) }));
jest.mock('../parameters/HiringFreezeFormV2', () => ({
  HiringFreezeFormV2: ({ onSubmit }: { onSubmit: (p: unknown) => void }) => (
    <button type="button" onClick={() => onSubmit({ freeze_weeks: 4, candidate_action: 'HOLD', scope: { type: 'ALL' } })}>Run scenario</button>
  ),
}));

const OUTPUT: ScenarioOutput = {
  scenario_id: 'hiring_freeze',
  scenario_name: 'Hiring freeze for 4 weeks',
  generated_at: new Date('2026-10-01T12:00:00Z'),
  feasibility: 'AT_RISK',
  deltas: { expected_hires_delta: -2, offers_delta: null, pipeline_gap_delta: null, time_to_offer_delta: null },
  bottlenecks: [],
  resource_impact: null,
  action_plan: [],
  confidence: { level: 'MED', reasons: ['Some metrics have limited sample sizes'], sample_sizes: [{ metric_key: 'historical_hires', n: 12, threshold: 3, sufficient: true }] },
  citations: [{ key_path: 'freeze.weeks', label: 'Freeze length (weeks)', value: 4, source_service: 'scenario_library' }],
  deep_links: [],
  blocked: null,
};

function renderRun() {
  require('../../../../services/scenarioEngine').runScenario.mockReturnValue(OUTPUT);
  render(<MemoryRouter initialEntries={['/plan/scenarios?scenario=hiring_freeze']}><ScenarioLibraryTabV2 /></MemoryRouter>);
}
const openMenu = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

describe('Scenarios result tools on a phone', () => {
  it('before a run, ⋯ holds only the related pages', () => {
    renderRun();
    expect(within(openMenu()).queryByRole('menuitem', { name: /Explain for execs/ })).toBeNull();
  });

  it('after a run, the result card keeps Add to action queue and ⋯ holds Explain for execs and View citations', () => {
    renderRun();
    fireEvent.click(screen.getByRole('button', { name: 'Run scenario' }));
    // The result's own action (none to add in this run) stays in the card.
    expect(screen.getByRole('button', { name: 'No actions to add' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Explain for execs/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /View citations/ })).toBeNull();
    const items = within(openMenu()).getAllByRole('menuitem').map(item => item.textContent);
    expect(items.slice(0, 2)).toEqual(['Explain for execsWritten from your numbers, without AI', 'View citations (1)']);
  });

  it('View citations opens the citations drawer', async () => {
    renderRun();
    fireEvent.click(screen.getByRole('button', { name: 'Run scenario' }));
    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: 'View citations (1)' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Citations' })).toBeTruthy());
    expect(screen.getByText('Freeze length (weeks)')).toBeTruthy();
  });

  it('Explain for execs opens the executive summary at once and writes it there', async () => {
    renderRun();
    fireEvent.click(screen.getByRole('button', { name: 'Run scenario' }));
    fireEvent.click(within(openMenu()).getByRole('menuitem', { name: 'Explain for execs' }));
    const summary = await screen.findByRole('dialog', { name: 'Executive summary' });
    await waitFor(() => expect(within(summary).queryByText('Writing the summary…')).toBeNull());
    expect(within(summary).getAllByRole('listitem').length).toBeGreaterThan(0);
  });
});

describe('Scenarios folds on a phone', () => {
  it('folds Configure scenario, Resource impact and Related views as bare rows, as most pages do, with each body as the card', () => {
    require('../../../../services/scenarioEngine').runScenario.mockReturnValue({
      ...OUTPUT,
      resource_impact: {
        team_utilization_delta: 0.1,
        recruiter_impacts: [{ recruiter_id: 'r1', recruiter_name: 'Rec One', current_utilization: 0.9, projected_utilization: 1.1, status_change: 'BECOMES_OVERLOADED' }],
      },
      deep_links: [{ label: 'Capacity', tab: 'capacity', params: {}, rationale: 'See the load' }],
    });
    render(<MemoryRouter initialEntries={['/plan/scenarios?scenario=hiring_freeze']}><ScenarioLibraryTabV2 /></MemoryRouter>);
    fireEvent.click(screen.getByRole('button', { name: 'Run scenario' }));
    for (const title of ['Configure scenario', 'Resource impact', 'Related views']) {
      const fold = screen.getByRole('button', { name: new RegExp(`^${title}`) });
      expect(fold.closest('.glass-panel')).toBeNull();
      if (fold.getAttribute('aria-expanded') === 'false') fireEvent.click(fold);
      const body = document.getElementById(fold.getAttribute('aria-controls') as string) as HTMLElement;
      expect(body.firstElementChild?.classList.contains('glass-panel')).toBe(true);
    }
  });
});

describe('Scenarios picker and header on a phone', () => {
  it('the picker is the three scenarios, each its name and Configure; what each models and what you set is in the help', async () => {
    render(<MemoryRouter initialEntries={['/plan/scenarios']}><ScenarioLibraryTabV2 /></MemoryRouter>);
    expect(screen.getByText('Choose a scenario')).toBeTruthy();
    for (const name of ['Spin up a team', 'Hiring freeze', 'Recruiter departs']) {
      expect(screen.getByRole('button', { name: new RegExp(`^${name}`) }).textContent).toBe(`${name}Configure`);
    }
    expect(screen.queryByText('You set:')).toBeNull();
    expect(screen.queryByText('What you get back')).toBeNull();
    // The same sentences sit behind the picker's own ?.
    expect(screen.getByRole('button', { name: 'About the three scenarios' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show help' }));
    expect(await screen.findByText(/Spin up a team models hiring a new team by a target date: you set the team size/)).toBeTruthy();
    expect(screen.getByText(/Hiring freeze models pausing hiring for a set number of weeks/)).toBeTruthy();
    expect(screen.getByText(/Recruiter departs plans how the work moves when a recruiter leaves/)).toBeTruthy();
  });

  it('with a scenario open, the way back and its name are one row; the icon and description go', () => {
    renderRun();
    const back = screen.getByRole('button', { name: 'Back to all scenarios' });
    expect(back.textContent).toBe('All scenarios');
    expect(back.parentElement?.textContent).toBe('All scenariosHiring freeze');
    expect(screen.queryByText('Model pausing hiring for a set number of weeks.')).toBeNull();
    fireEvent.click(back);
    expect(screen.getByText('Choose a scenario')).toBeTruthy();
  });
});
