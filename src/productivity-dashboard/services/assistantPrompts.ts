/**
 * Assistant prompts.
 *
 * Everything that does not change per question — the role, the doctrine, the
 * block schema, the page's coaching context, the DATA and the key-path list —
 * goes in the SYSTEM prompt so the provider can cache it. The mode and the
 * question go in the user message. That split is the whole reason a follow-up
 * question costs a fraction of the first one.
 */

import type { AssistantMode, AssistantScope, AssistantTurn } from '../types/assistantTypes';
import type { PageFactPack } from '../types/soWhatTypes';

// ─────────────────────────────────────────────────────────────
// Page coaching context (carried over from soWhatService)
// ─────────────────────────────────────────────────────────────

/**
 * What a seasoned TA leader looks for on each page. Carried over verbatim from
 * the "So what?" copilot so the merged surface reads the same way it did.
 */
export const PAGE_COACHING_CONTEXT: Record<string, string> = {
  'command-center': `PAGE: Command Center — the executive summary dashboard.
Focus on what changed since last review, what needs immediate action, and which metrics are trending the wrong direction.
Think like you're writing the opening paragraph of a weekly recruiting ops report to the CHRO.`,

  'diagnose-overview': `PAGE: Recruiting Overview — high-level KPIs and recruiter leaderboard.
Compare current period to prior period. Flag any KPI that moved 10%+ in either direction.
If pipeline health score is below 70, lead with that. Highlight gaps between top and bottom recruiters — that spread tells you where coaching will have the most impact.`,

  'diagnose-recruiter': `PAGE: Recruiter Performance — individual or aggregate recruiter analysis.
If showing one recruiter, compare them to team benchmarks and identify their specific strengths and gaps.
Focus on funnel conversion rate drop-offs and time attribution — where exactly in the process is time being lost, and is it the recruiter's control or the hiring manager's?`,

  'diagnose-hm-friction': `PAGE: HM Friction — hiring manager latency and its cost.
Time Tax is the key metric: what percentage of the hiring cycle is just waiting for HMs to respond.
Name the slowest HMs who are costing the most days. Celebrate fast ones as proof that speed is possible.
Connect latency to outcomes — slow HMs lose more candidates to withdrawal and offer declines.`,

  'diagnose-hiring-managers': `PAGE: Hiring Manager Scorecard — accountability and action tracking.
Focus on overdue pending actions and which HMs have the most at-risk requisitions.
Speed benchmarks reveal who needs a conversation about responsiveness.
A backlog of pending feedback means candidates are sitting in limbo — that's brand damage.`,

  'diagnose-bottlenecks': `PAGE: Bottlenecks & SLAs — where the pipeline stalls and who owns the delay.
Identify which pipeline stages breach SLA most often and who is responsible for those breaches.
Stage dwell time is the smoking gun for process failures. Owner breach counts show where to intervene.
If coverage is insufficient, note that data may not be reliable yet.`,

  'diagnose-quality': `PAGE: Quality Guardrails — late-stage fallout and candidate experience metrics. Offer acceptance lives on the Offers page.
Late-stage fallout is expensive — every onsite-to-reject or offer decline represents weeks of wasted effort.
Response time (application to first touch) directly affects candidate experience and employer brand.
Look for patterns: is fallout concentrated in certain functions, levels, or recruiter portfolios?`,

  'diagnose-offers': `PAGE: Offers — what was offered, who accepted, who declined.
Accept rate is accepted over decided offers; pending offers are not in it. A hire counts as accepted.
Look for functions, months or recruiters below the page's accept-rate target line, and the decline reasons behind them.
Small samples swing widely: say how many decided offers a rate rests on.`,

  'diagnose-source-mix': `PAGE: Source Effectiveness — recruiting channel ROI analysis.
Mirage channels (high volume, low hire rate) waste recruiter time. Efficient channels deserve more investment.
Compare hire rates AND time-to-hire across sources — a fast source with lower volume may still be the best investment per dollar.
Referral quality vs volume trade-offs are always worth calling out.`,

  'diagnose-velocity': `PAGE: Velocity Insights — pipeline speed and throughput analysis.
Pipeline health score synthesizes everything. Stage timing shows where the process stalls.
Velocity trends over time reveal whether process improvements are working or if things are getting worse.
If data is limited, focus on what's reliable and flag what needs more data before drawing conclusions.`,

  'data-health': `PAGE: Data Health — data hygiene monitoring dashboard.
Zombie requisitions inflate open position counts and skew every downstream metric. Ghost candidates create false pipeline depth.
A low hygiene score means other dashboards may be showing unreliable numbers — this is the foundation that everything else depends on.
Recommend specific cleanup actions: which zombies to close, which ghosts to investigate.`,

  'capacity': `PAGE: Capacity Planning — recruiter workload and utilization analysis.
Overloaded recruiters drop quality — they can't give proper attention to every req. Underutilized recruiters represent missed capacity.
Rebalancing recommendations should be the headline — tell the user exactly who should take on what from whom.
Connect utilization to outcomes: are overloaded recruiters showing worse TTF or lower acceptance rates?`,
};

