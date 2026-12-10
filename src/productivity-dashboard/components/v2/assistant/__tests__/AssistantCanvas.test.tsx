/**
 * The `/ask` canvas: one conversation, full width.
 *
 * The assistant provider is mocked, because what this file is about is the
 * canvas's own contract — what an empty thread offers, what a starter does,
 * which lane a question goes down, what the header says is in scope, that the
 * thread's questions come back as a list that re-asks them, and that the page
 * conversation the user walked in with is carried above the live thread.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { AssistantCanvas } from '../AssistantCanvas';
import { SubViewHeaderNoticeContext } from '../../SubViewHeader';
import { handOffQuestion } from '../assistantHandoff';
import { NO_KEY_REASON } from '../../../../services/assistantService';
import type { AssistantAnswer, AssistantTurn } from '../../../../types/assistantTypes';
import type { AskFactPack } from '../../../../types/askTypes';

let mockAssistant: Record<string, any>;

jest.mock('../../../../hooks/useSoWhat', () => ({
  useAssistant: () => mockAssistant,
}));

jest.mock('../../../../services/analyticsService', () => ({ trackEvent: jest.fn() }));

const { trackEvent } = require('../../../../services/analyticsService');

const pack = {
  meta: {
    sample_sizes: { total_reqs: 1600, total_candidates: 80000 },
    data_window: { days: 90 },
    data_health_score: 82,
  },
} as unknown as AskFactPack;

function answer(headline: string): AssistantAnswer {
  return {
    headline,
    blocks: [{ type: 'markdown', text: 'Two reqs have no activity in 30 days. [1]' }],
    citations: [{ ref: '[1]', key_path: 'risks.zombie_reqs', label: 'Zombie reqs', value: 2 }],
    suggested_questions: [],
    usage: null,
    used_fallback: true,
    fallback_reason: 'No API key is configured.',
    dropped: [],
    generated_at: '2026-09-13T10:00:00.000Z',
  };
}

/** The same answer, written by a model. */
function modelAnswer(headline: string): AssistantAnswer {
  return { ...answer(headline), used_fallback: false, fallback_reason: undefined };
}

function turn(overrides: Partial<AssistantTurn> = {}): AssistantTurn {
  return {
    id: 'turn-1',
    mode: 'question',
    lane: 'quick',
    question: "What's on fire?",
    answer: answer('Two reqs are stalled'),
    status: 'done',
    scope_id: 'workspace',
    asked_at: '2026-09-13T10:00:00.000Z',
    ...overrides,
  };
}

function setAssistant(overrides: Record<string, any> = {}) {
  mockAssistant = {
    thread: [],
    pending: false,
    pageLabel: null,
    scope: { kind: 'workspace', pack },
    scopeId: 'workspace',
    hasScope: true,
    ask: jest.fn(),
    regenerate: jest.fn(),
    clearThread: jest.fn(),
    setWorkspacePack: jest.fn(),
    evidenceFor: () => ({ forValue: () => ({ kind: 'none', reason: 'test' }), forRow: () => ({ kind: 'none', reason: 'test' }) }),
    carried: null,
    clearCarried: jest.fn(),
    lastPageScopeId: null,
    quickModel: 'gpt-5.2-mini',
    deepModel: 'claude-opus-5-20260401',
    lastError: null,
    hasKey: true,
    ...overrides,
  };
  return mockAssistant;
}

beforeEach(() => {
  setAssistant();
  trackEvent.mockReset();
});

