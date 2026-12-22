/**
 * @jest-environment <rootDir>/src/productivity-dashboard/evals/askEval/utcEnvironment.js
 */
/**
 * The Ask eval, no-model lane: every question in the set, answered with no AI
 * key (runAssistant with aiConfig null, the deterministic intents over the
 * fixture's pack), then graded.
 *
 * Gates:
 * - no wrong answer, except questions marked knownGap; a known gap that now
 *   passes fails too, so its mark comes off in the change that fixed it;
 * - every grade at or above baseline.json (a ratchet; it moves only with
 *   `npm run eval:ask -- --update-baseline`);
 * - no terminology slip and no candidate name in any answer;
 * - the pack has no PII violations, and every golden and oracle still agrees
 *   with the data.
 *
 * Runs in UTC on a fake clock (utcEnvironment.js), so it reads the same in
 * any timezone and on any day.
 */
import * as fs from 'fs';
import * as path from 'path';
import { runAssistant } from '../../../services/assistantService';
import { ALL_HANDLERS, handleDeterministicQuery, matchIntent } from '../../../services/askIntentService';
import { resolveKeyPath } from '../../../services/askFactPackService';
import { buildSimpleFactPack } from '../../../services/askFactPackService';
import { attentionRolesSection, withAttentionRolesSection } from '../../../services/askAttentionRoles';
import { buildOpenReqStatus } from '../../../services/openReqBuild';
import { BRIEF_LIST_TOP, buildPhoneBrief } from '../../../services/phoneBriefService';
import { attentionRoles } from '../../../components/v2/phone/PhoneScreens';
import { matchesOpenReqDimensions } from '../../../services/openReqPresentation';
import { prepareOrgRows } from '../../../../shared/prepareOrgRows';
import { scopeDateRange } from '../../../../shared/assistantPackJob';
import type { AskFactPack } from '../../../types/askTypes';
import type { AssistantAnswer } from '../../../types/assistantTypes';
import { buildEvalFixture, EVAL_AS_OF, EVAL_ORG_ID, EVAL_ORG_NAME, EVAL_SCOPE, evalRawRows, evalStoredConfig, type EvalFixture } from '../fixture';
import { ASK_EVAL_SET, ATTENTION_ROLE_TITLES, type EvalQuestion } from '../questions';
import { ORACLES } from '../oracles';
import { GRADE_RANK, gradeAnswer, lintAnswer, numberMatches, toNumber, type Grade, type GradeResult } from '../grade';

// The forecasting worker needs import.meta, which Jest cannot load; the pack never runs it.
jest.mock('../../../workers/forecastingWorkerLoader', () => ({ getForecastingWorker: () => null, resetForecastingWorker: () => undefined }));

const BASELINE_PATH = path.join(__dirname, '..', 'baseline.json');
const UPDATE_BASELINE = process.env.ASK_EVAL_UPDATE_BASELINE === '1';

interface Baseline {
  about: string;
  as_of: string;
  summary: Record<string, number>;
  grades: Record<string, Grade>;
}

interface Run extends GradeResult {
  q: EvalQuestion;
  routed: string | null;
  /** Citations the intent wrote, and how many survived the resolver. */
  citationsWritten: number;
  citationsKept: number;
}

let fx: EvalFixture;
const runs: Run[] = [];

beforeAll(async () => {
  jest.useFakeTimers('modern');
  jest.setSystemTime(EVAL_AS_OF);
  fx = buildEvalFixture();
  for (const q of ASK_EVAL_SET) {
    if (q.lanes.deterministic === 'skip') continue;
    const routed = matchIntent(q.question, ALL_HANDLERS)?.intent_id ?? null;
    const answer = await runAssistant({
      mode: 'question',
      lane: 'quick',
      question: q.question,
      scope: { kind: 'workspace', pack: fx.pack },
      aiConfig: null,
    });
    const written = handleDeterministicQuery(q.question, fx.pack, EVAL_AS_OF).citations.length;
    const result = gradeAnswer(q, answer, {
      lane: 'deterministic',
      routedIntent: q.intent === undefined ? undefined : routed,
      candidateNames: fx.candidateNames,
    });
    runs.push({ ...result, q, routed, citationsWritten: written, citationsKept: answer.citations.length });
  }
});

afterAll(() => {
  jest.useRealTimers();
});

const isPass = (grade: Grade) => grade !== 'wrong';
const describeRun = (r: Run) => `${r.q.id} [${r.grade}] "${r.q.question}" -> ${r.notes.join('; ') || 'ok'}`;

function summarize(list: Run[]): Record<string, number> {
  const count = (g: Grade) => list.filter(r => r.grade === g).length;
  const passed = list.filter(r => isPass(r.grade)).length;
  return {
    questions: list.length,
    cited: count('cited'),
    correct: count('correct'),
    refused: count('refused'),
    wrong: count('wrong'),
    known_gaps: list.filter(r => r.q.knownGap).length,
    pass_rate_pct: list.length ? Math.round((1000 * passed) / list.length) / 10 : 0,
  };
}

function readBaseline(): Baseline | null {
  try {
    return JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8')) as Baseline;
  } catch {
    return null;
  }
}

