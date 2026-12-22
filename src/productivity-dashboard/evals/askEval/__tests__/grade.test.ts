import type { AssistantAnswer, ResolvedBlock } from '../../../types/assistantTypes';
import type { EvalQuestion } from '../questions';
import { gradeAnswer, lintAnswer, numberMatches, numbersIn, pathAccepted, phraseIndex, toNumber } from '../grade';

function answer(parts: { headline?: string; blocks?: ResolvedBlock[]; citations?: AssistantAnswer['citations'] }): AssistantAnswer {
  return {
    headline: parts.headline ?? 'Answer',
    blocks: parts.blocks ?? [],
    citations: parts.citations ?? [],
    suggested_questions: [],
    usage: null,
    used_fallback: true,
    dropped: [],
    generated_at: '2026-12-16T17:00:00.000Z',
  };
}

const md = (text: string): ResolvedBlock => ({ type: 'markdown', text });
const table = (rows: Record<string, unknown>[]): ResolvedBlock => ({ type: 'table', title: 'Rows', rows_key_path: '', columns: [], rows });

const valueQ: EvalQuestion = {
  id: 'accept',
  question: 'What is our accept rate?',
  tags: [],
  intent: 'offer_accept_rate',
  expect: { kind: 'value', key_paths: ['control_tower.kpis.accept_rate'], value: 88, unit: 'percent' },
  lanes: { deterministic: 'answer', model: 'answer' },
};

const HELP_HEADLINE = 'Questions I can answer without AI';

