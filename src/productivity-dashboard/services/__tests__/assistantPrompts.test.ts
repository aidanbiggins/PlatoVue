/**
 * assistantPrompts — what the model is told, and where.
 *
 * The contract: everything that does not change per question lives in the
 * SYSTEM prompt (so the provider can cache it) and the mode and question live
 * in the user message; the schema names every block type; and the key-path list
 * is generated from the pack, so it can never drift from the data.
 */

import {
  MISSING_DATA_RULE,
  MODE_INSTRUCTIONS,
  PAGE_COACHING_CONTEXT,
  buildAssistantSystemPrompt,
  buildDeepPlanPrompt,
  buildHistoryMessages,
  buildKeyPathList,
  buildRepairPrompt,
  buildUserMessage,
  parseDeepPlan,
  parseModelOutput,
} from '../assistantPrompts';
import type { AssistantScope, AssistantTurn } from '../../types/assistantTypes';
import type { PageFactPack } from '../../types/soWhatTypes';
import type { AskFactPack } from '../../types/askTypes';

// ─────────────────────────────────────────────────────────────
// Fixtures
// ─────────────────────────────────────────────────────────────

const PAGE_DATA = {
  kpis: { median_ttf: { value: 52, n: 30 }, bottleneck: 'HM_SCREEN', missing: null },
  velocity: { hires_by_month: [{ month: '2026-01', hires: 3 }, { month: '2026-02', hires: 5 }] },
  empties: [],
};

function pageScope(): AssistantScope {
  const pack: PageFactPack = {
    page_id: 'command-center',
    page_label: 'Command Center',
    generated_at: '2026-09-13T00:00:00.000Z',
    data: PAGE_DATA,
    valid_key_paths: [],
    filter_context: {},
    data_quality: 'HIGH',
    sample_sizes: {},
  };
  return { kind: 'page', pack };
}

function workspaceScope(): AssistantScope {
  return { kind: 'workspace', pack: { control_tower: { kpis: { median_ttf: { value: 61 } } } } as unknown as AskFactPack };
}

// ─────────────────────────────────────────────────────────────
// Key path list
// ─────────────────────────────────────────────────────────────

describe('buildKeyPathList', () => {
  const lines = buildKeyPathList(PAGE_DATA);

  it('lists a scalar with the value it holds', () => {
    expect(lines).toContain('kpis.median_ttf.value = 52');
    expect(lines).toContain('kpis.bottleneck = "HM_SCREEN"');
    expect(lines).toContain('kpis.missing = null');
  });

  it('marks a list with [] and names the fields each row carries', () => {
    const listLine = lines.find(l => l.startsWith('velocity.hires_by_month[]'));
    expect(listLine).toBeDefined();
    expect(listLine).toContain('a list of 2 rows');
    expect(listLine).toContain('month, hires');
    expect(lines).toContain('velocity.hires_by_month[0] — the first row');
  });

  it('says when a list is empty rather than pretending it has rows', () => {
    expect(lines).toContain('empties[] — an empty list');
  });

  it('stops rather than walking forever', () => {
    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 40; i++) deep = { [`level${i}`]: deep };
    expect(() => buildKeyPathList(deep)).not.toThrow();
    expect(buildKeyPathList(deep).length).toBeGreaterThan(0);
  });
});

// ─────────────────────────────────────────────────────────────
// System prompt: the cacheable half
// ─────────────────────────────────────────────────────────────

