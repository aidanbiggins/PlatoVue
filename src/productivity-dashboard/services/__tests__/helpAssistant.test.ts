/**
 * Help questions (runHelpAssistant): only article text and the question
 * leave; the answer cites articles; a marker naming no article is dropped;
 * with no key, a failure or "not covered", the matching articles come back
 * with the reason.
 */
import { buildHelpFallback, HELP_NO_KEY_REASON, runHelpAssistant, type HelpExcerpt } from '../assistantService';
import { sendAiRequest } from '../aiService';

jest.mock('../aiService', () => ({ sendAiRequest: jest.fn() }));
const send = sendAiRequest as jest.Mock;

const excerpts: HelpExcerpt[] = [
  { id: 'held-interviews', title: 'What counts as a held interview', text: 'A held interview is completed, held or recorded by scorecard only.' },
  { id: 'settings-counting-rules', title: 'Counting rules', text: 'An admin turns scorecard-only interviews off in Counting rules.' },
];
const config = { provider: 'openai', apiKey: 'test-key', model: 'gpt-x', aiEnabled: true } as never;

describe('runHelpAssistant', () => {
  it('without a key, lists the matching articles and says why', async () => {
    const answer = await runHelpAssistant({ question: 'what is a held interview', excerpts, aiConfig: null });
    expect(answer.used_fallback).toBe(true);
    expect(answer.fallback_reason).toBe(HELP_NO_KEY_REASON);
    const links = answer.blocks.find(b => b.type === 'links') as { items: { tab: string; params?: Record<string, string> }[] };
    expect(links.items.map(i => i.params?.article)).toEqual(['held-interviews', 'settings-counting-rules']);
    expect(send).not.toHaveBeenCalled();
  });

  it('sends only the articles and the question, and cites the articles it used', async () => {
    send.mockResolvedValueOnce({ content: 'A held interview is one that happened [1].\n\n- Turn scorecard-only off in Counting rules [2].\n- Ignore this [7].', usage: { input_tokens: 10, output_tokens: 5 } });
    const answer = await runHelpAssistant({ question: 'what is a held interview', excerpts, aiConfig: config });
    const [, messages, opts] = send.mock.calls[0];
    expect(messages).toHaveLength(1);
    expect(messages[0].content).toContain('[1] What counts as a held interview');
    expect(messages[0].content).toContain('Question: what is a held interview');
    expect(opts.systemPrompt).toContain('Use ONLY the help articles');
    expect(answer.used_fallback).toBe(false);
    expect(answer.headline).toBe('A held interview is one that happened.');
    const md = answer.blocks.find(b => b.type === 'markdown') as { text: string };
    expect(md.text).toContain('[2]');
    expect(md.text).not.toContain('[7]');
    expect(answer.citations.map(c => [c.ref, c.key_path])).toEqual([['[1]', 'help:held-interviews'], ['[2]', 'help:settings-counting-rules']]);
  });

  it('says so when the articles do not cover the question', async () => {
    send.mockResolvedValueOnce({ content: 'NOT_COVERED', usage: { input_tokens: 10, output_tokens: 1 } });
    const answer = await runHelpAssistant({ question: 'how do I export to payroll', excerpts, aiConfig: config });
    expect(answer.used_fallback).toBe(true);
    expect(answer.fallback_reason).toMatch(/does not answer that yet/);
  });

  it('falls back to the articles when the provider fails', async () => {
    send.mockResolvedValueOnce({ content: '', error: { message: 'rate limited' } });
    const answer = await runHelpAssistant({ question: 'held', excerpts, aiConfig: config });
    expect(answer.used_fallback).toBe(true);
    expect(answer.blocks.some(b => b.type === 'links')).toBe(true);
  });

  it('with no matching article, sends nothing', async () => {
    const answer = await runHelpAssistant({ question: 'zzz', excerpts: [], aiConfig: config });
    expect(send).not.toHaveBeenCalled();
    expect(answer.headline).toBe('No help article matches');
    expect(buildHelpFallback([], 'x').blocks).toHaveLength(1);
  });
});