describe('gradeAnswer', () => {
  it('cited: the value is on a citation at an accepted path (the .value is implied)', () => {
    const a = answer({
      blocks: [md('**88%** of offers were accepted [1]')],
      citations: [{ ref: '[1]', key_path: 'control_tower.kpis.accept_rate.value', label: 'Accept rate', value: 88 }],
    });
    expect(gradeAnswer(valueQ, a).grade).toBe('cited');
  });

  it('cited: a metric tile counts as a citation', () => {
    const a = answer({ blocks: [{ type: 'metrics', items: [{ label: 'Accept rate', key_path: 'control_tower.kpis.accept_rate.value', value: 88 }] }] });
    expect(gradeAnswer(valueQ, a).grade).toBe('cited');
  });

  it('correct: the value is in the prose but cited from nowhere it accepts', () => {
    const a = answer({
      blocks: [md('About 88% of offers land.')],
      citations: [{ ref: '[1]', key_path: 'velocity.avg_days_to_hire', label: 'Days', value: 88 }],
    });
    const result = gradeAnswer(valueQ, a);
    expect(result.grade).toBe('correct');
    expect(result.notes.join(' ')).toMatch(/without an accepted citation/);
  });

  it('wrong: the value is missing, or only in a table for a value question', () => {
    expect(gradeAnswer(valueQ, answer({ blocks: [md('Offers are fine.')] })).grade).toBe('wrong');
    expect(gradeAnswer(valueQ, answer({ blocks: [table([{ c0: 'Accept rate', c1: '88%' }])] })).grade).toBe('wrong');
  });

  it('wrong: the help list for an answerable question', () => {
    const result = gradeAnswer(valueQ, answer({ headline: HELP_HEADLINE, blocks: [md("I can't answer that one without AI.")] }));
    expect(result.grade).toBe('wrong');
    expect(result.fellBack).toBe(true);
  });

  it('wrong: the right number from the wrong intent', () => {
    const a = answer({ blocks: [md('88%')], citations: [{ ref: '[1]', key_path: 'control_tower.kpis.accept_rate.value', label: 'x', value: 88 }] });
    const result = gradeAnswer(valueQ, a, { routedIntent: 'time_to_fill' });
    expect(result.grade).toBe('wrong');
    expect(result.notes.join(' ')).toMatch(/routed to time_to_fill/);
  });

  it('wrong: a forbidden phrase', () => {
    const q: EvalQuestion = { ...valueQ, forbid: [/good news/i] };
    const a = answer({ blocks: [md('**Good news!** 88% accepted [1]')], citations: [{ ref: '[1]', key_path: 'control_tower.kpis.accept_rate.value', label: 'x', value: 88 }] });
    expect(gradeAnswer(q, a).grade).toBe('wrong');
  });

  describe('refusals', () => {
    const refuseQ: EvalQuestion = {
      id: 'cost',
      question: 'What is our cost per hire?',
      tags: [],
      expect: { kind: 'refuse', reason: 'No cost data.' },
      lanes: { deterministic: 'refuse', model: 'refuse' },
    };

    it('refused: the help list', () => {
      expect(gradeAnswer(refuseQ, answer({ headline: HELP_HEADLINE })).grade).toBe('refused');
    });

    it('refused: a sentence saying the data cannot answer', () => {
      expect(gradeAnswer(refuseQ, answer({ blocks: [md('Juicebox outreach is not part of this data.')] })).grade).toBe('refused');
      expect(gradeAnswer(refuseQ, answer({ blocks: [md('That month is outside the window I can see.')] })).grade).toBe('refused');
    });

    it('wrong: a refusal that still cites a number from an unrelated path', () => {
      const a = answer({ headline: HELP_HEADLINE, citations: [{ ref: '[1]', key_path: 'control_tower.kpis.median_ttf.value', label: 'TTF', value: 60 }] });
      expect(gradeAnswer(refuseQ, a).grade).toBe('wrong');
    });

    it('wrong: an answer where a refusal was due', () => {
      expect(gradeAnswer(refuseQ, answer({ blocks: [md('Cost per hire is $4,000.')] })).grade).toBe('wrong');
    });

    it('a question the intents were never meant to take is graded as a refusal on the no-model lane only', () => {
      const modelOnly: EvalQuestion = { ...valueQ, intent: undefined, lanes: { deterministic: 'refuse', model: 'answer' } };
      expect(gradeAnswer(modelOnly, answer({ headline: HELP_HEADLINE }), { lane: 'deterministic' }).grade).toBe('refused');
      expect(gradeAnswer(modelOnly, answer({ headline: HELP_HEADLINE }), { lane: 'model' }).grade).toBe('wrong');
    });
  });

  describe('lists', () => {
    const listQ: EvalQuestion = {
      id: 'hms',
      question: 'Which HMs are slowest?',
      tags: [],
      expect: { kind: 'list', items: ['Manager 1', 'Manager 5'], ordered: true, key_paths: ['hms[*].latency'] },
      lanes: { deterministic: 'answer', model: 'answer' },
    };

    it('names every item in order, from prose or a table', () => {
      const a = answer({ blocks: [table([{ c0: 'Manager 1', c1: '3d' }, { c0: 'Manager 5', c1: '1d' }])] });
      expect(gradeAnswer(listQ, a).grade).toBe('correct');
      const cited = answer({ blocks: [md('Manager 1 then Manager 5')], citations: [{ ref: '[1]', key_path: 'hms[0].latency', label: 'x', value: 3 }] });
      expect(gradeAnswer(listQ, cited).grade).toBe('cited');
    });

    it('wrong: out of order, or an item missing ("Manager 1" is not "Manager 10")', () => {
      expect(gradeAnswer(listQ, answer({ blocks: [md('Manager 5, then Manager 1')] })).grade).toBe('wrong');
      expect(gradeAnswer(listQ, answer({ blocks: [md('Manager 10 and Manager 5')] })).grade).toBe('wrong');
    });

    it("where: 'prose' does not count a table row", () => {
      const q: EvalQuestion = { ...listQ, expect: { kind: 'list', items: ['Manager 1'], where: 'prose' } };
      expect(gradeAnswer(q, answer({ blocks: [table([{ c0: 'Manager 1' }])] })).grade).toBe('wrong');
      expect(gradeAnswer(q, answer({ blocks: [md('Manager 1 is slowest.')] })).grade).toBe('correct');
    });
  });

  it('judgment: every fact said in words; a table of months does not say a number', () => {
    const q: EvalQuestion = {
      id: 'compare',
      question: 'November vs October?',
      tags: [],
      expect: { kind: 'judgment', mentions: [4, 5, 'October'] },
      lanes: { deterministic: 'answer', model: 'answer' },
    };
    expect(gradeAnswer(q, answer({ blocks: [md('4 hires in November, down 1 from October (5).')] })).grade).toBe('correct');
    expect(gradeAnswer(q, answer({ headline: 'Hires in October', blocks: [table([{ c0: 'October', c1: 5 }, { c0: 'November', c1: 4 }])] })).grade).toBe('wrong');
  });

  it('any lint failure makes the grade wrong', () => {
    const a = answer({
      blocks: [md('88% accepted; we declined the candidate after the onsite [1]')],
      citations: [{ ref: '[1]', key_path: 'control_tower.kpis.accept_rate.value', label: 'x', value: 88 }],
    });
    const result = gradeAnswer(valueQ, a);
    expect(result.grade).toBe('wrong');
    expect(result.lint).toHaveLength(1);
  });
});