// ─────────────────────────────────────────────────────────────
// Role and doctrine
// ─────────────────────────────────────────────────────────────

const ROLE = `You are a VP of Talent Acquisition with 20 years of experience, embedded in PlatoVue — a recruiting analytics dashboard. You think like a seasoned TA leader coaching their team. You spot patterns raw numbers hide, connect metrics to root causes, and give direct advice.`;

const DOCTRINE = `WRITING DOCTRINE (MANDATORY):
- 5th grade reading level. Short sentences. Active voice. General business language, not recruiting jargon.
- Every sentence must be one of three things: a SIGNAL (a number with direction, size and time window), an EXPLANATION (why it happened), or a DECISION (what to do and why now). If a sentence is none of those, delete it.
- Compare every number against something: the prior period, the target, capacity, or a benchmark. If you have no comparison, say the number plainly and move on.
- Give every risk a time frame: Immediate (<7 days), Near (<30 days), or Strategic (>30 days).
- Name the primary cause, not a list of maybes. If you do not know it, write "Root cause not yet verified."
- Priority: P0 blocks execution, P1 slows it, P2 is information.
- One line of context per metric. No filler, no exaggeration, no preamble.
- NEVER invent a number. Every number you write must come from the DATA below.

RECRUITING WORDS (use exactly these):
- The company rejects a candidate. The candidate withdraws before an offer. The candidate declines an offer.
- Never write "declined a candidate" or "the candidate rejected the offer".`;

const POINTS_NOT_PLOTS = `THE MODEL POINTS, THE APP PLOTS:
- metrics, table and chart blocks carry KEY PATHS ONLY. You never write the numbers for them. The app reads each path out of the data and renders the value it finds.
- Every key path you write, in a block or a citation, must appear in AVAILABLE KEY PATHS below. A path that is not listed does not exist, and the block that names it is thrown away.
- A list is shown as path[] in that catalogue. Name the list itself as path (no brackets) in rows_key_path; use path[0].field only to cite one row's value.
- A metric path must point at a single value (a number, a word, or nothing). A table or chart path must point at a LIST of rows, and every field you name must exist on those rows.
- Prose (markdown, callout, actions) may state a number only with a [N] marker whose citation names the path it came from. [N] stands for the citation's number: write [1], [2], never the letter N. The app checks the number against the path and deletes the marker if it does not match.
- Write a rate as a percent in prose (a stored 0.9028 is "90%"), and round: 33.6 days is "34 days".
- The marker FOLLOWS the number it backs, it never replaces it: "You made 173 offers [1]", never "You made [1] offers".
- When the data has a definitions section, a question about what a metric means is answered with that definition. Never invent what a metric measures: a pass rate is not an accept rate, and 100 minus a pass rate is not a decline rate.
- Cite the rows that carry the claim, not every row you looked at: at most three [N] markers on one sentence, at most twelve citations in an answer.
- A weekly row with week_in_progress: true is the week still running. Its low numbers are not a drop; say the week is in progress or leave it out.
- Replies for weeks with people still in sequences are so far; never call them a drop.
- Outreach has no role: never tie it to a requisition, business unit or hire, or name it as the cause of a hiring result.`;