describe('buildAssistantSystemPrompt', () => {
  const prompt = buildAssistantSystemPrompt({ scope: pageScope(), pack: pageScope().pack, sections: ['kpis', 'velocity'] });

  it('names every block type in the schema', () => {
    for (const type of ['markdown', 'metrics', 'table', 'chart', 'callout', 'actions', 'links']) {
      expect(prompt).toContain(`"type": "${type}"`);
    }
  });

  it('spells out that the model points and the app plots', () => {
    expect(prompt).toContain('THE MODEL POINTS, THE APP PLOTS');
    expect(prompt).toContain('KEY PATHS ONLY');
    expect(prompt).toContain('AVAILABLE KEY PATHS');
  });

  it('tells the model replies are so far, and that outreach has no role', () => {
    expect(prompt).toContain('Replies for weeks with people still in sequences are so far; never call them a drop.');
    expect(prompt).toContain('Outreach has no role: never tie it to a requisition, business unit or hire, or name it as the cause of a hiring result.');
  });

  it('tells the model how to read a week that is still running, rates, and how many sources to cite', () => {
    expect(prompt).toContain('week_in_progress: true is the week still running');
    expect(prompt).toContain('a stored 0.9028 is "90%"');
    expect(prompt).toContain('at most three [N] markers on one sentence');
    expect(prompt).toContain('never the letter N');
    expect(prompt).toContain('never "You made [1] offers"');
    expect(prompt).toContain('a pass rate is not an accept rate');
    expect(prompt).toContain('never a different thing');
  });

  it('carries the doctrine: signal, explanation or decision, and never invent a number', () => {
    expect(prompt).toContain('SIGNAL');
    expect(prompt).toContain('EXPLANATION');
    expect(prompt).toContain('DECISION');
    expect(prompt).toContain('NEVER invent a number');
    expect(prompt).toContain('Immediate (<7 days)');
  });

  it('carries the recruiting words rule', () => {
    expect(prompt).toContain('The candidate declines an offer');
    expect(prompt).toContain('declined a candidate');
  });

  it('carries the page coaching context for this page id', () => {
    expect(prompt).toContain(PAGE_COACHING_CONTEXT['command-center']);
  });

  it('carries the data and the generated key paths', () => {
    expect(prompt).toContain('DATA — Command Center (data quality: HIGH)');
    expect(prompt).toContain('"median_ttf"');
    expect(prompt).toContain('kpis.median_ttf.value = 52');
  });

  it('holds nothing that changes per question — no mode, no question', () => {
    expect(prompt).not.toContain('QUICK TAKE');
    expect(prompt).not.toContain('QUESTION:');
    // Two different turns on the same page produce the identical system prompt,
    // which is the whole point of caching it.
    const again = buildAssistantSystemPrompt({ scope: pageScope(), pack: pageScope().pack, sections: ['kpis', 'velocity'] });
    expect(again).toBe(prompt);
  });

  it('names the workspace sections in scope for the workspace pack', () => {
    const ws = buildAssistantSystemPrompt({ scope: workspaceScope(), pack: workspaceScope().pack, sections: ['control_tower'] });
    expect(ws).toContain('sections in scope: control_tower');
    expect(ws).toContain('control_tower.kpis.median_ttf.value = 61');
  });

  it('says so rather than inventing paths when the pack is empty', () => {
    const empty = buildAssistantSystemPrompt({ scope: { kind: 'workspace', pack: {} as AskFactPack }, pack: {} });
    expect(empty).toContain('this data set is empty');
  });

  it('survives an unserializable pack', () => {
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    expect(() => buildAssistantSystemPrompt({ scope: workspaceScope(), pack: cyclic })).not.toThrow();
  });
});

// ─────────────────────────────────────────────────────────────
// User message: the per-turn half
// ─────────────────────────────────────────────────────────────

describe('buildUserMessage', () => {
  it('carries the mode instruction and nothing else for a page mode', () => {
    const msg = buildUserMessage('quick-take');
    expect(msg).toContain(MODE_INSTRUCTIONS['quick-take']);
    expect(msg).not.toContain('QUESTION:');
  });

  it('asks for a table or a chart when the turn is a question', () => {
    expect(MODE_INSTRUCTIONS.question).toContain('return a table');
    expect(MODE_INSTRUCTIONS.question).toContain('return a chart');
  });

  it('asks a deep dive for the shape of the problem and a root cause', () => {
    expect(MODE_INSTRUCTIONS['deep-dive']).toContain('SHAPE');
    expect(MODE_INSTRUCTIONS['deep-dive']).toContain('root cause');
  });

  it('holds a what-next to actions plus supporting metrics', () => {
    expect(MODE_INSTRUCTIONS['what-next']).toContain('actions block');
    expect(MODE_INSTRUCTIONS['what-next']).toContain('metrics block');
  });

  it('carries the question and the plan when there is one', () => {
    const msg = buildUserMessage('question', 'Why is time to fill up?', {
      sections: ['velocity'],
      sub_questions: ['Where is the wait?'],
      comparisons: ['Prior quarter'],
    });
    expect(msg).toContain('QUESTION: Why is time to fill up?');
    expect(msg).toContain('- Where is the wait?');
    expect(msg).toContain('- Prior quarter');
  });

  it('falls back to the question instruction for an unknown mode', () => {
    expect(buildUserMessage('nonsense' as never)).toContain(MODE_INSTRUCTIONS.question);
  });

  it('tells every mode that a gap in the data carries no citation and stays short', () => {
    // A live deep dive listed what the pack did not contain and put [N] markers
    // on it. There is no key path for a gap, so the validator deleted the
    // markers and left bare claims about missing data.
    expect(MISSING_DATA_RULE).toContain('never put a [N] marker on it');
    expect(MISSING_DATA_RULE).toContain('ONE short sentence');
    expect(MISSING_DATA_RULE).toContain('Every number you DO write in prose still needs its [N] marker');

    for (const mode of ['quick-take', 'what-next', 'deep-dive', 'question'] as const) {
      expect(MODE_INSTRUCTIONS[mode]).toContain(MISSING_DATA_RULE);
    }
    expect(buildUserMessage('deep-dive')).toContain(MISSING_DATA_RULE);
  });
});

