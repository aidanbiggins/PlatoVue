/**
 * The Weekly TA Brief's outreach line, in both modes.
 *
 * Deterministic: one line under What changed, from the same facts as the
 * weekly hiring update (last complete UTC week against the synced weeks
 * before it, the agents' share), only when Juicebox is healthy and no role
 * or Source filter is on, and never a decision ask.
 *
 * AI: the narration gets the same numbers with a rule that they are
 * outreach counts, not linked to hires (and may be incomplete, when they
 * may); the number check accepts them; a draft that asks for a decision
 * about outreach falls back, saying why; and the deterministic line stays
 * in the brief beside the AI's insights.
 */
import {
  buildExecReportFactPack,
  execBriefOutreachOf,
  generateDeterministicSummary,
  generateExecBriefMarkdown,
  getValidCitationKeys,
  type ExecReportBuilderContext,
} from '../execReportService';
import { generateExecBriefNarration, validateAIOutput } from '../execBriefNarrationService';
import { buildCommandCenterFactPack, evaluateSectionGates, type CommandCenterContext } from '../commandCenterService';
import { generateUltimateDemo, computeDemoCoverage } from '../ultimateDemoGenerator';
import { DEFAULT_PACK_CONFIG } from '../../types/demoTypes';
import { runPreMortemBatch } from '../preMortemService';
import type { WeeklyOutreachFacts } from '../weeklyOutreachLine';
import type { ExecBriefAIInput, ExecReportFactPack } from '../../types/execReportTypes';

jest.mock('../aiService', () => ({ sendAiRequest: jest.fn() }));

const OK: WeeklyOutreachFacts = {
  state: 'ok', weekOf: '2026-09-21', contacted: 1012, priorWeeksCompared: 4, priorAvgContacted: 1236, changePct: -18,
  repliedSoFar: 94, positiveSoFar: 21, stillInSequences: 550, agentAuto: 610, agentAutoPct: 60, firstWeekSynced: false, mayBeIncomplete: false, recruiterScoped: false, note: null,
};
const LINE = 'Outreach (Juicebox): 1,012 put into outreach in the week of Sep 21, down 18% on the 4-week average of 1,236; 60% by agents with no one approving.';

let base: ExecReportBuilderContext;

/**
 * The demo's dates and the pack's data window follow the clock, and the
 * number check reads every number in the pack, the digits of its date
 * strings included. On the 18th, or the 25th with a 7-day window starting
 * on the 18th, the pack without the outreach line holds an 18, the draft's
 * 18 passes, and the check that it is rejected failed. Every pack here is
 * built on one fixed day. (Jest 27: setSystemTime, not useFakeTimers({ now }).)
 */
const PINNED_NOW = new Date('2026-09-29T15:00:00Z');

afterAll(() => {
  jest.useRealTimers();
});

beforeAll(() => {
  jest.useFakeTimers('modern');
  jest.setSystemTime(PINNED_NOW);
  const bundle = generateUltimateDemo('exec-brief-outreach', DEFAULT_PACK_CONFIG);
  const coverage = computeDemoCoverage(bundle);
  base = {
    commandCenterPack: buildCommandCenterFactPack(demoContext(bundle, coverage)),
    sectionGates: evaluateSectionGates(coverage),
    coverage,
    orgName: 'Acme Corp',
    orgId: 'acme_123',
  };
});

/** The lines of the markdown's What Changed section. */
function whatChanged(pack: ExecReportFactPack): string[] {
  const md = generateExecBriefMarkdown(pack).split('\n');
  const start = md.indexOf('### What Changed');
  const end = md.indexOf('### Risks');
  return md.slice(start + 1, end).filter(Boolean);
}

