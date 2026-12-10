/**
 * Regression tests for findings 4 and 5 of the 2026-09-13 adversarial review
 * (docs/assistant-adversarial-review-2026-09-13.md): the reviewer's lifecycle
 * reproductions, asserting the fixed behaviour.
 */
import React, { useEffect } from 'react';
import { act, render } from '@testing-library/react';
import { AssistantProvider, useAssistant, useAssistantRegister, AssistantContextValue } from '../useSoWhat';
import { runAssistant } from '../../services/assistantService';
import type { AiProviderConfig } from '../../types/aiTypes';
import type { AskFactPack } from '../../types/askTypes';
import type { PageFactPack } from '../../types/soWhatTypes';
import type { AssistantAnswer } from '../../types/assistantTypes';

jest.mock('../../services/assistantService', () => ({
  runAssistant: jest.fn(),
  modelForLane: () => ({ model: 'review-model', source: 'setting' }),
}));
const mockedRun = runAssistant as jest.MockedFunction<typeof runAssistant>;

const config = { provider: 'openai', apiKey: 'synthetic', model: 'review-model' } as AiProviderConfig;
const reply: AssistantAnswer = { headline: 'Organization A confidential result', blocks: [], citations: [], suggested_questions: [], usage: null, used_fallback: false, dropped: [], generated_at: '2026-09-13T00:00:00Z' };
const page = (id: string): PageFactPack => ({ page_id: id, page_label: id, data: {}, generated_at: '2026-09-13T00:00:00Z', valid_key_paths: [], filter_context: {}, data_quality: 'HIGH', sample_sizes: {} });
const workspace = (org: string) => ({ meta: { org_id: org } } as unknown as AskFactPack);
let context: AssistantContextValue;

function Probe({ pagePack, workspacePack }: { pagePack: PageFactPack | null; workspacePack: AskFactPack | null }) {
  useAssistantRegister(pagePack);
  context = useAssistant();
  const { setWorkspacePack } = context;
  // The canvas's real lifecycle: cleanup passes null before the next pack.
  useEffect(() => {
    setWorkspacePack(workspacePack);
    return () => setWorkspacePack(null);
  }, [workspacePack, setWorkspacePack]);
  return null;
}

function Harness(props: React.ComponentProps<typeof Probe>) {
  return <AssistantProvider aiConfig={config} isAiEnabled><Probe {...props} /></AssistantProvider>;
}

beforeEach(() => { mockedRun.mockReset(); mockedRun.mockResolvedValue(reply); });

test('4A. a workspace pack rebuilt through the canvas effect cleanup marks the answer stale', async () => {
  const view = render(<Harness pagePack={null} workspacePack={workspace('org-a')} />);
  await act(async () => { context.ask('Original question'); });
  expect(context.thread[0].stale).toBeUndefined();
  view.rerender(<Harness pagePack={null} workspacePack={workspace('org-a')} />);
  expect(context.thread[0].stale).toBe(true);
});

test("4A'. another organization's workspace starts with nothing said about the last one", async () => {
  const view = render(<Harness pagePack={null} workspacePack={workspace('org-a')} />);
  await act(async () => { context.ask('Organization A question'); });
  view.rerender(<Harness pagePack={null} workspacePack={workspace('org-b')} />);
  expect(context.thread).toEqual([]);
  await act(async () => { context.ask('Organization B question'); });
  const request = mockedRun.mock.calls[1][0];
  expect((request.scope?.pack as { meta: { org_id: string } }).meta.org_id).toBe('org-b');
  expect(request.history).toEqual([]);
});

test('4B. page A, then B, then a rebuilt A: the old take is stale and the mode runs again', async () => {
  const view = render(<Harness pagePack={page('overview')} workspacePack={null} />);
  await act(async () => { context.runMode('quick-take'); });
  view.rerender(<Harness pagePack={page('recruiter')} workspacePack={null} />);
  view.rerender(<Harness pagePack={page('overview')} workspacePack={null} />);
  expect(context.thread[0].stale).toBe(true);
  await act(async () => { context.runMode('quick-take'); });
  expect(mockedRun).toHaveBeenCalledTimes(2);
  expect(mockedRun.mock.calls[1][0].scope?.kind).toBe('page');
});

test('4B. an answer sent before the round trip lands marked stale, not lost', async () => {
  let resolve: (a: AssistantAnswer) => void = () => {};
  mockedRun.mockImplementation(() => new Promise<AssistantAnswer>((r) => { resolve = r; }));
  const view = render(<Harness pagePack={page('overview')} workspacePack={null} />);
  act(() => { context.runMode('quick-take'); });
  view.rerender(<Harness pagePack={page('recruiter')} workspacePack={null} />);
  view.rerender(<Harness pagePack={page('overview')} workspacePack={null} />);
  await act(async () => { resolve(reply); });
  expect(context.thread[0].status).toBe('done');
  expect(context.thread[0].stale).toBe(true);
});

test('5. the conversation carried to the canvas goes to the model as history', async () => {
  const view = render(<Harness pagePack={page('overview')} workspacePack={null} />);
  await act(async () => { context.ask('Compare our two slowest recruiters'); });
  view.rerender(<Harness pagePack={null} workspacePack={workspace('org-a')} />);
  expect(context.carried?.turns).toHaveLength(1);
  await act(async () => { context.ask('What should the second person do next?'); });
  const request = mockedRun.mock.calls[1][0];
  expect(request.scope?.kind).toBe('workspace');
  expect(request.history?.map((t) => t.question)).toEqual(['Compare our two slowest recruiters']);
});
