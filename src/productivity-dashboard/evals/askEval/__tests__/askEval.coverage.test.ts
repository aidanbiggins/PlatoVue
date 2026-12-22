/**
 * @jest-environment <rootDir>/src/productivity-dashboard/evals/askEval/utcEnvironment.js
 */
/**
 * The question set covers what Ask offers: every built-in intent at least
 * twice, every canvas starter, and every phrase the help list suggests, each
 * routed to the intent it promises. A new intent, starter or help phrase
 * without a question here fails, so the eval grows with the product.
 */
import { ALL_HANDLERS, generateHelpResponse, matchIntent } from '../../../services/askIntentService';
import { STARTER_QUESTIONS } from '../../../components/v2/assistant/assistantQuestions';
import type { AskFactPack } from '../../../types/askTypes';
import { buildEvalFixture, EVAL_AS_OF } from '../fixture';
import { ASK_EVAL_SET } from '../questions';

jest.mock('../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: () => null, resetForecastingWorker: () => undefined }));

let pack: AskFactPack;

beforeAll(() => {
  jest.useFakeTimers('modern');
  jest.setSystemTime(EVAL_AS_OF);
  pack = buildEvalFixture().pack;
});

afterAll(() => {
  jest.useRealTimers();
});

/** The phrases the help list suggests, with outreach on so its line shows too. */
function helpPhrases(): string[] {
  const withOutreach = { ...pack, outreach: { ...(pack.outreach ?? {}), status: 'ok', available: true } } as AskFactPack;
  const md = generateHelpResponse(withOutreach).answer_markdown;
  return Array.from(md.matchAll(/\*\*"([^"]+)"\*\*/g)).map(m => m[1]);
}

describe('Ask eval coverage', () => {
  it('gives every question a unique id', () => {
    const ids = ASK_EVAL_SET.map(q => q.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });

  it('asks every built-in intent at least two ways', () => {
    const thin = ALL_HANDLERS
      .map(h => h.intent_id)
      .filter(id => ASK_EVAL_SET.filter(q => q.intent === id).length < 2);
    expect(thin).toEqual([]);
  });

  it('asks every canvas starter', () => {
    const asked = new Set(ASK_EVAL_SET.map(q => q.question));
    expect(STARTER_QUESTIONS.map(s => s.question).filter(q => !asked.has(q))).toEqual([]);
  });

  it('asks every help-list phrase, and each routes to the intent its question names', () => {
    const phrases = helpPhrases();
    expect(phrases.length).toBeGreaterThanOrEqual(15);
    const problems: string[] = [];
    for (const phrase of phrases) {
      const q = ASK_EVAL_SET.find(item => item.question === phrase);
      if (!q) {
        problems.push(`"${phrase}" is not in the question set`);
        continue;
      }
      if (!q.intent) {
        problems.push(`"${phrase}" (${q.id}) names no intent`);
        continue;
      }
      // A routing miss already recorded as a known gap is the deterministic test's to track.
      if (q.knownGap) continue;
      const routed = matchIntent(phrase, ALL_HANDLERS)?.intent_id ?? null;
      if (routed !== q.intent) problems.push(`"${phrase}" routes to ${routed ?? 'no intent'}, its question expects ${q.intent}`);
    }
    expect(problems).toEqual([]);
  });

  it('marks every question with a no-model expectation that fits its kind', () => {
    const problems = ASK_EVAL_SET
      .filter(q => q.expect.kind === 'refuse' && q.lanes.deterministic === 'answer')
      .map(q => `${q.id}: a refuse item cannot expect an answer on the no-model lane`);
    expect(problems).toEqual([]);
  });
});