describe('Ask eval: no-model lane on the example data', () => {
  it('runs in UTC on the pinned clock', () => {
    expect(new Date(0).getTimezoneOffset()).toBe(0);
    expect(new Date().toISOString()).toBe(EVAL_AS_OF.toISOString());
  });

  it('builds the fixture pack with no PII', () => {
    expect(fx.violations).toEqual([]);
    expect(fx.pack.meta.org_name).toBe(EVAL_ORG_NAME);
    expect(fx.pack.meta.org_id).toBe(EVAL_ORG_ID);
    expect(fx.pack.meta.generated_at).toBe(EVAL_AS_OF.toISOString());
  });

  it('every golden value still matches the pack at its key path', () => {
    const mismatches: string[] = [];
    for (const q of ASK_EVAL_SET) {
      if (q.expect.kind !== 'value') continue;
      const keyPath = q.expect.key_paths[0];
      let actual = resolveKeyPath(fx.pack, keyPath);
      if (actual && typeof actual === 'object' && 'value' in actual) actual = actual.value;
      const ok = typeof q.expect.value === 'string'
        ? actual === q.expect.value
        : toNumber(actual) !== null && numberMatches(toNumber(actual) as number, q.expect.value, undefined, q.expect.tolerance ?? 0);
      if (!ok) mismatches.push(`${q.id}: expected ${q.expect.value} at ${keyPath}, the pack has ${JSON.stringify(actual)}. The example data or the pack changed: check by hand before editing the golden.`);
    }
    expect(mismatches).toEqual([]);
  });

  it('every oracle recount from the rows agrees with its golden', () => {
    const problems: string[] = [];
    for (const [id, oracle] of Object.entries(ORACLES)) {
      const q = ASK_EVAL_SET.find(item => item.id === id);
      if (!q || (q.expect.kind !== 'value')) {
        problems.push(`${id}: no value question with this id`);
        continue;
      }
      const counted = oracle(fx);
      if (counted !== q.expect.value) problems.push(`${id}: the rows count ${counted}, the golden says ${q.expect.value}`);
    }
    expect(problems).toEqual([]);
    expect(Object.keys(ORACLES).length).toBeGreaterThanOrEqual(10);
  });

  it('checks for real names: the example data has full candidate names, and the check catches one', () => {
    const fullNames = fx.candidateNames.filter(name => name.trim().split(/\s+/).length >= 2);
    expect(fullNames.length).toBeGreaterThan(50);
    expect(lintAnswer(`Offer out to ${fullNames[0]} this week`, fx.candidateNames)).toEqual(['a candidate name from the example data appears in the answer']);
  });

  it('names the roles needing attention as the phone\'s Today lists them, on the server pack and the /ask canvas pack', async () => {
    // The phone's path: the Open Req build over the loaded store at the
    // clock, the whole workspace in the master filters (useEntityBrief's
    // 'all' scope, none set), the brief, then Today's "Roles needing
    // attention" rule and cut.
    const store = prepareOrgRows(evalRawRows(fx.rows), evalStoredConfig(fx.rows));
    const build = buildOpenReqStatus(store, store.config, EVAL_AS_OF);
    const filters = { dateRange: { startDate: fx.window.start, endDate: fx.window.end }, useWeighted: false, normalizeByLoad: false };
    const rows = build.inventory.filter(row => matchesOpenReqDimensions(row, filters));
    const brief = buildPhoneBrief({ rows, evidenceFor: build.pipelineEvidence, config: store.config, requisitions: store.requisitions, users: store.users, owedScorecards: null });
    const phone = attentionRoles(brief.roles).slice(0, BRIEF_LIST_TOP);

    // The /ask canvas pack: the page's whole-dataset pack plus the section read off the same brief.
    const canvasPack: AskFactPack = withAttentionRolesSection(buildSimpleFactPack({
      requisitions: store.requisitions,
      candidates: store.candidates,
      events: store.events,
      users: store.users,
      aiEnabled: false,
      dataHealthScore: 0,
      stageMapping: store.config.stageMapping,
      slaPolicies: store.config.slaPolicies,
      filters: { dateRange: scopeDateRange(EVAL_SCOPE, EVAL_AS_OF) },
      now: EVAL_AS_OF,
    }), attentionRolesSection(brief));

    // Role names in the order the answer's roles section lists them ("1. **Title** - ...").
    // Only that section: the server pack also carries the action queue, whose
    // critical actions follow under their own heading in the same numbered form.
    const listed = (answer: AssistantAnswer) => {
      const prose = answer.blocks.map(block => (block.type === 'markdown' ? block.text : '')).join('\n');
      const section = prose.split('### Roles needing attention')[1]?.split('\n###')[0] ?? '';
      return Array.from(section.matchAll(/^\d+\. \*\*(.+?)\*\*/gm)).map(m => m[1]);
    };
    const ask = (question: string, pack: AskFactPack) => runAssistant({ mode: 'question', lane: 'quick', question, scope: { kind: 'workspace', pack }, aiConfig: null });
    const questions = ASK_EVAL_SET.filter(q => q.expect.kind === 'list' && q.expect.items === ATTENTION_ROLE_TITLES);
    expect(questions.map(q => q.id)).toEqual(['starter-attention', 'focus-attention']);

    const titles = phone.map(role => role.row.req.req_title);
    const got: Record<string, unknown> = {
      golden: ATTENTION_ROLE_TITLES,
      serverIds: (fx.pack.attention_roles?.top ?? []).map(role => role.req_id),
      canvasIds: (canvasPack.attention_roles?.top ?? []).map(role => role.req_id),
    };
    const want: Record<string, unknown> = { golden: titles, serverIds: phone.map(role => role.row.req.req_id), canvasIds: phone.map(role => role.row.req.req_id) };
    for (const q of questions) {
      got[`server: ${q.question}`] = listed(await ask(q.question, fx.pack));
      got[`canvas: ${q.question}`] = listed(await ask(q.question, canvasPack));
      want[`server: ${q.question}`] = titles;
      want[`canvas: ${q.question}`] = titles;
    }
    // A fixture with nothing flagged would prove nothing here.
    expect(phone.length).toBeGreaterThan(1);
    expect(got).toEqual(want);
  });

  it('no answer slips on recruiting terms or shows a candidate name', () => {
    const slips = runs.filter(r => r.lint.length > 0).map(r => `${r.q.id}: ${r.lint.join('; ')}`);
    expect(slips).toEqual([]);
  });

  it('has no wrong answer outside the known gaps', () => {
    const wrong = runs.filter(r => r.grade === 'wrong' && !r.q.knownGap).map(describeRun);
    expect(wrong).toEqual([]);
  });

  it('a known gap that now passes loses its mark', () => {
    const fixed = runs.filter(r => r.q.knownGap && isPass(r.grade)).map(r => `${r.q.id} now grades ${r.grade}: remove its knownGap and run \`npm run eval:ask -- --update-baseline\``);
    expect(fixed).toEqual([]);
  });

  it('no grade falls below the baseline', () => {
    const summary = summarize(runs);
    const byTag = new Map<string, Run[]>();
    for (const r of runs) for (const tag of r.q.tags) byTag.set(tag, [...(byTag.get(tag) ?? []), r]);
    const tagLines = Array.from(byTag.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([tag, list]) => `  ${tag.padEnd(14)} ${list.filter(r => isPass(r.grade)).length}/${list.length}`);
    const drops = runs
      .filter(r => r.citationsKept < r.citationsWritten)
      .map(r => `  ${r.q.id}: ${r.citationsWritten - r.citationsKept} of ${r.citationsWritten} citations dropped by the resolver`);
    // eslint-disable-next-line no-console
    console.log([
      `Ask eval (no-model lane): ${summary.questions} questions, pass ${summary.pass_rate_pct}% ` +
        `(cited ${summary.cited}, correct ${summary.correct}, refused ${summary.refused}, wrong ${summary.wrong}, known gaps ${summary.known_gaps})`,
      'By tag:',
      ...tagLines,
      ...(drops.length ? ['Citations the resolver dropped:', ...drops] : []),
      // `npm run eval:ask -- --verbose-grades` lists every question.
      ...(process.env.ASK_EVAL_VERBOSE === '1' ? ['Every question:', ...runs.map(r => `  ${describeRun(r)}${r.q.knownGap ? ' (known gap)' : ''}`)] : []),
    ].join('\n'));

    const current: Record<string, Grade> = Object.fromEntries(runs.map(r => [r.q.id, r.grade]));
    const baseline = readBaseline();

    if (UPDATE_BASELINE) {
      const lowered = baseline
        ? runs.filter(r => baseline.grades[r.q.id] && GRADE_RANK[r.grade] < GRADE_RANK[baseline.grades[r.q.id]]).map(r => r.q.id)
        : [];
      const next: Baseline = {
        about: 'Ask eval no-model grades per question. Written only by `npm run eval:ask -- --update-baseline`; the gate fails when a grade falls below this.',
        as_of: EVAL_AS_OF.toISOString(),
        summary,
        grades: current,
      };
      fs.writeFileSync(BASELINE_PATH, `${JSON.stringify(next, null, 2)}\n`);
      // eslint-disable-next-line no-console
      console.log(`Wrote ${path.basename(BASELINE_PATH)}${lowered.length ? `; LOWERED: ${lowered.join(', ')}` : ''}`);
      return;
    }

    expect(baseline).not.toBeNull();
    const problems: string[] = [];
    for (const r of runs) {
      const was = baseline!.grades[r.q.id];
      if (!was) problems.push(`${r.q.id}: not in baseline.json; run \`npm run eval:ask -- --update-baseline\``);
      else if (GRADE_RANK[r.grade] < GRADE_RANK[was]) problems.push(`${r.q.id}: ${was} -> ${r.grade} (${r.notes.join('; ')})`);
    }
    for (const id of Object.keys(baseline!.grades)) {
      if (!current[id]) problems.push(`${id}: in baseline.json but no longer in the set; update the baseline`);
    }
    expect(problems).toEqual([]);
  });
});
