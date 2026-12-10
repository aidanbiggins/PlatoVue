/**
 * AssistantPanel shell test.
 *
 * The drawer is the shared `GlassDrawer` on the one overlay z-stack, named
 * "Explain this page", with the page as its eyebrow. Inside it: the three page
 * modes as one segmented control, the thread, and a footer that takes a
 * follow-up question, switches the next question to the deep model, and opens
 * the same thread on the full canvas.
 */

import React from 'react';
import { act, render, screen, fireEvent } from '@testing-library/react';

import { AssistantPanel, SoWhatPanel } from '../SoWhatPanel';
import { OVERLAY_Z } from '../../common';
import type { AssistantAnswer, AssistantTurn } from '../../../types/assistantTypes';

// CRA sets `resetMocks: true`, so implementations are re-established per test.
jest.mock('../../../hooks/useSoWhat', () => ({ useAssistant: jest.fn() }));

const mockNavigate = jest.fn();
jest.mock('react-router-dom', () => ({
  ...(jest.requireActual('react-router-dom') as object),
  useNavigate: () => mockNavigate,
}));

const close = jest.fn();
const runMode = jest.fn();
const ask = jest.fn();
const regenerate = jest.fn();

function answer(headline: string): AssistantAnswer {
  return {
    headline,
    blocks: [{ type: 'markdown', text: 'Two reqs are past 120 days with thin pipelines.' }],
    citations: [{ ref: '[1]', key_path: 'kpis.open_reqs.value', label: 'Open reqs', value: 12 }],
    suggested_questions: [],
    usage: null,
    used_fallback: false,
    dropped: [],
    generated_at: '2026-09-13T00:00:00.000Z',
  };
}

function turn(overrides: Partial<AssistantTurn> = {}): AssistantTurn {
  return {
    id: 'turn-1',
    mode: 'quick-take',
    lane: 'quick',
    question: 'Quick take',
    answer: answer('Two reqs need attention'),
    status: 'done',
    scope_id: 'command-center',
    asked_at: '2026-09-13T00:00:00.000Z',
    ...overrides,
  };
}

function mockAssistant(overrides: Record<string, unknown> = {}) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
  require('../../../hooks/useSoWhat').useAssistant.mockReturnValue({
    panelState: 'open',
    scope: { kind: 'page', pack: {} },
    scopeId: 'command-center',
    pageLabel: 'Command Center',
    hasScope: true,
    thread: [turn()],
    pending: false,
    open: jest.fn(),
    close,
    runMode,
    ask,
    regenerate,
    clearThread: jest.fn(),
    setWorkspacePack: jest.fn(),
    evidenceFor: () => ({ forValue: () => ({ kind: 'none', reason: 'test' }), forRow: () => ({ kind: 'none', reason: 'test' }) }),
    carried: null,
    clearCarried: jest.fn(),
    lastPageScopeId: 'command-center',
    lastError: null,
    activeMode: 'quick-take',
    hasKey: true,
    deepModel: 'claude-opus-5-20260401',
    quickModel: 'claude-haiku-4-5-20260401',
    ...overrides,
  });
}

const followUp = () => screen.getByRole('textbox', { name: 'Ask a follow-up' });