describe('the brief\'s outreach line (deterministic)', () => {
  it('carries last week\'s team totals and prints one line under What Changed', () => {
    const pack = buildExecReportFactPack({ ...base, outreach: execBriefOutreachOf(OK) });
    expect(pack.outreach).toEqual({
      week_of: '2026-09-21', put_into_outreach: 1012, prior_weeks_compared: 4, prior_average: 1236,
      change_direction: 'down', change_pct: 18, agents_no_one_approving: 610, agents_no_one_approving_pct: 60,
      may_be_incomplete: false, line: LINE,
      note: 'Juicebox counts of people put into outreach; not linked to hires, requisitions or candidates.',
    });
    const lines = whatChanged(pack);
    expect(lines[lines.length - 1]).toBe(`- ▼ ${LINE}`);
    expect(lines.filter(line => line.includes('Outreach (Juicebox)'))).toHaveLength(1);
  });

  it('keeps the line when the week-over-week deltas cannot be computed', () => {
    const blocked = buildExecReportFactPack({ ...base, sectionGates: base.sectionGates.map(g => (g.sectionId === 'cc_changes' ? { ...g, status: 'BLOCKED' as const } : g)), outreach: execBriefOutreachOf(OK) });
    const lines = whatChanged(blocked);
    expect(lines[0]).toMatch(/^_Unavailable/);
    expect(lines).toContain(`- ▼ ${LINE}`);
  });

  it('is level or plain when that is what the numbers say', () => {
    expect(execBriefOutreachOf({ ...OK, changePct: 0 })).toMatchObject({ change_direction: 'level', change_pct: 0 });
    const plain = execBriefOutreachOf({ ...OK, priorWeeksCompared: 0, priorAvgContacted: null, changePct: null });
    expect(plain).toMatchObject({ change_direction: null, change_pct: null, line: 'Outreach (Juicebox): 1,012 put into outreach in the week of Sep 21; 60% by agents with no one approving.' });
    expect(whatChanged(buildExecReportFactPack({ ...base, outreach: plain })))
      .toContain(`- — ${plain!.line}`);
  });

  it('has no line unless the facts are ok: a role or Source filter, an unknown week, no connection, a demo', () => {
    for (const facts of [
      { ...OK, state: 'filtered_out' as const, contacted: null, weekOf: null, note: 'Juicebox outreach has no role, so Function does not narrow it.' },
      { ...OK, state: 'unavailable' as const, contacted: null, weekOf: null, note: 'Juicebox needs a fresh sign-in.' },
      { ...OK, state: 'not_connected' as const, contacted: null, weekOf: null },
      null,
    ]) {
      const pack = buildExecReportFactPack({ ...base, outreach: execBriefOutreachOf(facts) });
      expect('outreach' in pack).toBe(false);
      expect(generateExecBriefMarkdown(pack)).not.toContain('Juicebox');
    }
  });

  it('names the pipeline when What Changed has nothing else to say beside the line', () => {
    const quiet = (outreach: ReturnType<typeof execBriefOutreachOf>) => ({ ...buildExecReportFactPack({ ...base, outreach }), changes: { available: true, deltas: [] } } as ExecReportFactPack);
    expect(whatChanged(quiet(execBriefOutreachOf(OK)))).toEqual(['_No material pipeline changes this week._', `- ▼ ${LINE}`]);
    expect(whatChanged(quiet(null))).toEqual(['_No material changes this week._']);
  });

  it('never adds a decision ask', () => {
    const without = generateDeterministicSummary(buildExecReportFactPack(base));
    const withOutreach = generateDeterministicSummary(buildExecReportFactPack({ ...base, outreach: execBriefOutreachOf({ ...OK, changePct: -60 }) }));
    expect(withOutreach).toEqual(without);
    expect(JSON.stringify(withOutreach)).not.toMatch(/outreach|sourcing volume/i);
  });

  it('lets the narration cite the outreach keys only when the brief carries the line', () => {
    expect(getValidCitationKeys(buildExecReportFactPack({ ...base, outreach: execBriefOutreachOf(OK) }))).toEqual(expect.arrayContaining(['outreach.put_into_outreach', 'outreach.change_pct']));
    expect(getValidCitationKeys(buildExecReportFactPack(base)).some(key => key.startsWith('outreach.'))).toBe(false);
  });
});