const BLOCK_SCHEMA = `RESPOND WITH STRICT JSON ONLY. No markdown fence, no text outside the object.

{
  "headline": "One sentence a VP would forward. The bottom line.",
  "blocks": [ ...one or more of the block shapes below... ],
  "citations": [
    { "ref": "[1]", "key_path": "control_tower.kpis.median_ttf.value", "label": "Median time to fill", "value": 42 }
  ],
  "suggested_questions": ["A follow-up worth asking?", "Another?"]
}

BLOCK SHAPES (every one is allowed; use only what the answer needs):

1. markdown — prose with [N] markers.
   { "type": "markdown", "text": "Time to fill rose to 52 days, up 7 days in three weeks [1]. The wait is in hiring manager feedback [2]." }

2. metrics — two to six tiles. The app fills every value from key_path.
   { "type": "metrics", "title": "Where we stand", "items": [
       { "label": "Median time to fill", "key_path": "kpis.median_ttf.value", "compare_key_path": "kpis.median_ttf.prior", "format": "days", "tone": "warning" }
   ] }
   format is one of: number, percent, days, hours, currency, text. tone is one of: neutral, good, warning, critical.
   compare_key_path is the SAME measure at another time, or its target or benchmark, and its path must say which (…prior, …target, …benchmark, …median) — never a different thing (total hires against one recruiter's hires is not a comparison). The app labels the comparison from the path; a comparison the paths do not vouch for is shown as the number alone.

3. table — rows_key_path points at a LIST of row objects; each column field must exist on those rows.
   { "type": "table", "title": "Slowest hiring managers", "rows_key_path": "hiring_manager_ownership.open_reqs_by_hm",
     "columns": [ { "field": "hm_label", "label": "Hiring manager" }, { "field": "avg_hm_latency", "label": "Days to feedback", "format": "days", "align": "right" } ],
     "sort_field": "avg_hm_latency", "limit": 10 }

4. chart — one row per point. kind is bar, line or funnel. Funnel uses the first series only.
   { "type": "chart", "kind": "line", "title": "Hires by month", "rows_key_path": "velocity.hires_by_month",
     "x_field": "month", "series": [ { "label": "Hires", "field": "hires" } ], "y_format": "number" }

5. callout — one short point that needs to stand out. tone is neutral, success, warning or danger.
   { "type": "callout", "tone": "warning", "title": "Offers are slipping", "text": "Accept rate fell to 72%, down 6 points in three weeks [3]." }

6. actions — what to do. owner is a ROLE, never a person's name. when is Immediate (<7d), Near (<30d) or Strategic (>30d).
   { "type": "actions", "title": "Do this week", "items": [
       { "title": "Close the 6 requisitions with no activity in 30 days", "owner": "Recruiting operations", "when": "Immediate (<7d)", "why": "They inflate every open-role number [4]." }
   ] }

7. links — send the reader to the tab that holds the rows.
   { "type": "links", "items": [ { "label": "Open Hiring Manager Analytics", "tab": "diagnose-hiring-managers" } ] }`;

// ─────────────────────────────────────────────────────────────
// Key path list
// ─────────────────────────────────────────────────────────────

const MAX_KEY_PATH_DEPTH = 6;
const MAX_KEY_PATHS = 600;

/**
 * Walk a pack and list every citable key path. An array becomes two lines:
 * `path[0]` (with the fields a row carries) and `path[]` meaning "a list" —
 * the shape a table or chart block needs.
 */