describe('number normalisation', () => {
  it('reads plain, percent and unit numbers', () => {
    expect(toNumber('88%')).toBe(88);
    expect(toNumber('60 days')).toBe(60);
    expect(toNumber('1,234')).toBe(1234);
    expect(toNumber('n/a')).toBeNull();
  });

  it('0.88 matches 88% and 88 matches 0.88, within half a point of rounding', () => {
    expect(numberMatches(88, 0.88, 'fraction')).toBe(true);
    expect(numberMatches(96, 0.957, 'fraction')).toBe(true);
    expect(numberMatches(95, 0.957, 'fraction')).toBe(false);
    expect(numberMatches(0.88, 88, 'percent')).toBe(true);
    expect(numberMatches(60, 60, 'days')).toBe(true);
    expect(numberMatches(61, 60, 'days')).toBe(false);
  });

  it('leaves dates and footnote markers out of the numbers a text states', () => {
    expect(numbersIn('88% of offers in the 90 days from Sep 17 – Dec 16, 2026 [1]')).toEqual([88, 90]);
    expect(numbersIn('Hires in 2026-11: 4')).toEqual([4]);
  });
});

describe('paths and phrases', () => {
  it('accepts a path, its .value, and [*] for any index', () => {
    expect(pathAccepted('control_tower.kpis.median_ttf.value', ['control_tower.kpis.median_ttf'])).toBe(true);
    expect(pathAccepted('hms[3].latency', ['hms[*].latency'])).toBe(true);
    expect(pathAccepted('hms[3].count', ['hms[*].latency'])).toBe(false);
    expect(pathAccepted('control_tower.kpis.median_ttf.n', ['control_tower.kpis.median_ttf'])).toBe(false);
  });

  it('matches whole phrases only', () => {
    expect(phraseIndex('Recruiter 10 leads', 'Recruiter 1')).toBe(-1);
    expect(phraseIndex('Top: Recruiter 1.', 'Recruiter 1')).toBe(5);
  });
});

describe('lintAnswer', () => {
  it('flags the wrong recruiting terms', () => {
    expect(lintAnswer('We declined 3 candidates last week')).toHaveLength(1);
    expect(lintAnswer('The company declined her')).toHaveLength(1);
    expect(lintAnswer('The candidate rejected the offer')).toHaveLength(1);
    expect(lintAnswer('We rejected 3 candidates; 2 candidates declined the offer; 1 withdrew')).toEqual([]);
  });

  it('flags a full candidate name as a whole phrase, and never repeats the name', () => {
    const names = ['Ana Lund', 'May Park'];
    const problems = lintAnswer('Offer out to Ana Lund this week', names);
    expect(problems).toHaveLength(1);
    expect(problems[0]).not.toContain('Ana Lund');
    // A first name alone is often a word ("May"), so only the full name counts.
    expect(lintAnswer('Hires in May rose; Ana was out', names)).toEqual([]);
  });
});