describe('AssistantCanvas', () => {
  it('names the data in play in the header', () => {
    render(<AssistantCanvas pack={pack} />);
    expect(screen.getByText('Whole workspace · 1,600 reqs · 80,000 candidates · last 90 days')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Ask PlatoVue' })).toBeTruthy();
  });

  it('registers the workspace pack while it is mounted, and clears it after', () => {
    const assistant = setAssistant();
    const { unmount } = render(<AssistantCanvas pack={pack} />);
    expect(assistant.setWorkspacePack).toHaveBeenCalledWith(pack, undefined);
    unmount();
    expect(assistant.setWorkspacePack).toHaveBeenLastCalledWith(null);
  });

  it('says the whole workspace is in scope when no page registered a pack', () => {
    render(<AssistantCanvas pack={pack} />);
    expect(screen.getByText(/^Whole workspace · /)).toBeTruthy();
  });

  it('says which page it is continuing from when one did', () => {
    setAssistant({ pageLabel: 'Command Center', scope: { kind: 'page', pack: {} } });
    render(<AssistantCanvas pack={pack} />);
    expect(screen.getByText('Continuing from Command Center')).toBeTruthy();
  });

  it('offers each starter once on an empty thread, and asks the one clicked', () => {
    const assistant = setAssistant();
    render(<AssistantCanvas pack={pack} />);
    expect(screen.getByText('Ask anything about your recruiting data')).toBeTruthy();
    // The rail is the one menu: the greeting does not repeat it in other words.
    expect(screen.getAllByRole('button', { name: "What needs attention this week?" })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: "What's on fire?" })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: "What needs attention this week?" }));
    expect(assistant.ask).toHaveBeenCalledWith("What needs attention this week?", 'quick');
  });

  it('docks the composer to the foot of the screen once there is a thread', () => {
    const { unmount } = render(<AssistantCanvas pack={pack} />);
    expect(screen.getByLabelText('Ask a question').closest('.sticky')).toBeNull();
    unmount();

    setAssistant({ thread: [turn()] });
    render(<AssistantCanvas pack={pack} />);
    expect(screen.getByLabelText('Ask a question').closest('.sticky')).not.toBeNull();
  });

  it('takes the reader to a turn asked while the canvas is open, not to one already there', () => {
    const scrollIntoView = jest.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      setAssistant({ thread: [turn({ id: 'old' })] });
      const { rerender } = render(<AssistantCanvas pack={pack} />);
      expect(scrollIntoView).not.toHaveBeenCalled();

      setAssistant({ pending: true, thread: [turn({ id: 'old' }), turn({ id: 'new', question: 'Which reqs are stalled?', answer: null, status: 'pending' })] });
      rerender(<AssistantCanvas pack={pack} />);
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
      expect(scrollIntoView.mock.instances[0]).toBe(screen.getAllByRole('article')[1]);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('does not move the page when a whole thread arrives after mount (the scope settling)', () => {
    const scrollIntoView = jest.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      setAssistant({ thread: [] });
      const { rerender } = render(<AssistantCanvas pack={pack} />);
      setAssistant({ thread: [turn({ id: 'a' }), turn({ id: 'b', question: 'Which reqs are stalled?' })] });
      rerender(<AssistantCanvas pack={pack} />);
      expect(scrollIntoView).not.toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('keeps the same composer, Dig deeper and all, when the first question starts a thread', () => {
    const assistant = setAssistant();
    const { rerender } = render(<AssistantCanvas pack={pack} />);
    fireEvent.click(screen.getByRole('button', { name: /Dig deeper/ }));
    const box = screen.getByLabelText('Ask a question');
    fireEvent.change(box, { target: { value: 'Which reqs are stalled?' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(assistant.ask).toHaveBeenCalledWith('Which reqs are stalled?', 'deep');

    setAssistant({ pending: true, thread: [turn({ id: 'new', question: 'Which reqs are stalled?', answer: null, status: 'pending', lane: 'deep' })] });
    rerender(<AssistantCanvas pack={pack} />);
    // The same textarea node, now docked, with the switch still on.
    expect(screen.getByLabelText('Ask a question')).toBe(box);
    expect(box.closest('.sticky')).not.toBeNull();
    expect(screen.getByRole('button', { name: /Dig deeper/ }).getAttribute('aria-pressed')).toBe('true');
  });

  it('asks the starter question the left column offers', () => {
    const assistant = setAssistant();
    render(<AssistantCanvas pack={pack} />);
    fireEvent.click(screen.getByRole('button', { name: 'How is recruiter capacity looking?' }));
    expect(assistant.ask).toHaveBeenCalledWith('How is recruiter capacity looking?', 'quick');
  });

  it('offers the Juicebox outreach starter only while the pack has outreach to answer from', () => {
    const question = 'How is our Juicebox outreach doing?';
    const withOutreach = (outreach: Record<string, unknown> | undefined) => ({ ...pack, outreach } as unknown as AskFactPack);

    const { unmount } = render(<AssistantCanvas pack={withOutreach(undefined)} />);
    expect(screen.queryByRole('button', { name: question })).toBeNull();
    unmount();

    const notConnected = render(<AssistantCanvas pack={withOutreach({ status: 'not_connected', available: false })} />);
    expect(screen.queryByRole('button', { name: question })).toBeNull();
    notConnected.unmount();

    const assistant = setAssistant();
    render(<AssistantCanvas pack={withOutreach({ status: 'ok', available: true })} />);
    fireEvent.click(screen.getByRole('button', { name: question }));
    expect(assistant.ask).toHaveBeenCalledWith(question, 'quick');
  });

  it('names the quick model while a quick turn is pending', () => {
    setAssistant({
      pending: true,
      thread: [turn({ answer: null, status: 'pending' })],
    });
    render(<AssistantCanvas pack={pack} />);
    expect(screen.getByText('Asking gpt-5.2-mini…')).toBeTruthy();
    expect(screen.queryByText('Two reqs are stalled')).toBeNull();
  });

  it('walks the deep lane\'s steps behind the deep model\'s name', () => {
    setAssistant({
      pending: true,
      thread: [turn({ lane: 'deep', mode: 'deep-dive', answer: null, status: 'pending' })],
    });
    render(<AssistantCanvas pack={pack} />);
    expect(screen.getByText('claude-opus-5 · Planning…')).toBeTruthy();
  });

  it('renders a finished turn with its lane and its blocks', () => {
    setAssistant({ thread: [turn({ answer: modelAnswer('Two reqs are stalled') })] });
    render(<AssistantCanvas pack={pack} />);
    expect(within(screen.getByRole('article')).getByText('Quick')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Two reqs are stalled' })).toBeTruthy();
    expect(trackEvent).toHaveBeenCalledWith('ai_query', { mode: 'ai', used_fallback: false });
  });

  it('badges an answer no model wrote as built-in, and says why when that is news', () => {
    setAssistant({ thread: [turn()] });
    render(<AssistantCanvas pack={pack} />);
    const article = screen.getByRole('article');
    expect(within(article).getByText('Built-in')).toBeTruthy();
    expect(within(article).queryByText('Quick')).toBeNull();
    expect(within(article).getByText(/No API key is configured\./)).toBeTruthy();
    expect(trackEvent).toHaveBeenCalledWith('ai_query', { mode: 'guided', used_fallback: true });
  });

  it('says AI is off once, in the header, instead of on every answer', () => {
    const noKey = { ...answer('Two reqs are stalled'), fallback_reason: NO_KEY_REASON };
    setAssistant({
      hasKey: false,
      thread: [turn({ answer: noKey }), turn({ id: 'turn-2', answer: { ...noKey, headline: 'Three offers out' } })],
    });
    const onOpenTab = jest.fn();
    render(<AssistantCanvas pack={pack} onOpenTab={onOpenTab} />);
    expect(screen.getByText('Whole workspace · 1,600 reqs · 80,000 candidates · last 90 days')).toBeTruthy();
    expect(screen.getByText('AI off')).toBeTruthy();
    expect(screen.queryByText(/No AI key is set/)).toBeNull();
    for (const article of screen.getAllByRole('article')) expect(within(article).getByText('Built-in')).toBeTruthy();
    // guidance-12: the header says how to turn AI on, as the page drawer does.
    fireEvent.click(screen.getByRole('button', { name: 'Add a key' }));
    expect(onOpenTab).toHaveBeenCalledWith('ai-settings');
  });

  it('explains the takes, the lanes and Built-in in its help drawer', () => {
    setAssistant();
    render(<AssistantCanvas pack={pack} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show help' }));
    for (const term of ['Quick take', 'What to do next', 'Deep dive', 'Built-in']) expect(screen.getAllByText(term).length).toBeGreaterThan(0);
  });

  it('asks a question the drawer handed over, once, after the workspace pack is in scope', () => {
    handOffQuestion('Which reqs are stalled?', 'quick');
    const assistant = setAssistant();
    const order: string[] = [];
    assistant.setWorkspacePack.mockImplementation(() => order.push('pack'));
    assistant.ask.mockImplementation(() => order.push('ask'));
    const { unmount } = render(<AssistantCanvas pack={pack} />);
    expect(assistant.ask).toHaveBeenCalledWith('Which reqs are stalled?', 'quick');
    expect(order.slice(0, 2)).toEqual(['pack', 'ask']);
    unmount();

    // Read once: the next visit asks nothing.
    const again = setAssistant();
    render(<AssistantCanvas pack={pack} />);
    expect(again.ask).not.toHaveBeenCalled();
  });

  it('badges a deep turn as deep', () => {
    setAssistant({ thread: [turn({ lane: 'deep', mode: 'deep-dive', answer: modelAnswer('Two reqs are stalled') })] });
    render(<AssistantCanvas pack={pack} />);
    expect(within(screen.getByRole('article')).getByText('Deep')).toBeTruthy();
  });

  it('offers no Dig deeper switch with AI off: there is no model to dig with', () => {
    const assistant = setAssistant({ hasKey: false });
    render(<AssistantCanvas pack={pack} />);
    expect(screen.queryByRole('button', { name: /Dig deeper/ })).toBeNull();
    const input = screen.getByLabelText('Ask a question');
    fireEvent.change(input, { target: { value: 'Which reqs are stalled?' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(assistant.ask).toHaveBeenCalledWith('Which reqs are stalled?', 'quick');
  });

  it('names the deep model on the composer switch', () => {
    render(<AssistantCanvas pack={pack} />);
    expect(screen.getByRole('button', { name: 'Dig deeper · claude-opus-5' })).toBeTruthy();
  });

  it('offers a retry on a failed turn', () => {
    const assistant = setAssistant({
      thread: [turn({ answer: null, status: 'error', error: 'The model timed out.' })],
    });
    render(<AssistantCanvas pack={pack} />);
    expect(screen.getByText('The model timed out.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(assistant.regenerate).toHaveBeenCalledWith('turn-1');
  });

  it('lists the thread as recent questions, newest first, each with its lane', () => {
    setAssistant({
      thread: [
        turn({ id: 'a', question: 'Which reqs are stalled?', answer: modelAnswer('a') }),
        turn({ id: 'b', question: 'What is my forecast gap?', lane: 'deep', answer: modelAnswer('b') }),
      ],
    });
    render(<AssistantCanvas pack={pack} />);
    const recent = screen.getByText('Recent questions').parentElement as HTMLElement;
    const listed = Array.from(recent.querySelectorAll('button')).map((b) => b.textContent);
    expect(listed).toEqual(['DeepWhat is my forecast gap?', 'QuickWhich reqs are stalled?']);
  });

  it('re-asks a recent question on its own lane when it is clicked', () => {
    const assistant = setAssistant({ thread: [turn({ id: 'a', question: 'Where is the leak?', lane: 'deep' })] });
    render(<AssistantCanvas pack={pack} />);
    const recent = screen.getByText('Recent questions').parentElement as HTMLElement;
    fireEvent.click(recent.querySelectorAll('button')[0]);
    expect(assistant.ask).toHaveBeenCalledWith('Where is the leak?', 'deep');
  });

  it('sends a typed question on Enter, on the quick lane by default', () => {
    const assistant = setAssistant();
    render(<AssistantCanvas pack={pack} />);
    const input = screen.getByLabelText('Ask a question');
    fireEvent.change(input, { target: { value: 'Why is time to fill high?' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(assistant.ask).toHaveBeenCalledWith('Why is time to fill high?', 'quick');
  });

  it('sends the deep lane once "Dig deeper" is pressed', () => {
    const assistant = setAssistant();
    render(<AssistantCanvas pack={pack} />);
    fireEvent.click(screen.getByRole('button', { name: /Dig deeper/ }));
    const input = screen.getByLabelText('Ask a question');
    fireEvent.change(input, { target: { value: 'Where is the pipeline leaking?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send question' }));
    expect(assistant.ask).toHaveBeenCalledWith('Where is the pipeline leaking?', 'deep');
  });

  it('writes a newline on Shift+Enter and never sends mid-composition', () => {
    const assistant = setAssistant();
    render(<AssistantCanvas pack={pack} />);
    const input = screen.getByLabelText('Ask a question');
    fireEvent.change(input, { target: { value: 'Recruiting question' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(assistant.ask).not.toHaveBeenCalled();
  });

  it('clears the conversation only once there is one', () => {
    const empty = setAssistant();
    const { unmount } = render(<AssistantCanvas pack={pack} />);
    expect(screen.queryByRole('button', { name: 'Clear conversation' })).toBeNull();
    expect(empty.clearThread).not.toHaveBeenCalled();
    unmount();

    const assistant = setAssistant({ thread: [turn()] });
    render(<AssistantCanvas pack={pack} />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear conversation' }));
    expect(assistant.clearThread).toHaveBeenCalled();
  });

  it('says to import data, and locks the composer, before there is any', () => {
    render(<AssistantCanvas pack={pack} hasData={false} />);
    expect(screen.getByText('Import data to get started')).toBeTruthy();
    expect((screen.getByLabelText('Ask a question') as HTMLTextAreaElement).disabled).toBe(true);
  });
});

describe('AssistantCanvas carried thread', () => {
  const carried = {
    scopeId: 'overview',
    label: 'Overview',
    turns: [
      turn({ id: 'page-1', mode: 'what-next', question: 'What to do next', answer: answer('Chase two offers') }),
      turn({ id: 'page-2', question: 'Which hiring managers are slowest to give feedback?', answer: answer('Two HMs sit on feedback') }),
    ],
  };

  it('shows the page conversation the user walked in with, above its own thread', () => {
    setAssistant({ carried, thread: [turn({ id: 'ws-1', question: 'Which reqs are stalled?' })] });
    render(<AssistantCanvas pack={pack} />);

    const section = screen.getByRole('region', { name: 'Continuing from Overview' });
    expect(within(section).getByText('Continuing from Overview')).toBeTruthy();
    expect(within(section).getByRole('heading', { name: 'Chase two offers' })).toBeTruthy();
    expect(within(section).getByText('Which hiring managers are slowest to give feedback?')).toBeTruthy();
    // The workspace thread is still the live one, underneath.
    const live = screen.getAllByRole('article').slice(carried.turns.length);
    expect(within(live[0]).getByText('Which reqs are stalled?')).toBeTruthy();
  });

  it('carries no retry: the page turns are there to read, not to re-run', () => {
    setAssistant({ carried });
    render(<AssistantCanvas pack={pack} />);
    const section = screen.getByRole('region', { name: 'Continuing from Overview' });
    expect(within(section).queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('leaves out a carried turn that never finished', () => {
    setAssistant({
      carried: { ...carried, turns: [turn({ id: 'page-3', question: 'Still running', answer: null, status: 'pending' })] },
    });
    render(<AssistantCanvas pack={pack} />);
    expect(screen.queryByText('Continuing from Overview')).toBeNull();
  });

  it('clears the carried section on request', () => {
    const assistant = setAssistant({ carried });
    render(<AssistantCanvas pack={pack} />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(assistant.clearCarried).toHaveBeenCalled();
  });

  it('sends a follow-up to the workspace scope, not the page it carried', () => {
    const assistant = setAssistant({ carried });
    render(<AssistantCanvas pack={pack} />);
    const input = screen.getByLabelText('Ask a question');
    fireEvent.change(input, { target: { value: 'And across the workspace?' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(assistant.ask).toHaveBeenCalledWith('And across the workspace?', 'quick');
    expect(assistant.setWorkspacePack).toHaveBeenCalledWith(pack, undefined);
  });
});

describe('AssistantCanvas header', () => {
  it('says the data in play on the line under the title, above the shell\'s own line, and no question on the page', () => {
    render(
      <SubViewHeaderNoticeContext.Provider value={<p>Export data pack: summary numbers only.</p>}>
        <AssistantCanvas pack={pack} />
      </SubViewHeaderNoticeContext.Provider>,
    );
    const heading = screen.getByRole('heading', { level: 1, name: 'Ask PlatoVue' });
    expect(screen.queryByText('Ask a question about your data')).toBeNull();
    const scope = screen.getByText('Whole workspace · 1,600 reqs · 80,000 candidates · last 90 days');
    const caption = screen.getByText('Export data pack: summary numbers only.');
    expect(heading.compareDocumentPosition(scope) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(scope.compareDocumentPosition(caption) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('puts the page\'s own actions in the header even with an empty thread', () => {
    setAssistant({ thread: [] });
    render(<AssistantCanvas pack={pack} headerActions={<button type="button">Export data pack</button>} />);
    const exportButton = screen.getByRole('button', { name: 'Export data pack' });
    const heading = screen.getByRole('heading', { level: 1, name: 'Ask PlatoVue' });
    expect(heading.compareDocumentPosition(exportButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear conversation' })).toBeNull();
  });
});