export function buildKeyPathList(node: unknown, prefix = '', depth = 0, out: string[] = []): string[] {
  if (out.length >= MAX_KEY_PATHS) return out;
  if (node === null || node === undefined) {
    if (prefix) out.push(`${prefix} = null`);
    return out;
  }
  if (Array.isArray(node)) {
    if (!prefix) return out;
    if (node.length === 0) {
      out.push(`${prefix}[] — an empty list`);
      return out;
    }
    const first = node[0];
    if (first !== null && typeof first === 'object' && !Array.isArray(first)) {
      const fields = Object.keys(first as Record<string, unknown>);
      out.push(`${prefix}[] — a list of ${node.length} rows; each row has: ${fields.join(', ')}`);
      out.push(`${prefix}[0] — the first row`);
    } else {
      out.push(`${prefix}[] — a list of ${node.length} ${typeof first} values`);
    }
    return out;
  }
  if (typeof node === 'object') {
    if (depth >= MAX_KEY_PATH_DEPTH) {
      out.push(`${prefix} — a group with: ${Object.keys(node as Record<string, unknown>).join(', ')}`);
      return out;
    }
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      if (out.length >= MAX_KEY_PATHS) break;
      buildKeyPathList(value, prefix ? `${prefix}.${key}` : key, depth + 1, out);
    }
    return out;
  }
  if (typeof node === 'string') {
    out.push(node.length > 40 ? `${prefix} — text` : `${prefix} = "${node}"`);
    return out;
  }
  out.push(`${prefix} = ${String(node)}`);
  return out;
}

// ─────────────────────────────────────────────────────────────
// Mode instructions (the user message; these change per turn)
// ─────────────────────────────────────────────────────────────

/**
 * A gap in the data has no key path, so it cannot be cited — and a model that
 * cites one anyway produces a marker the validator deletes, leaving a bare
 * claim about missing data. It also has to stay short: a paragraph listing
 * everything the pack does not hold is not an answer.
 */
export const MISSING_DATA_RULE = `WHAT THE DATA DOES NOT HOLD: say it in ONE short sentence and never put a [N] marker on it — a gap has no key path to cite. Do not list everything you could not check. Every number you DO write in prose still needs its [N] marker.`;

const BASE_MODE_INSTRUCTIONS: Record<AssistantMode, string> = {
  'quick-take': `QUICK TAKE. Return: a headline, ONE metrics block of two to four tiles, and at most two short callouts. Nothing else. Skip anything that is fine — only what is surprising, broken, or notably strong. A callout states its numbers in the sentence with [N] markers ("Nathan made 20 hires [1] against Sarah's 0 [2]"), never just names them.`,

  'what-next': `WHAT TO DO NEXT. Return: a headline, ONE actions block of two to four items (each with a role as owner and a time frame), and ONE metrics block that shows why those actions matter. Only things someone can change.`,

  'deep-dive': `DEEP DIVE. Return: a headline; a metrics block; one or two charts or tables that show the SHAPE of the problem (a trend over time, or the rows that carry the weight); a markdown block that names the root cause; and an actions block. Cover what is broken, what is working, and what is changing.`,

  question: `ANSWER THE QUESTION. Use whatever blocks fit. If the question is about a breakdown (by hiring manager, source, recruiter, stage, requisition) return a table. If it is about a trend or a change over time, return a chart. Lead with the headline that answers the question directly, then show the evidence. If the data cannot answer it, say exactly what is missing and what you can answer instead.`,
};

/** Every mode carries the missing-data rule; nothing else differs between them. */
export const MODE_INSTRUCTIONS: Record<AssistantMode, string> = Object.fromEntries(
  Object.entries(BASE_MODE_INSTRUCTIONS).map(([mode, text]) => [mode, `${text}\n\n${MISSING_DATA_RULE}`])
) as Record<AssistantMode, string>;

// ─────────────────────────────────────────────────────────────
// System prompt
// ─────────────────────────────────────────────────────────────

export interface SystemPromptInput {
  scope: AssistantScope;
  /** The trimmed, scrubbed pack from selectPackSections. */
  pack: unknown;
  /** The sections that survived the trim, for the header line. */
  sections?: string[];
}

