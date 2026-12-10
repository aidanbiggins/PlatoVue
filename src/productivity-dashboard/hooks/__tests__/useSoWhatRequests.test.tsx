/**
 * The assistant's thread lifecycle.
 *
 * The rules this file holds to: a turn appears the moment it is asked; a page
 * mode is answered once per scope; each scope keeps its own thread, so walking
 * away and back shows the answers that page already has; a pack that changed
 * under a thread drops it; an answer that arrives after the scope moved on is
 * thrown away rather than shown against the wrong page; and the page thread the
 * user walked away from is carried, so the canvas can show it.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { SoWhatProvider, useAssistant, useSoWhatRegister } from '../useSoWhat';
import { modelForLane, runAssistant } from '../../services/assistantService';
import type { AiProviderConfig } from '../../types/aiTypes';
import type { AskFactPack } from '../../types/askTypes';
import type { AssistantAnswer } from '../../types/assistantTypes';
import type { PageFactPack } from '../../types/soWhatTypes';

// CRA sets `resetMocks: true`, so implementations are re-established per test.
jest.mock('../../services/assistantService', () => ({
  runAssistant: jest.fn(),
  // The lane labels come from the real rule; only the network call is faked.
  modelForLane: jest.requireActual('../../services/assistantService').modelForLane,
}));
const mockedRun = runAssistant as jest.MockedFunction<typeof runAssistant>;

const config = { provider: 'openai', apiKey: 'test-only', model: 'test-model' } as AiProviderConfig;

const firstPack: PageFactPack = {
  page_id: 'first', page_label: 'First page', generated_at: '2026-09-13T00:00:00Z',
  data: {}, valid_key_paths: [], filter_context: {}, data_quality: 'HIGH', sample_sizes: {},
};
const secondPack: PageFactPack = { ...firstPack, page_id: 'second', page_label: 'Second page' };
const refreshedFirstPack: PageFactPack = { ...firstPack };
const workspacePack = { meta: { org_name: 'Acme' } } as unknown as AskFactPack;

function answer(headline: string): AssistantAnswer {
  return {
    headline, blocks: [], citations: [], suggested_questions: [],
    usage: null, used_fallback: false, dropped: [], generated_at: '2026-09-13T00:00:00Z',
  };
}

let resolvers: Array<(value: AssistantAnswer) => void>;

beforeEach(() => {
  resolvers = [];
  mockedRun.mockImplementation(() => new Promise<AssistantAnswer>((resolve) => { resolvers.push(resolve); }));
});

async function settle(index: number, headline: string) {
  await act(async () => { resolvers[index](answer(headline)); });
}

function Controls() {
  const assistant = useAssistant();
  return (
    <>
      <button onClick={() => assistant.open()}>Open</button>
      <button onClick={assistant.close}>Close</button>
      <button onClick={() => assistant.runMode('quick-take')}>Quick</button>
      <button onClick={() => assistant.runMode('deep-dive')}>Deep</button>
      <button onClick={() => assistant.ask('why is TTF up?')}>Ask</button>
      <button onClick={() => assistant.ask('dig into TTF', 'deep')}>Ask deep</button>
      <button onClick={() => assistant.regenerate(assistant.thread[0]?.id ?? 'missing')}>Regenerate first</button>
      <button onClick={assistant.clearThread}>Clear</button>
      <button onClick={assistant.clearCarried}>Clear carried</button>
      <button onClick={() => assistant.setWorkspacePack(workspacePack)}>Register workspace</button>
      <output data-testid="panel">{assistant.panelState}</output>
      <output data-testid="scope">{assistant.scopeId}</output>
      <output data-testid="label">{assistant.pageLabel ?? ''}</output>
      <output data-testid="has-scope">{String(assistant.hasScope)}</output>
      <output data-testid="pending">{String(assistant.pending)}</output>
      <output data-testid="error">{assistant.lastError ?? ''}</output>
      <output data-testid="last-page">{assistant.lastPageScopeId ?? ''}</output>
      <output data-testid="carried">
        {assistant.carried
          ? `${assistant.carried.label}: ${assistant.carried.turns.map((turn) => turn.answer?.headline ?? '-').join(', ')}`
          : ''}
      </output>
      <output data-testid="models">{`${assistant.quickModel ?? '-'}/${assistant.deepModel ?? '-'}`}</output>
      <output data-testid="thread">
        {assistant.thread.map((turn) => `${turn.mode}/${turn.lane}/${turn.status}/${turn.answer?.headline ?? '-'}${turn.stale ? '/stale' : ''}`).join(' | ')}
      </output>
    </>
  );
}

function Page({ pack }: { pack: PageFactPack | null }) {
  useSoWhatRegister(pack);
  return null;
}

function Harness({ pack = firstPack as PageFactPack | null }: { pack?: PageFactPack | null }) {
  return (
    <SoWhatProvider aiConfig={config} isAiEnabled>
      <Page pack={pack} />
      <Controls />
    </SoWhatProvider>
  );
}

const thread = () => screen.getByTestId('thread').textContent;

describe('assistant scope', () => {
  it('takes its scope from the page that registered a pack', () => {
    render(<Harness />);
    expect(screen.getByTestId('scope').textContent).toBe('first');
    expect(screen.getByTestId('label').textContent).toBe('First page');
    expect(screen.getByTestId('has-scope').textContent).toBe('true');
  });

  it('has no scope, and asks nothing, when no page registered one', () => {
    render(<Harness pack={null} />);
    expect(screen.getByTestId('scope').textContent).toBe('none');
    expect(screen.getByTestId('has-scope').textContent).toBe('false');
    fireEvent.click(screen.getByText('Quick'));
    expect(mockedRun).not.toHaveBeenCalled();
  });

  it('falls back to the workspace pack the canvas registers', () => {
    render(<Harness pack={null} />);
    act(() => { fireEvent.click(screen.getByText('Register workspace')); });
    expect(screen.getByTestId('scope').textContent).toBe('workspace');
    expect(screen.getByTestId('label').textContent).toBe('');

    fireEvent.click(screen.getByText('Quick'));
    expect(mockedRun.mock.calls[0][0].scope).toEqual({ kind: 'workspace', pack: workspacePack });
  });

  it('prefers the page pack over the workspace pack', () => {
    render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Register workspace')); });
    expect(screen.getByTestId('scope').textContent).toBe('first');
  });
});

describe('assistant turns', () => {
  it('appends a pending turn and fills it in when the answer lands', async () => {
    render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    expect(thread()).toBe('quick-take/quick/pending/-');
    expect(screen.getByTestId('pending').textContent).toBe('true');

    await settle(0, 'Two reqs are stalled');
    expect(thread()).toBe('quick-take/quick/done/Two reqs are stalled');
    expect(screen.getByTestId('pending').textContent).toBe('false');
  });

  it('runs deep dive on the deep lane and a typed question on the quick lane', async () => {
    render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Deep')); });
    expect(mockedRun.mock.calls[0][0].lane).toBe('deep');

    act(() => { fireEvent.click(screen.getByText('Ask')); });
    expect(mockedRun.mock.calls[1][0].lane).toBe('quick');
    expect(mockedRun.mock.calls[1][0].question).toBe('why is TTF up?');

    act(() => { fireEvent.click(screen.getByText('Ask deep')); });
    expect(mockedRun.mock.calls[2][0].lane).toBe('deep');

    await settle(0, 'A');
    await settle(1, 'B');
    await settle(2, 'C');
    expect(thread()).toBe('deep-dive/deep/done/A | question/quick/done/B | question/deep/done/C');
  });

  it('answers each page mode once per scope and reuses the cached turn', async () => {
    render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'Cached quick take');

    act(() => { fireEvent.click(screen.getByText('Quick')); });
    expect(mockedRun).toHaveBeenCalledTimes(1);
    expect(thread()).toBe('quick-take/quick/done/Cached quick take');

    act(() => { fireEvent.click(screen.getByText('Deep')); });
    expect(mockedRun).toHaveBeenCalledTimes(2);
  });

  it('re-runs one turn in place when asked to regenerate', async () => {
    render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'First take');

    act(() => { fireEvent.click(screen.getByText('Regenerate first')); });
    expect(thread()).toBe('quick-take/quick/pending/-');
    await settle(1, 'Second take');
    expect(thread()).toBe('quick-take/quick/done/Second take');
  });

  it('turns a rejected request into a turn the user can retry', async () => {
    mockedRun.mockRejectedValueOnce(new Error('network failure'));
    render(<Harness />);
    await act(async () => { fireEvent.click(screen.getByText('Quick')); });
    expect(thread()).toBe('quick-take/quick/error/-');
    expect(screen.getByTestId('error').textContent).toBe('network failure');
  });

  it('clears the thread on request', async () => {
    render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'A take');
    act(() => { fireEvent.click(screen.getByText('Clear')); });
    expect(thread()).toBe('');
  });

  it('sends the answered turns of this scope as history', async () => {
    render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'A take');
    act(() => { fireEvent.click(screen.getByText('Ask')); });
    expect(mockedRun.mock.calls[1][0].history).toHaveLength(1);
    expect(mockedRun.mock.calls[1][0].history?.[0].answer?.headline).toBe('A take');
  });
});

describe('assistant threads per scope', () => {
  it('keeps one thread per page and shows it again on the way back', async () => {
    const view = render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'First page take');

    view.rerender(<Harness pack={secondPack} />);
    expect(screen.getByTestId('scope').textContent).toBe('second');
    expect(thread()).toBe('');

    view.rerender(<Harness pack={firstPack} />);
    expect(thread()).toBe('quick-take/quick/done/First page take');
  });

  it('keeps the thread when the same page rebuilds its pack, marks it stale, and answers the mode afresh', async () => {
    const view = render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'Take on stale numbers');

    // A sync tick or a trip to another tab rebuilds the pack: the answer stays
    // readable, flagged, and the same mode asked again runs on the new numbers.
    view.rerender(<Harness pack={refreshedFirstPack} />);
    expect(screen.getByTestId('scope').textContent).toBe('first');
    expect(thread()).toBe('quick-take/quick/done/Take on stale numbers/stale');

    act(() => { fireEvent.click(screen.getByText('Quick')); });
    expect(mockedRun).toHaveBeenCalledTimes(2);
    await settle(1, 'Take on fresh numbers');
    expect(thread()).toBe('quick-take/quick/done/Take on stale numbers/stale | quick-take/quick/done/Take on fresh numbers');
  });

  it('drops the stale mark when a turn is asked again', async () => {
    const view = render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'Take on stale numbers');
    view.rerender(<Harness pack={refreshedFirstPack} />);
    expect(thread()).toBe('quick-take/quick/done/Take on stale numbers/stale');

    act(() => { fireEvent.click(screen.getByText('Regenerate first')); });
    expect(thread()).toBe('quick-take/quick/pending/-');
    await settle(1, 'Take on fresh numbers');
    expect(thread()).toBe('quick-take/quick/done/Take on fresh numbers');
  });

  it('keeps an answer that lands after the user moved to another page, in that page\'s thread', async () => {
    const view = render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });

    view.rerender(<Harness pack={secondPack} />);
    await settle(0, 'Answer about the first page');

    // Not this page's thread…
    expect(thread()).toBe('');
    // …but it is waiting on the page it was asked about.
    view.rerender(<Harness pack={firstPack} />);
    expect(thread()).toBe('quick-take/quick/done/Answer about the first page');
  });

  it('lands an answer sent before the same page rebuilt its pack, marked stale rather than lost', async () => {
    // A Greenhouse sync tick recomputes the metrics while the model is still
    // answering: the pack is rebuilt mid-flight. The answer must still arrive.
    const view = render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    view.rerender(<Harness pack={refreshedFirstPack} />);
    expect(thread()).toBe('quick-take/quick/pending/-');
    await settle(0, 'Answer from the older numbers');
    expect(thread()).toBe('quick-take/quick/done/Answer from the older numbers/stale');
  });

  it('keeps the visible page registered when a keep-alive page mounts inactive', () => {
    function Inactive() {
      useSoWhatRegister(firstPack, false);
      return null;
    }
    render(
      <SoWhatProvider aiConfig={config} isAiEnabled>
        <Page pack={secondPack} />
        <Inactive />
        <Controls />
      </SoWhatProvider>,
    );
    expect(screen.getByTestId('label').textContent).toBe('Second page');
  });
});

describe('assistant panel state', () => {
  it('opens and closes without touching the thread', async () => {
    render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    fireEvent.click(screen.getByText('Open'));
    expect(screen.getByTestId('panel').textContent).toBe('open');

    fireEvent.click(screen.getByText('Close'));
    expect(screen.getByTestId('panel').textContent).toBe('closed');

    // A request that finishes after the drawer closed still completes its turn,
    // and does not reopen the drawer.
    await settle(0, 'Answered while closed');
    expect(screen.getByTestId('panel').textContent).toBe('closed');
    expect(thread()).toBe('quick-take/quick/done/Answered while closed');
  });
});

describe('the thread carried to the canvas', () => {
  const carried = () => screen.getByTestId('carried').textContent;

  it('remembers the page scope after that page unregistered its pack', async () => {
    const view = render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'Two reqs are stalled');

    // The page walks off screen and the canvas registers the workspace pack.
    view.rerender(<Harness pack={null} />);
    act(() => { fireEvent.click(screen.getByText('Register workspace')); });

    expect(screen.getByTestId('scope').textContent).toBe('workspace');
    expect(screen.getByTestId('last-page').textContent).toBe('first');
    expect(carried()).toBe('First page: Two reqs are stalled');
    // The page's own thread is not the live thread any more.
    expect(thread()).toBe('');
  });

  it('carries nothing while the page that owns the thread is still the scope', async () => {
    render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'A take');
    expect(carried()).toBe('');
  });

  it('carries nothing when the page never answered anything', () => {
    const view = render(<Harness />);
    view.rerender(<Harness pack={null} />);
    act(() => { fireEvent.click(screen.getByText('Register workspace')); });
    expect(screen.getByTestId('last-page').textContent).toBe('first');
    expect(carried()).toBe('');
  });

  it('answers a question asked from the canvas out of the workspace pack', async () => {
    const view = render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'A take');

    view.rerender(<Harness pack={null} />);
    act(() => { fireEvent.click(screen.getByText('Register workspace')); });
    act(() => { fireEvent.click(screen.getByText('Ask')); });

    const call = mockedRun.mock.calls[1][0];
    expect(call.scope).toEqual({ kind: 'workspace', pack: workspacePack });
    // The carried page thread is what the user is continuing: it goes as history.
    expect(call.history?.map((t) => t.question)).toEqual(['Quick take']);
  });

  it('drops the carried thread, and the page it came from, on request', async () => {
    const view = render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'A take');

    view.rerender(<Harness pack={null} />);
    act(() => { fireEvent.click(screen.getByText('Register workspace')); });
    act(() => { fireEvent.click(screen.getByText('Clear carried')); });

    expect(carried()).toBe('');
    expect(screen.getByTestId('last-page').textContent).toBe('');
  });

  it('stops carrying a thread once the user walks back into that page', async () => {
    const view = render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'A take');

    view.rerender(<Harness pack={null} />);
    act(() => { fireEvent.click(screen.getByText('Register workspace')); });
    expect(carried()).toBe('First page: A take');

    view.rerender(<Harness pack={firstPack} />);
    expect(carried()).toBe('');
    expect(thread()).toBe('quick-take/quick/done/A take');
  });

  it('carries the page the user came from, not the one before it', async () => {
    const view = render(<Harness />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'First page take');

    view.rerender(<Harness pack={secondPack} />);
    act(() => { fireEvent.click(screen.getByText('Ask')); });
    await settle(1, 'Second page take');
    // A page in scope is the thread, never a carried one.
    expect(carried()).toBe('');

    view.rerender(<Harness pack={null} />);
    act(() => { fireEvent.click(screen.getByText('Register workspace')); });
    expect(carried()).toBe('Second page: Second page take');
  });
});

describe('the models each lane would use', () => {
  it('names the lane models by the service rule: the cheap tier for quick, the configured model for deep', () => {
    render(<Harness />);
    const quick = modelForLane(config, 'quick').model;
    expect(quick).not.toBe('test-model');
    expect(screen.getByTestId('models').textContent).toBe(`${quick}/test-model`);
  });

  it('prefers the per-lane models when they are set', () => {
    render(
      <SoWhatProvider
        aiConfig={{ ...config, quickModel: 'quick-model', deepModel: 'deep-model' }}
        isAiEnabled
      >
        <Page pack={firstPack} />
        <Controls />
      </SoWhatProvider>,
    );
    expect(screen.getByTestId('models').textContent).toBe('quick-model/deep-model');
  });

  it('has no model to name without a config', () => {
    render(
      <SoWhatProvider aiConfig={null} isAiEnabled={false}>
        <Page pack={firstPack} />
        <Controls />
      </SoWhatProvider>,
    );
    expect(screen.getByTestId('models').textContent).toBe('-/-');
  });
});

describe('the rows behind an answer\'s numbers', () => {
  const pageEvidence = {
    forValue: (keyPath: string) => ({ kind: 'none' as const, reason: `page reason for ${keyPath}` }),
    forRow: () => ({ kind: 'none' as const, reason: 'row' }),
  };

  function Probe() {
    const assistant = useAssistant();
    const first = assistant.thread[0];
    const resolution = first ? assistant.evidenceFor(first).forValue('kpis.x') : null;
    return <output data-testid="evidence">{resolution && resolution.kind === 'none' ? resolution.reason : ''}</output>;
  }

  function EvidencePage({ pack }: { pack: PageFactPack }) {
    useSoWhatRegister(pack, true, pageEvidence);
    return null;
  }

  function EvidenceHarness({ pack }: { pack: PageFactPack }) {
    return (
      <SoWhatProvider aiConfig={config} isAiEnabled>
        <EvidencePage pack={pack} />
        <Controls />
        <Probe />
      </SoWhatProvider>
    );
  }

  it('asks the page\'s registered resolver while the answer is current', async () => {
    render(<EvidenceHarness pack={firstPack} />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'Answer');
    expect(screen.getByTestId('evidence').textContent).toBe('page reason for kpis.x');
  });

  it('says the data changed once the page registers a new pack under a finished answer', async () => {
    const { rerender } = render(<EvidenceHarness pack={firstPack} />);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'Answer');
    rerender(<EvidenceHarness pack={{ ...refreshedFirstPack }} />);
    expect(thread()).toContain('/stale');
    expect(screen.getByTestId('evidence').textContent).toContain('data changed');
  });

  it('gives a scope that registered nothing a reason, not a dead number', async () => {
    function Plain() {
      const assistant = useAssistant();
      const first = assistant.thread[0];
      const resolution = first ? assistant.evidenceFor(first).forValue('kpis.x') : null;
      return <output data-testid="plain">{resolution && resolution.kind === 'none' ? resolution.reason : ''}</output>;
    }
    render(<SoWhatProvider aiConfig={config} isAiEnabled><Page pack={firstPack} /><Controls /><Plain /></SoWhatProvider>);
    act(() => { fireEvent.click(screen.getByText('Quick')); });
    await settle(0, 'Answer');
    expect(screen.getByTestId('plain').textContent).toContain('No rows are kept');
  });
});