describe('AssistantPanel', () => {
  it('renders nothing until it is opened', () => {
    mockAssistant({ panelState: 'closed', thread: [] });
    const { container } = render(<AssistantPanel />);
    expect(container.innerHTML).toBe('');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders one dialog named "Explain this page" with the page eyebrow and closes', () => {
    mockAssistant();
    render(<AssistantPanel />);

    expect(screen.getByRole('dialog', { name: 'Explain this page' })).toBeTruthy();
    expect(screen.getByText('Command Center')).toBeTruthy();
    expect(screen.getByText('Two reqs need attention')).toBeTruthy();
    expect(screen.getByText('Two reqs are past 120 days with thin pipelines.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(close).toHaveBeenCalled();
  });

  it('keeps the old export name so the layout keeps compiling', () => {
    expect(SoWhatPanel).toBe(AssistantPanel);
  });

  it('uses the shared overlay surface and z-stack, not a one-off z-index', () => {
    mockAssistant();
    render(<AssistantPanel />);

    const panel = screen.getByRole('dialog', { name: 'Explain this page' });
    expect(panel.className).toContain('glass-drawer');
    expect(panel.style.zIndex).toBe(String(OVERLAY_Z.panel));
    expect(document.body.style.overflow).toBe('hidden');
  });

  it('drives the three page modes through one segmented control', () => {
    mockAssistant();
    render(<AssistantPanel />);

    expect(screen.getByRole('group', { name: 'Analysis mode' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Deep dive' }));
    expect(runMode).toHaveBeenCalledWith('deep-dive');
  });

  it('labels each turn with its lane and its question', () => {
    mockAssistant({
      thread: [
        turn(),
        turn({ id: 'turn-2', mode: 'question', lane: 'deep', question: 'Why is TTF up?', answer: answer('Onsite scheduling') }),
      ],
    });
    render(<AssistantPanel />);

    const [first, second] = screen.getAllByRole('article');
    expect(first.textContent).toContain('Quick take');
    expect(first.textContent).toContain('Quick');
    expect(second.textContent).toContain('Why is TTF up?');
    expect(second.textContent).toContain('Deep');
  });

  it('says which model is planning while a deep turn runs', () => {
    mockAssistant({
      pending: true,
      thread: [turn({ mode: 'deep-dive', lane: 'deep', question: 'Deep dive', answer: null, status: 'pending' })],
    });
    render(<AssistantPanel />);
    expect(screen.getByText('claude-opus-5 · Planning…')).toBeTruthy();
  });

  it('names the quick model while a quick turn runs', () => {
    mockAssistant({
      pending: true,
      thread: [turn({ answer: null, status: 'pending' })],
    });
    render(<AssistantPanel />);
    expect(screen.getByText('Asking claude-haiku-4-5…')).toBeTruthy();
  });

  it('falls back to generic loading copy when no model is configured', () => {
    mockAssistant({
      hasKey: false,
      quickModel: null,
      deepModel: null,
      pending: true,
      thread: [turn({ answer: null, status: 'pending' })],
    });
    render(<AssistantPanel />);
    expect(screen.getByText('Reading the page…')).toBeTruthy();
  });

  it('offers a retry on the turn that failed', () => {
    mockAssistant({
      thread: [turn({ answer: null, status: 'error', error: 'The provider did not answer.' })],
      lastError: 'The provider did not answer.',
    });
    render(<AssistantPanel />);

    const notice = screen.getByRole('alert');
    expect(notice.textContent).toContain('The provider did not answer.');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(regenerate).toHaveBeenCalledWith('turn-1');
  });

  it('sends a follow-up on Enter, on the quick lane by default', () => {
    mockAssistant();
    render(<AssistantPanel />);

    fireEvent.change(followUp(), { target: { value: 'Which reqs are stalled?' } });
    fireEvent.keyDown(followUp(), { key: 'Enter' });
    expect(ask).toHaveBeenCalledWith('Which reqs are stalled?', 'quick');
  });

  it('sends the next question to the deep model once "Dig deeper" is on', () => {
    mockAssistant();
    render(<AssistantPanel />);

    fireEvent.click(screen.getByRole('button', { name: /Dig deeper/ }));
    fireEvent.change(followUp(), { target: { value: 'Why is TTF up?' } });
    fireEvent.keyDown(followUp(), { key: 'Enter' });
    expect(ask).toHaveBeenCalledWith('Why is TTF up?', 'deep');
  });

  it('names the deep model on the switch, without its release date', () => {
    mockAssistant();
    render(<AssistantPanel />);
    expect(screen.getByRole('button', { name: 'Dig deeper · claude-opus-5' })).toBeTruthy();
  });

  it('opens the full canvas at /ask', () => {
    mockAssistant();
    render(<AssistantPanel />);

    fireEvent.click(screen.getByRole('button', { name: 'Open full canvas' }));
    expect(close).toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/ask');
  });

  it('still answers from the built-in fact pack without a key, and offers the settings from a notice', () => {
    const toSettings = jest.fn();
    mockAssistant({ hasKey: false, thread: [] });
    render(<AssistantPanel onNavigateToSettings={toSettings} />);

    // Guided mode keeps the modes and the follow-up box; only the notice changes.
    expect(screen.getByRole('group', { name: 'Analysis mode' })).not.toBeNull();
    expect(screen.getByRole('textbox', { name: 'Ask a follow-up' })).not.toBeNull();
    expect(screen.getByRole('status').textContent).toContain('AI is off');
    fireEvent.click(screen.getByRole('button', { name: 'Add a key' }));
    expect(close).toHaveBeenCalled();
    expect(toSettings).toHaveBeenCalled();
  });

  it('says so on a page that has no numbers to ask about', () => {
    mockAssistant({ hasScope: false, scope: null, scopeId: 'none', pageLabel: null, thread: [] });
    render(<AssistantPanel />);
    expect(screen.getByText('Not available here')).toBeTruthy();
    expect(screen.getByText('Workspace')).toBeTruthy();
  });

  it('closes the drawer before handing a link block to the layout', () => {
    const onOpenTab = jest.fn();
    mockAssistant({
      thread: [turn({
        answer: {
          ...answer('Go look at capacity'),
          blocks: [{ type: 'links', items: [{ label: 'Open capacity', tab: 'capacity' }] }],
        },
      })],
    });
    render(<AssistantPanel onOpenTab={onOpenTab} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open capacity' }));
    expect(close).toHaveBeenCalled();
    expect(onOpenTab).toHaveBeenCalledWith('capacity', undefined);
  });

  it('invites a first question when the thread is empty', () => {
    mockAssistant({ thread: [] });
    render(<AssistantPanel />);
    expect(screen.getByText('Pick a take above, or ask anything about this page.')).toBeTruthy();
  });

  it('separates one turn from the next, and leaves the first without a rule', () => {
    mockAssistant({
      thread: [turn(), turn({ id: 'turn-2', mode: 'question', question: 'Why is TTF up?' })],
    });
    render(<AssistantPanel />);

    const [first, second] = screen.getAllByRole('article');
    expect(first.className).toContain('first-of-type:border-t-0');
    expect(second.className).toContain('border-t');
    expect(second.className).toContain('pt-4');
  });

  it('rings the source a citation points at, then lets the ring go', () => {
    jest.useFakeTimers();
    try {
      mockAssistant({
        thread: [turn({ answer: { ...answer('Two reqs need attention'), blocks: [{ type: 'markdown', text: 'Twelve reqs are open [1].' }] } })],
      });
      render(<AssistantPanel />);

      fireEvent.click(screen.getByRole('button', { name: 'Open source [1]' }));
      const source = screen.getByText('Open reqs').closest('li') as HTMLElement;
      expect(source.classList.contains('ring-2')).toBe(true);
      expect(source.classList.contains('ring-ring')).toBe(true);
      expect(document.activeElement).toBe(source);

      act(() => { jest.advanceTimersByTime(1300); });
      expect(source.classList.contains('ring-2')).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('selects no take before one has run', () => {
    mockAssistant({ thread: [], activeMode: null });
    render(<AssistantPanel />);
    const modes = screen.getByRole('group', { name: 'Analysis mode' });
    for (const option of Array.from(modes.querySelectorAll('button'))) {
      expect(option.getAttribute('aria-pressed')).toBe('false');
    }
    fireEvent.click(screen.getByRole('button', { name: 'Quick take' }));
    expect(runMode).toHaveBeenCalledWith('quick-take');
  });

  it('selects the take that is on screen', () => {
    mockAssistant({ activeMode: null });
    render(<AssistantPanel />);
    expect(screen.getByRole('button', { name: 'Quick take' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('with AI off, takes a typed question to the full canvas, where the guided answers live', () => {
    mockAssistant({ hasKey: false, thread: [] });
    render(<AssistantPanel />);
    expect(screen.getByText('With AI off, a typed question is answered on the full canvas.')).toBeTruthy();

    fireEvent.change(followUp(), { target: { value: 'Which reqs are stalled?' } });
    fireEvent.keyDown(followUp(), { key: 'Enter' });
    expect(ask).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/ask');
    // eslint-disable-next-line @typescript-eslint/no-var-requires, global-require
    const { takeHandedOffQuestion } = require('../assistant/assistantHandoff');
    expect(takeHandedOffQuestion()).toEqual({ question: 'Which reqs are stalled?', lane: 'quick' });
  });

  it('badges an answer no model wrote as built-in', () => {
    mockAssistant({ hasKey: false, thread: [turn({ answer: { ...answer('Two reqs need attention'), used_fallback: true, fallback_reason: 'No AI key is set, so this answer comes from the built-in fact pack.' } })] });
    render(<AssistantPanel />);
    const article = screen.getByRole('article');
    expect(article.textContent).toContain('Built-in');
    expect(article.textContent).not.toContain('No AI key is set');
  });

  it('closes on Escape and hands focus back to the button that opened it', () => {
    jest.useFakeTimers();
    try {
      const Harness = () => (
        <>
          <button type="button">Explain this page</button>
          <AssistantPanel />
        </>
      );

      mockAssistant({ panelState: 'closed', thread: [] });
      const view = render(<Harness />);
      const trigger = screen.getByRole('button', { name: 'Explain this page' });
      trigger.focus();

      mockAssistant();
      view.rerender(<Harness />);
      act(() => { jest.advanceTimersByTime(100); });
      expect(screen.getByRole('dialog', { name: 'Explain this page' }).contains(document.activeElement)).toBe(true);

      fireEvent.keyDown(document, { key: 'Escape' });
      expect(close).toHaveBeenCalled();

      // The provider would now close it; the drawer unmounts after its exit.
      mockAssistant({ panelState: 'closed' });
      view.rerender(<Harness />);
      act(() => { jest.advanceTimersByTime(400); });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(trigger);
    } finally {
      jest.useRealTimers();
    }
  });
});
