/** A draft with no text must say it failed, never open as an empty message. */
import { generateDraftMessage } from '../velocityCopilotService';
import { sendAiRequest } from '../aiService';
import type { AiProviderConfig } from '../../types/aiTypes';
import type { AICopilotInsight } from '../../types/velocityCopilotTypes';

jest.mock('../aiService', () => ({ sendAiRequest: jest.fn() }));

const insight: AICopilotInsight = {
  id: 'i1', title: 'Slow feedback', severity: 'P1', claim: 'Feedback takes 6 days.',
  why_now: 'Two offers are waiting.', recommended_actions: ['Ask for scorecards'], citations: [],
};
const config = { provider: 'openai', model: 'gpt-5.2', apiKey: 'k', maxTokens: 4096 } as AiProviderConfig;

const reply = (content: string, finish_reason: string) =>
  (sendAiRequest as jest.Mock).mockResolvedValue({ content, finish_reason, usage: {} });

it('says the draft failed when the model returns no text', async () => {
  reply('', 'max_tokens');
  const draft = await generateDraftMessage(insight, 'Recruiter', 'slack', config);
  expect(draft.body).toBe('[Draft generation failed] Feedback takes 6 days.');
});

it('uses the reply when there is one', async () => {
  reply('Please send scorecards.', 'stop');
  expect((await generateDraftMessage(insight, 'Recruiter', 'slack', config)).body).toBe('Please send scorecards.');
});