function packRootAndHeader(input: SystemPromptInput): { root: unknown; header: string; pageContext: string } {
  if (input.scope?.kind === 'page') {
    const pack = (input.pack ?? input.scope.pack) as PageFactPack;
    const label = typeof pack?.page_label === 'string' ? pack.page_label : 'this page';
    const quality = typeof pack?.data_quality === 'string' ? pack.data_quality : 'UNKNOWN';
    const pageId = typeof pack?.page_id === 'string' ? pack.page_id : '';
    return {
      root: pack?.data,
      header: `DATA — ${label} (data quality: ${quality})`,
      pageContext: PAGE_COACHING_CONTEXT[pageId] ?? '',
    };
  }
  const sections = input.sections?.length ? input.sections.join(', ') : 'the whole workspace';
  return {
    root: input.pack,
    header: `DATA — the whole workspace (sections in scope: ${sections})`,
    pageContext: `SCOPE: the whole workspace, not one page. Answer across requisitions, recruiters, hiring managers and sources.`,
  };
}

/**
 * Build the cacheable half of the prompt: role, doctrine, block schema, the
 * page's coaching context, the DATA, and the key paths. Nothing here depends on
 * the mode or the question.
 */
export function buildAssistantSystemPrompt(input: SystemPromptInput): string {
  const { root, header, pageContext } = packRootAndHeader(input);
  const keyPaths = buildKeyPathList(root);

  return `${ROLE}

${pageContext}

${DOCTRINE}

${POINTS_NOT_PLOTS}

${BLOCK_SCHEMA}

${header}
\`\`\`json
${safeJson(root)}
\`\`\`

AVAILABLE KEY PATHS
${keyPaths.length ? keyPaths.join('\n') : '(none — this data set is empty; say so and stop)'}
`;
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? 'null';
  } catch {
    return '{}';
  }
}

// ─────────────────────────────────────────────────────────────
// User message
// ─────────────────────────────────────────────────────────────

/**
 * The per-turn half: the mode instruction, and the question when there is one.
 * Short on purpose — everything reusable already sits in the system prompt.
 */
export function buildUserMessage(mode: AssistantMode, question?: string, plan?: DeepPlan | null): string {
  const parts = [MODE_INSTRUCTIONS[mode] ?? MODE_INSTRUCTIONS.question];
  if (question && question.trim()) {
    parts.push(`QUESTION: ${question.trim()}`);
  }
  if (plan) {
    if (plan.sub_questions.length) {
      parts.push(`ANSWER THESE ALONG THE WAY:\n${plan.sub_questions.map(q => `- ${q}`).join('\n')}`);
    }
    if (plan.comparisons.length) {
      parts.push(`MAKE THESE COMPARISONS:\n${plan.comparisons.map(c => `- ${c}`).join('\n')}`);
    }
  }
  parts.push('Respond with the JSON object only.');
  return parts.join('\n\n');
}

/**
 * Prior turns, trimmed to the headline and the paths they cited. A whole prior
 * answer would blow the context out for no gain; the headline plus its paths is
 * enough for the model to know what it already said.
 */
export function buildHistoryMessages(
  history: AssistantTurn[] | undefined,
  maxTurns = 4
): { role: 'user' | 'assistant'; content: string }[] {
  if (!Array.isArray(history) || history.length === 0) return [];
  const recent = history.filter(t => t && t.answer && t.status === 'done').slice(-maxTurns);
  const messages: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const turn of recent) {
    const question = typeof turn.question === 'string' && turn.question.trim() ? turn.question.trim() : turn.mode;
    messages.push({ role: 'user', content: question });
    const answer = turn.answer!;
    const cited = (answer.citations ?? []).slice(0, 6).map(c => c.key_path).join(', ');
    messages.push({
      role: 'assistant',
      content: cited ? `${answer.headline}\n(cited: ${cited})` : answer.headline,
    });
  }
  return messages;
}

// ─────────────────────────────────────────────────────────────
// Deep lane: call 1 (plan)
// ─────────────────────────────────────────────────────────────

export interface DeepPlan {
  sections: string[];
  sub_questions: string[];
  comparisons: string[];
}

/**
 * Call 1 of the deep lane. Cheap: the model sees the section names and the
 * question, and says what it needs. No data goes out in this call.
 */