describe('buildHistoryMessages', () => {
  function turn(id: string, headline: string): AssistantTurn {
    return {
      id,
      mode: 'question',
      lane: 'quick',
      question: `question ${id}`,
      status: 'done',
      scope_id: 'command-center',
      asked_at: '2026-09-13T00:00:00.000Z',
      answer: {
        headline,
        blocks: [],
        citations: [{ ref: '[1]', key_path: 'kpis.median_ttf.value', label: 'TTF', value: 52 }],
        suggested_questions: [],
        usage: null,
        used_fallback: false,
        dropped: [],
        generated_at: '2026-09-13T00:00:00.000Z',
      },
    };
  }

  it('keeps only the last four answered turns, trimmed to headline and cited paths', () => {
    const history = ['1', '2', '3', '4', '5', '6'].map(id => turn(id, `headline ${id}`));
    const messages = buildHistoryMessages(history);
    expect(messages).toHaveLength(8);
    expect(messages[0].content).toBe('question 3');
    expect(messages[1].content).toContain('headline 3');
    expect(messages[1].content).toContain('cited: kpis.median_ttf.value');
  });

  it('skips turns that never produced an answer', () => {
    const pending = { ...turn('1', 'x'), status: 'pending' as const, answer: null };
    expect(buildHistoryMessages([pending])).toEqual([]);
  });

  it('survives no history', () => {
    expect(buildHistoryMessages(undefined)).toEqual([]);
    expect(buildHistoryMessages([])).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────
// Deep lane call 1 and call 3
// ─────────────────────────────────────────────────────────────

describe('buildDeepPlanPrompt', () => {
  const { systemPrompt, userMessage } = buildDeepPlanPrompt('Why are offers slipping?', workspaceScope(), [
    'meta',
    'control_tower',
    'velocity',
  ]);

  it('asks for sections, sub questions and comparisons as JSON', () => {
    expect(systemPrompt).toContain('"sections"');
    expect(systemPrompt).toContain('"sub_questions"');
    expect(systemPrompt).toContain('"comparisons"');
  });

  it('lists the sections it may choose from and sends no data', () => {
    expect(systemPrompt).toContain('- control_tower');
    expect(systemPrompt).not.toContain('median_ttf');
  });

  it('carries the question in the user message', () => {
    expect(userMessage).toContain('QUESTION: Why are offers slipping?');
  });

  it('names the page in the section menu for page scope', () => {
    const page = buildDeepPlanPrompt('anything', pageScope(), ['kpis']);
    expect(page.systemPrompt).toContain('Command Center');
  });
});

describe('parseDeepPlan', () => {
  it('reads a plain JSON plan', () => {
    expect(parseDeepPlan('{"sections":["velocity"],"sub_questions":["a"],"comparisons":["b"]}')).toEqual({
      sections: ['velocity'],
      sub_questions: ['a'],
      comparisons: ['b'],
    });
  });

  it('reads a fenced plan and caps the lists', () => {
    const plan = parseDeepPlan('```json\n{"sections":["a","b","c","d","e","f","g","h","i","j"],"sub_questions":["1","2","3","4"]}\n```');
    expect(plan?.sections).toHaveLength(8);
    expect(plan?.sub_questions).toHaveLength(3);
    expect(plan?.comparisons).toEqual([]);
  });

  it('returns null for anything it cannot use', () => {
    expect(parseDeepPlan('not json')).toBeNull();
    expect(parseDeepPlan('{}')).toBeNull();
    expect(parseDeepPlan('')).toBeNull();
    expect(parseDeepPlan(null)).toBeNull();
    expect(parseDeepPlan('{"sections":[1,2,null]}')).toBeNull();
  });
});

describe('buildRepairPrompt', () => {
  it('lists only what failed and forbids changing anything else', () => {
    const prompt = buildRepairPrompt(
      ['Citation [1] says 91 but kpis.median_ttf.value is 52.'],
      [{ type: 'chart', reason: "chart 'Hires by month' pointed at velocity.hires, which is not a list" }]
    );
    expect(prompt).toContain("chart 'Hires by month' pointed at velocity.hires");
    expect(prompt).toContain('Citation [1] says 91');
    expect(prompt).toContain('Change nothing else');
  });

  it('survives empty lists', () => {
    expect(() => buildRepairPrompt([], [])).not.toThrow();
  });
});

// ─────────────────────────────────────────────────────────────
// Output parsing
// ─────────────────────────────────────────────────────────────

describe('parseModelOutput', () => {
  it('reads plain JSON, fenced JSON, and JSON after a sentence', () => {
    expect(parseModelOutput('{"headline":"a"}')).toEqual({ headline: 'a' });
    expect(parseModelOutput('```json\n{"headline":"b"}\n```')).toEqual({ headline: 'b' });
    expect(parseModelOutput('Here you go:\n{"headline":"c"}\nHope that helps.')).toEqual({ headline: 'c' });
  });

  it('returns null for anything that is not an object', () => {
    expect(parseModelOutput('[1,2,3]')).toBeNull();
    expect(parseModelOutput('just prose')).toBeNull();
    expect(parseModelOutput('')).toBeNull();
    expect(parseModelOutput(undefined)).toBeNull();
  });
});