describe('the brief\'s outreach line (AI narration)', () => {
  const ai = () => require('../aiService').sendAiRequest as jest.Mock;
  const config = { provider: 'openai', apiKey: 'k', model: 'gpt-5' } as never;
  const reply = (content: object) => ({ request_id: 'r', provider: 'openai', model: 'gpt-5', content: JSON.stringify(content), usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }, latency_ms: 1, finish_reason: 'stop' });
  const draft = {
    headline: 'Outreach down 18% while hiring holds',
    executive_summary: 'Juicebox put 1,012 people into outreach in the week of Sep 21, down 18% on the 4-week average of 1,236. Agents with no one approving put in 60% of them.',
    asks: [],
    caveats: [],
  };
  const input = (pack: ExecReportFactPack): ExecBriefAIInput => ({
    fact_pack: pack,
    valid_citation_keys: getValidCitationKeys(pack),
    constraints: { reading_level: '5th_grade', max_headline_words: 10, max_summary_sentences: 3, max_asks: 3, max_caveats: 2 },
  });

  it('gives the narration the same numbers, with the rule that they are outreach counts not linked to hires', async () => {
    ai().mockResolvedValue(reply(draft));
    await generateExecBriefNarration(buildExecReportFactPack({ ...base, outreach: execBriefOutreachOf(OK) }), config);
    const prompt: string = ai().mock.calls[0][1][0].content;
    expect(prompt).toContain('Outreach (Juicebox counts of people put into outreach; not linked to hires, requisitions or candidates):');
    expect(prompt).toContain('Week of 2026-09-21 (UTC): 1012 put into outreach, down 18% on the 4-week average of 1236');
    expect(prompt).toContain('By agents with no one approving: 610 (60%)');
    expect(prompt).toMatch(/Outreach numbers are Juicebox counts .* never name outreach as the cause of a hiring result/);
    expect(prompt).toContain('never ask for a decision about outreach volume');
    expect(prompt).not.toMatch(/@|jb-/);
  });

  it('tells the narration when the counts may be incomplete, and only then', async () => {
    ai().mockResolvedValue(reply(draft));
    await generateExecBriefNarration(buildExecReportFactPack({ ...base, outreach: execBriefOutreachOf({ ...OK, mayBeIncomplete: true }) }), config);
    // may_be_incomplete is the week shown alone: a capped week before it leaves no comparison instead.
    const prompt: string = ai().mock.calls[0][1][0].content;
    expect(prompt).toContain('That week passed Juicebox\'s 100-row limit, so its count may be incomplete');
    expect(prompt).not.toMatch(/Some of these weeks|the counts may be incomplete/);
    ai().mockClear();
    ai().mockResolvedValue(reply(draft));
    await generateExecBriefNarration(buildExecReportFactPack({ ...base, outreach: execBriefOutreachOf(OK) }), config);
    expect(ai().mock.calls[0][1][0].content).not.toContain('100-row');
  });

  it('falls back, saying why, when a draft asks for a decision about outreach', async () => {
    const pack = buildExecReportFactPack({ ...base, outreach: execBriefOutreachOf(OK) });
    for (const ask of [
      'Should we raise outreach to recover the 18% drop?',
      'Do we renew Juicebox seats this quarter?',
      'Should agents add more candidates to sequences?',
      'Should we raise sourcing volume now?',
    ]) {
      const checked = validateAIOutput({ ...draft, asks: [ask] }, input(pack));
      expect(checked.valid).toBe(false);
      expect(checked.errors).toContain('it asked for a decision about outreach, which is not linked to hires');
    }
    // A decision about hiring itself still stands beside the outreach line.
    expect(validateAIOutput({ ...draft, asks: ['Do we approve two more recruiters for Engineering?'] }, input(pack)).valid).toBe(true);

    ai().mockResolvedValue(reply({ ...draft, asks: ['Should we raise outreach to recover the 18% drop?'] }));
    const result = await generateExecBriefNarration(pack, config);
    expect(result).toEqual({ narration: null, reason: 'Draft rejected: it asked for a decision about outreach, which is not linked to hires' });
  });

  it('does not police outreach words when the brief carries no outreach', () => {
    const plain = buildExecReportFactPack(base);
    const checked = validateAIOutput({ headline: 'Hiring holds steady', executive_summary: 'Hiring held steady.', asks: ['Should we add sequences for the backlog?'], caveats: [] }, input(plain));
    expect(checked.errors).not.toContain('it asked for a decision about outreach, which is not linked to hires');
  });

  it('adds nothing about outreach to the prompt when the brief has no line', async () => {
    ai().mockResolvedValue(reply(draft));
    await generateExecBriefNarration(buildExecReportFactPack(base), config);
    expect(ai().mock.calls[0][1][0].content).not.toMatch(/Outreach|Juicebox/);
  });

  it('accepts a draft that uses the outreach numbers, and rejects them when the brief does not carry them', () => {
    const withLine = buildExecReportFactPack({ ...base, outreach: execBriefOutreachOf(OK) });
    expect(validateAIOutput(draft, input(withLine))).toMatchObject({ valid: true, errors: [] });
    const without = validateAIOutput(draft, input(buildExecReportFactPack(base)));
    expect(without.valid).toBe(false);
    // The check reads "1,236" as 1 and 236, on both sides, the way it reads every number.
    expect(without.unverifiedNumbers).toEqual(expect.arrayContaining([236]));
  });

  it('keeps the deterministic line in the brief beside the AI insights', async () => {
    ai().mockResolvedValue(reply(draft));
    const pack = buildExecReportFactPack({ ...base, outreach: execBriefOutreachOf(OK) });
    const result = await generateExecBriefNarration(pack, config);
    expect(result.reason).toBeNull();
    const narrated = { ...pack, ai_narration: result.narration! };
    const md = generateExecBriefMarkdown(narrated);
    expect(md).toContain('### AI Insights');
    expect(whatChanged(narrated)).toContain(`- ▼ ${LINE}`);
  });
});

function demoContext(
  bundle: ReturnType<typeof generateUltimateDemo>,
  coverage: ReturnType<typeof computeDemoCoverage>,
): CommandCenterContext {
  const { requisitions, candidates, events, users } = bundle;
  return {
    requisitions,
    candidates: candidates as never,
    events,
    users,
    overview: {
      medianTTF: 35,
      totalOffers: candidates.filter(c => c.offer_extended_at).length,
      totalOfferAcceptanceRate: 0.85,
      totalHires: candidates.filter(c => c.hired_at).length,
      totalRequisitions: requisitions.length,
      totalCandidates: candidates.length,
      activePipeline: candidates.filter(c => !c.hired_at && !c.rejected_at && !c.withdrawn_at).length,
    } as never,
    hmFriction: [],
    actions: [],
    preMortems: runPreMortemBatch(requisitions, candidates as never, events, []),
    filters: { dateRange: { start: null, end: null } } as never,
    config: { version: '1.0', lastUpdated: new Date(), lastUpdatedBy: 'test', stageMapping: {}, thresholds: { stalledDays: 14, zombieDays: 30 } } as never,
    coverage,
  };
}