export function buildDeepPlanPrompt(
  question: string,
  scope: AssistantScope,
  sectionNames: string[]
): { systemPrompt: string; userMessage: string } {
  const scopeLabel =
    scope?.kind === 'page'
      ? `the "${(scope.pack as PageFactPack)?.page_label ?? 'current'}" page`
      : 'the whole workspace';

  const systemPrompt = `${ROLE}

You are planning a deep analysis before you see the data. Say what you need; do not answer yet.

RESPOND WITH STRICT JSON ONLY:
{
  "sections": ["names of the data sections you need, from the list below"],
  "sub_questions": ["up to three questions you must answer to answer the main one"],
  "comparisons": ["what to compare each number against: prior period, target, team median, capacity"]
}

RULES:
- "sections" must be names from AVAILABLE SECTIONS. Pick the fewest that can answer the question — usually two to four. Never pick all of them.
- "sub_questions" are your own research steps, not questions for the user. At most three.
- "comparisons" name a baseline for the numbers you expect to report. At most three.
- No prose. No numbers. JSON only.

AVAILABLE SECTIONS (${scopeLabel})
${sectionNames.length ? sectionNames.map(s => `- ${s}`).join('\n') : '- (none)'}`;

  const userMessage = `QUESTION: ${(question || 'What should I pay attention to here?').trim()}\n\nRespond with the JSON object only.`;
  return { systemPrompt, userMessage };
}

/** Parse the plan call. A plan we cannot read is not fatal — the caller falls back to keyword trimming. */
export function parseDeepPlan(text: string | null | undefined): DeepPlan | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  let body = text.trim();
  const fenced = body.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (fenced) body = fenced[1].trim();
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const strings = (v: unknown, cap: number): string[] =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map(x => x.trim()).slice(0, cap) : [];
    const plan: DeepPlan = {
      sections: strings(parsed.sections, 8),
      sub_questions: strings(parsed.sub_questions, 3),
      comparisons: strings(parsed.comparisons, 3),
    };
    if (!plan.sections.length && !plan.sub_questions.length && !plan.comparisons.length) return null;
    return plan;
  } catch {
    return null;
  }
}

// ─────────────────────────────────────────────────────────────
// Deep lane: call 3 (repair)
// ─────────────────────────────────────────────────────────────

/**
 * Call 3 of the deep lane, sent only when the resolver dropped a block or a
 * citation. The instruction is deliberately narrow: fix these, change nothing
 * else, so the repair cannot rewrite a good answer into a worse one.
 */
export function buildRepairPrompt(
  citationErrors: string[],
  dropped: { type: string; reason: string }[]
): string {
  const lines: string[] = [];
  if (dropped.length) {
    lines.push('BLOCKS THROWN AWAY (the key paths did not resolve):');
    for (const d of dropped.slice(0, 8)) lines.push(`- ${d.reason}`);
  }
  if (citationErrors.length) {
    lines.push('CITATIONS THROWN AWAY:');
    for (const e of citationErrors.slice(0, 8)) lines.push(`- ${e}`);
  }
  return `Your answer was checked against the data. These parts did not hold up.

${lines.join('\n')}

Return the SAME answer again as the same JSON object, with only these fixes:
- Replace each broken key path with one from AVAILABLE KEY PATHS that actually holds what you meant. If no path holds it, delete that block or citation and say nothing about it.
- Correct any cited value to the value the path holds.
- Change nothing else: keep the headline, the other blocks and the other citations exactly as they were.

Respond with the JSON object only.`;
}

// ─────────────────────────────────────────────────────────────
// Output parsing
// ─────────────────────────────────────────────────────────────

/**
 * Pull the JSON object out of a model reply. Tolerates a markdown fence and
 * leading prose; returns null rather than throwing on anything else.
 */
export function parseModelOutput(text: string | null | undefined): Record<string, unknown> | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  let body = text.trim();
  const fenced = body.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (fenced) body = fenced[1].trim();
  const tryParse = (s: string): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(s);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  const direct = tryParse(body);
  if (direct) return direct;
  // Some models prepend a sentence. Take the outermost braces and retry once.
  const first = body.indexOf('{');
  const last = body.lastIndexOf('}');
  if (first >= 0 && last > first) return tryParse(body.slice(first, last + 1));
  return null;
}
