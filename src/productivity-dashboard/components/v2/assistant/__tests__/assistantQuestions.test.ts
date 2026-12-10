import { matchIntent, ALL_HANDLERS } from '../../../../services/askIntentService';
import { STARTER_QUESTIONS } from '../assistantQuestions';

describe('starter questions', () => {
  it('keeps the neutral wording routed to the intents the old wording reached', () => {
    const intentFor = (q: string) => matchIntent(q, ALL_HANDLERS)?.intent_id;
    expect(intentFor('What needs attention this week?')).toBe('whats_on_fire');
    expect(intentFor('What is driving time to offer?')).toBe('why_time_to_offer');
    expect(intentFor('Which hiring managers are slowest to give feedback?')).toBe('why_hm_latency');
  });

  it('every starter reaches a deterministic intent', () => {
    for (const { question } of STARTER_QUESTIONS) {
      expect(matchIntent(question, ALL_HANDLERS)).not.toBeNull();
    }
  });
});
