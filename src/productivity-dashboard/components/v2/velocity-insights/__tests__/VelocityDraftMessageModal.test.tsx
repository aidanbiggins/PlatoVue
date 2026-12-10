/**
 * The velocity copilot's Draft Message overlay moved onto `GlassModal size="md"`.
 * This drives the panel far enough to open it and checks the shell wiring:
 * one dialog, an accessible name, a close control and the copy action.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

import { VelocityCopilotPanelV2 } from '../VelocityCopilotPanelV2';

// CRA sets `resetMocks: true`, so implementations are re-established per test.
jest.mock('../../../../services/velocityCopilotService', () => ({
  buildVelocityFactPack: jest.fn(),
  generateAIInsights: jest.fn(),
  generateDeterministicSummary: jest.fn(),
  generateDraftMessage: jest.fn(),
  generateDeterministicDraftMessage: jest.fn(),
}));

jest.mock('../../../../services/insightChartService', () => ({
  getChartDataForInsight: jest.fn(),
}));

const insight = {
  id: 'ins_1',
  severity: 'P1' as const,
  title: 'Onsite scheduling is slipping',
  claim: 'Onsite scheduling takes 9 days.',
  why_now: 'It doubled in three weeks.',
  recommended_actions: ['Open two more interview slots'],
  citations: [],
  deep_link_params: {},
};

beforeEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
  const svc = require('../../../../services/velocityCopilotService');
  svc.buildVelocityFactPack.mockReturnValue({ sample_sizes: { total_reqs: 5, total_offers: 2 } });
  svc.generateDeterministicSummary.mockReturnValue({ insights: [insight] });
  svc.generateDeterministicDraftMessage.mockReturnValue({
    channel: 'slack',
    recipient_role: 'Hiring Manager',
    subject: 'Onsite slots',
    body: 'Can we open two more onsite slots this week?',
    insight_context: insight.title,
  });
  // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
  require('../../../../services/insightChartService').getChartDataForInsight.mockReturnValue({
    type: 'none',
  });
});

function renderPanel() {
  return render(
    <VelocityCopilotPanelV2
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      metrics={{} as any}
      requisitions={[]}
      candidates={[]}
      events={[]}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      filters={{} as any}
      aiConfig={null}
    />
  );
}

describe('VelocityCopilotPanelV2 without an AI key', () => {
  it('runs the quick analysis on arrival, says it is calculated, and offers no disabled Refresh', async () => {
    renderPanel();
    expect(await screen.findByText('Onsite scheduling is slipping')).toBeTruthy();
    expect(screen.getByTestId('velocity-copilot-source').textContent).toMatch(/Calculated from your data/);
    expect(screen.queryByTestId('generate-ai-btn')).toBeNull();
    // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
    const svc = require('../../../../services/velocityCopilotService');
    expect(svc.generateAIInsights).not.toHaveBeenCalled();
  });
});

describe('VelocityCopilotPanelV2 when the AI key arrives after mount', () => {
  it('runs the AI analysis once the key loads, though the quick analysis already filled the panel', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
    const svc = require('../../../../services/velocityCopilotService');
    svc.generateAIInsights.mockResolvedValue({ insights: [insight] });
    const props = {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      metrics: {} as any, requisitions: [], candidates: [], events: [], filters: {} as any,
    };
    const view = render(<VelocityCopilotPanelV2 {...props} aiConfig={null} />);
    expect(await screen.findByText('Onsite scheduling is slipping')).toBeTruthy();
    expect(svc.generateAIInsights).not.toHaveBeenCalled();
    // The vault loads the key: the AI run still happens, once.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    view.rerender(<VelocityCopilotPanelV2 {...props} aiConfig={{ provider: 'openai', apiKey: 'test-key', model: 'gpt-test' } as any} />);
    await waitFor(() => expect(svc.generateAIInsights).toHaveBeenCalledTimes(1));
  });
});

describe('VelocityCopilotPanelV2 source line with an AI key', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const aiConfig = { provider: 'openai', apiKey: 'test-key', model: 'gpt-test' } as any;
  const renderWithKey = () => render(
    <VelocityCopilotPanelV2
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      metrics={{} as any}
      requisitions={[]}
      candidates={[]}
      events={[]}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      filters={{} as any}
      aiConfig={aiConfig}
    />
  );

  it('says a quick analysis is calculated, and offers the AI run rather than a Refresh', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
    const svc = require('../../../../services/velocityCopilotService');
    // The AI run comes back empty, so the reader asks for the quick analysis.
    svc.generateAIInsights.mockResolvedValue({ insights: [] });
    renderWithKey();
    fireEvent.click(await screen.findByTestId('generate-deterministic-btn'));
    expect(await screen.findByText('Onsite scheduling is slipping')).toBeTruthy();
    expect(screen.getByTestId('velocity-copilot-source').textContent).toMatch(/Calculated from your data/);
    const aiButton = screen.getByTestId('generate-ai-btn');
    expect(aiButton.textContent).toMatch(/AI analysis/);
    expect(aiButton.textContent).not.toMatch(/Refresh/);
  });

  it('says AI insights are written by AI, beside a Refresh that re-runs it', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
    const svc = require('../../../../services/velocityCopilotService');
    svc.generateAIInsights.mockResolvedValue({ insights: [insight] });
    renderWithKey();
    expect(await screen.findByText('Onsite scheduling is slipping')).toBeTruthy();
    expect(screen.getByTestId('velocity-copilot-source').textContent).toMatch(/Written by AI from your data/);
    expect(screen.getByRole('button', { name: 'Regenerate with AI' }).textContent).toMatch(/Refresh/);
  });
});

describe('VelocityCopilotPanelV2 draft message overlay', () => {
  it('opens one dialog named Draft message with a close control', async () => {
    renderPanel();

    expect(screen.queryByRole('dialog')).toBeNull();

    // With no AI key the quick analysis fills the panel on arrival.
    fireEvent.click(await screen.findByTestId('draft-message-btn'));

    expect(screen.getByRole('dialog', { name: 'Draft message' })).toBeTruthy();
    expect(screen.getByText('Can we open two more onsite slots this week?')).toBeTruthy();
    expect(screen.getByRole('button', { name: /^copy$/i })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('VelocityCopilotPanelV2 insight rows', () => {
  it('marks the severity once on the group, keeps every action, and recases its sources', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
    const svc = require('../../../../services/velocityCopilotService');
    svc.generateDeterministicSummary.mockReturnValue({
      insights: [{ ...insight, citations: ['contributing_reqs.zombie_req_ids', 'sample_sizes.total_offers', 'sample_sizes.ttf_hires'] }],
    });
    const onViewEvidence = jest.fn();
    const onAddToActionQueue = jest.fn();
    render(
      <VelocityCopilotPanelV2
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        metrics={{} as any}
        requisitions={[]}
        candidates={[]}
        events={[]}
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        filters={{} as any}
        aiConfig={null}
        onViewEvidence={onViewEvidence}
        onAddToActionQueue={onAddToActionQueue}
      />
    );
    expect(await screen.findByText('Onsite scheduling is slipping')).toBeTruthy();
    // One severity mark, on the group header; the row does not repeat it.
    expect(screen.getAllByText('P1')).toHaveLength(1);
    expect(screen.queryByText(/P1 · /)).toBeNull();
    // Sources read as a sentence, acronyms kept.
    expect(screen.getByText('zombie reqs')).toBeTruthy();
    expect(screen.getByText('total offers')).toBeTruthy();
    expect(screen.getByText('TTF hires')).toBeTruthy();
    // Why it matters now is not on the row: the Evidence drawer carries it.
    expect(screen.queryByText('It doubled in three weeks.')).toBeNull();
    // Every action still works.
    fireEvent.click(screen.getByTestId('view-evidence-btn'));
    expect(onViewEvidence).toHaveBeenCalledTimes(1);
    expect(onViewEvidence.mock.calls[0][0].soWhat).toBe('It doubled in three weeks.');
    fireEvent.click(screen.getByTestId('create-action-btn'));
    expect(onAddToActionQueue).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('create-action-btn').textContent).toMatch(/Added to actions/);
  });
});
