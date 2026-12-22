/**
 * Executive Brief AI Narration Service
 * Generates AI-enhanced narration for executive briefs with strict validation
 * See docs/plans/EXEC_REPORT_COMMAND_CENTER_BRIEF.md Section 8
 */

import {
  ExecReportFactPack,
  AINarration,
  ExecBriefAIInput,
  ExecBriefAIOutput,
  AIValidationResult,
} from '../types/execReportTypes';
import { STALE_ACTION_DAYS } from '../types/commandCenterTypes';
import { getValidCitationKeys } from './execReportService';
import { sendAiRequest, AiProviderConfig } from './aiService';
import { scrubForAI } from './aiPiiGateway';
import { redactReqTitle } from './askFactPackService';

// ============================================
// AI NARRATION GENERATION
// ============================================

/**
 * Why a draft was not used, in the reader's words. Four different things
 * used to collapse into one null that the brief labelled "Validation
 * failed": a provider error, an empty reply, a reply that was not JSON, and
 * a draft with a number the data does not hold. The badge now says which.
 */
export type ExecBriefNarrationResult =
  | { narration: AINarration; reason: null }
  | { narration: null; reason: string };

/**
 * Generate AI narration for an executive brief.
 * Returns the validated narration, or the reason the deterministic brief
 * stands instead.
 */
export async function generateExecBriefNarration(
  factPack: ExecReportFactPack,
  aiConfig: AiProviderConfig
): Promise<ExecBriefNarrationResult> {
  const fail = (reason: string): ExecBriefNarrationResult => ({ narration: null, reason });
  // Build valid citation keys from fact pack
  const validCitationKeys = getValidCitationKeys(factPack);

  // Build AI input
  const aiInput: ExecBriefAIInput = {
    fact_pack: scrubForAI(factPack),
    valid_citation_keys: validCitationKeys,
    constraints: {
      reading_level: '5th_grade',
      max_headline_words: 10,
      max_summary_sentences: 3,
      max_asks: 3,
      max_caveats: 2,
    },
  };

  // Build the prompt
  const prompt = buildNarrationPrompt(aiInput);

  try {
    // Send to AI
    const response = await sendAiRequest(
      aiConfig,
      [{ role: 'user', content: prompt }],
      { taskType: 'exec_brief_narration' }
    );

    // The proxy client never throws on a provider error; it hands back empty
    // content with the error beside it. That is not a validation failure.
    if (response.error) {
      console.warn('AI provider error for exec brief narration:', response.error);
      return fail(`The model call failed: ${response.error.message}`);
    }
    if (!response.content) {
      console.warn('AI returned empty response for exec brief narration', response.finish_reason);
      return fail(response.finish_reason === 'max_tokens'
        ? 'The model ran out of room before answering. Try again, or pick a lighter model in AI Settings'
        : 'The model returned no text');
    }

    // Parse AI output
    const aiOutput = parseAIResponse(response.content);
    if (!aiOutput) {
      console.warn('Failed to parse AI response for exec brief narration');
      return fail('The reply was not the JSON the brief expects');
    }

    // Validate AI output
    const validation = validateAIOutput(aiOutput, aiInput);
    if (!validation.valid) {
      console.warn('AI narration validation failed:', validation.errors);
      const numbers = validation.unverifiedNumbers ?? [];
      const others = validation.errors.filter(e => !/^Number .* not found in fact pack$/.test(e));
      const parts = [
        ...others,
        ...(numbers.length ? [`the draft used numbers the data does not hold (${numbers.join(', ')})`] : []),
      ];
      return fail(`Draft rejected: ${parts.join('; ')}`);
    }

    // Build validated narration
    return {
      narration: {
        headline: aiOutput.headline,
        executive_summary: aiOutput.executive_summary,
        key_asks: aiOutput.asks,
        caveats: aiOutput.caveats,
        generated_by: aiConfig.provider,
        validated: true,
      },
      reason: null,
    };
  } catch (error) {
    console.error('Error generating exec brief narration:', error);
    return fail(`The request failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}

// ============================================
// PROMPT BUILDING
// ============================================

function buildNarrationPrompt(input: ExecBriefAIInput): string {
  const { fact_pack, valid_citation_keys, constraints } = input;

  // Build a simplified fact summary for the AI
  const factSummary = buildFactSummary(fact_pack);

  return `You are an executive communications assistant helping a Talent Acquisition leader write a weekly brief.

## Writing Style
- Make your writing clear, concise, and impactful.
- Use a 5th grade reading level so all concepts are clear.
- Use general business language. Use McKinsey senior partner logic.
- Explain all technical concepts using general business terms.
- Do not exaggerate. Do not make up numbers. Do not add context that is not there.
- Focus on translating process and steps into concepts that other professionals can clearly understand.
- Be thorough.

## STRICT RULES
1. NEVER compute or invent numbers - all numbers must come from the data provided
2. NEVER add data not in the fact pack
3. NEVER contradict the fact pack
4. Keep headline to ${constraints.max_headline_words} words maximum
5. Keep summary to ${constraints.max_summary_sentences} sentences maximum
6. Maximum ${constraints.max_asks} decision questions
7. Maximum ${constraints.max_caveats} caveats${fact_pack.outreach ? `
8. Outreach numbers are Juicebox counts of people put into outreach. They are not linked to hires, requisitions or candidates: never name outreach as the cause of a hiring result, never divide hires or screens by outreach, and never ask for a decision about outreach volume` : ''}

## Recruiting Terminology (mandatory)
- "Decline" = candidate says no to an offer (e.g. "candidate declined the offer")
- "Withdraw" = candidate exits the process before an offer (e.g. "candidate withdrew")
- "Reject" = company/recruiter/hiring manager says no to a candidate (e.g. "rejected the candidate")
- NEVER say "decline a candidate" — use "reject"
- NEVER say "company declined" — use "company rejected"
- NEVER say "candidate rejected the offer" — use "candidate declined the offer"

## Sentence Classification (internal quality check — do NOT include labels in output)
Before writing each sentence, mentally classify it as one of:
- SIGNAL: a data point with context (direction, magnitude, comparison)
- EXPLANATION: why something happened (causal driver)
- DECISION: what to do and why now
If a sentence does not fit one of these three types, delete it.
IMPORTANT: Do NOT prefix sentences with "SIGNAL:", "EXPLANATION:", or "DECISION:" labels. Write plain business English only.

## Context Hierarchy (order of importance)
1. Direction  2. Cause  3. Time risk  4. Business impact  5. Background detail
Lead with direction and cause. Background goes last or is omitted.

## Context Augmentation (mandatory)
Only add context that explains direction, cause, urgency, or consequence. No background filler.

TREND: When the facts include a prior value or change, give direction + magnitude + time window.
  Example: "Accept rate 72% (−6 pts in 3 weeks)". If no prior value is given, do not claim a trend.

CAUSAL: State the primary driver, not possibilities. If root cause is unknown, say "Root cause not yet verified."

TIME: Every risk must include a timeframe: Immediate (<7 days), Near (<30 days), or Strategic (>30 days).

COMPARATIVE: Compare a metric against target, prior period, capacity, or benchmark ONLY when that comparison value is in the facts below. Never invent a prior-period value, a change, or a time window; if none is given, state the value alone.

PRIORITY: Label each risk — P0 (blocks execution), P1 (slows execution), P2 (informational).

COMPRESSION: Context must be ≤1 line per metric. Summarize if longer.

VALIDATION: Before output, verify — each metric answers "why?", each risk answers "so what?", each action answers "why now?". If not, revise.

## Fact Pack Summary
${factSummary}

## Valid Citation Keys
The following keys exist in the data and can be referenced:
${valid_citation_keys.slice(0, 50).join(', ')}${valid_citation_keys.length > 50 ? '...' : ''}

## Output Format
Respond with a JSON object in this exact format:
{
  "headline": "10 words or less summarizing the key insight",
  "executive_summary": "2-3 sentences summarizing the state of recruiting",
  "asks": ["Decision question 1", "Decision question 2"],
  "caveats": ["Limitation or caveat about the data"]
}

Do NOT embed citation keys or data paths (like on_track.kpis.median_ttf) in the text. Write in plain business English only.

Generate the narration now. Remember: ONLY reference numbers from the fact pack, never invent data.`;
}

function buildFactSummary(pack: ExecReportFactPack): string {
  const lines: string[] = [];

  // Meta
  lines.push(`Organization: ${pack.export_meta.org_name}`);
  lines.push(`Data window: ${pack.export_meta.data_window.start_date} to ${pack.export_meta.data_window.end_date}`);
  lines.push(`Confidence: ${pack.meta.confidence}`);
  lines.push('');

  // On Track
  if (pack.on_track.verdict) {
    lines.push(`Verdict: ${pack.on_track.verdict}`);
    if (pack.on_track.verdict_reason) lines.push(`Verdict reason: ${pack.on_track.verdict_reason}`);
  }
  lines.push('KPIs:');
  for (const kpi of pack.on_track.kpis) {
    if (kpi.value !== null) {
      lines.push(`  - ${kpi.label}: ${kpi.value}${kpi.unit} (${kpi.status})`);
    }
  }
  lines.push('');

  // Attention
  lines.push(`Blocking actions: ${pack.attention.p0_count}`);
  lines.push(`At-risk actions: ${pack.attention.p1_count}`);
  // Stale rows sit on candidates nobody has touched in a month. They are a data
  // hygiene story, not this week's priority, so they are counted rather than
  // listed — otherwise the narration opens on a year-old item.
  const staleActionCount = pack.attention.stale_count ?? 0;
  lines.push(`Stale actions (candidates idle ${STALE_ACTION_DAYS}+ days): ${staleActionCount}`);
  if (pack.attention.items.length > 0) {
    const actionable = pack.attention.items.filter(i => !i.stale);
    const listed = (actionable.length > 0 ? actionable : pack.attention.items).slice(0, 3);
    if (listed.length > 0) {
      lines.push('Top actions:');
      for (const item of listed) {
        // Owner and candidate names never reach the provider — count only.
        lines.push(`  - [${item.priority}] ${redactReqTitle(item.title)} (${item.candidate_count ?? 1} candidates)`);
      }
    }
  }
  lines.push('');

  // Risk
  lines.push(`Total at-risk reqs: ${pack.risk.total_at_risk}`);
  if (pack.risk.items.length > 0) {
    lines.push('Top risks:');
    for (const item of pack.risk.items.slice(0, 3)) {
      lines.push(`  - ${redactReqTitle(item.req_title)}: ${item.failure_mode_label} (${item.days_open === null ? 'age unknown' : `${item.days_open}d`})`);
    }
  }
  lines.push('');

  // Bottleneck
  lines.push(`Diagnosis: ${pack.bottleneck.diagnosis}`);
  lines.push(`Recommendation: ${pack.bottleneck.recommendation}`);
  lines.push('');

  // Outreach (Juicebox): the same numbers the brief's line prints, with what
  // they are not. Every number here is in the pack, so the check accepts it.
  if (pack.outreach) {
    const o = pack.outreach;
    lines.push('Outreach (Juicebox counts of people put into outreach; not linked to hires, requisitions or candidates):');
    const change = o.change_direction && o.change_pct !== null
      ? (o.change_direction === 'level' ? `, level with the ${o.prior_weeks_compared}-week average of ${o.prior_average}` : `, ${o.change_direction} ${o.change_pct}% on the ${o.prior_weeks_compared}-week average of ${o.prior_average}`)
      : '';
    lines.push(`  - Week of ${o.week_of} (UTC): ${o.put_into_outreach} put into outreach${change}`);
    if (o.agents_no_one_approving_pct !== null) {
      lines.push(`  - By agents with no one approving: ${o.agents_no_one_approving} (${o.agents_no_one_approving_pct}%)`);
    }
    // Only the week shown can be capped: a capped week before it stops the comparison instead.
    if (o.may_be_incomplete) {
      lines.push('  - That week passed Juicebox\'s 100-row limit, so its count may be incomplete');
    }
    lines.push('');
  }

  // Blocked sections
  if (pack.export_meta.blocked_sections.length > 0) {
    lines.push('Blocked sections:');
    for (const blocked of pack.export_meta.blocked_sections) {
      lines.push(`  - ${blocked.section_id}: ${blocked.reason}`);
    }
  }

  return lines.join('\n');
}

// ============================================
// RESPONSE PARSING
// ============================================

/**
 * Strip classification labels (SIGNAL:, EXPLANATION:, DECISION:) that LLMs
 * sometimes prepend despite prompt instructions not to.
 */
function stripClassificationLabels(text: string): string {
  return text.replace(/\b(?:SIGNAL|EXPLANATION|DECISION):\s*/gi, '');
}

function parseAIResponse(content: string): ExecBriefAIOutput | null {
  try {
    // Try to extract JSON from the response
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return null;
    }

    const parsed = JSON.parse(jsonMatch[0]);

    // Validate required fields
    if (!parsed.headline || typeof parsed.headline !== 'string') {
      return null;
    }
    if (!parsed.executive_summary || typeof parsed.executive_summary !== 'string') {
      return null;
    }

    return {
      headline: stripClassificationLabels(parsed.headline),
      executive_summary: stripClassificationLabels(parsed.executive_summary),
      asks: Array.isArray(parsed.asks) ? parsed.asks.filter((a: unknown) => typeof a === 'string').map(stripClassificationLabels) : [],
      caveats: Array.isArray(parsed.caveats) ? parsed.caveats.filter((c: unknown) => typeof c === 'string').map(stripClassificationLabels) : [],
      refinements: parsed.refinements,
    };
  } catch (error) {
    console.error('Failed to parse AI response:', error);
    return null;
  }
}

// ============================================
// VALIDATION
// ============================================

/** An ask about outreach: the words the brief's outreach line and its source use. */
const OUTREACH_ASK = /\b(?:outreach|juicebox|sequences?|sourcing\s+volumes?)\b/i;

/**
 * Validate AI output against the input constraints
 */
export function validateAIOutput(
  output: ExecBriefAIOutput,
  input: ExecBriefAIInput
): AIValidationResult {
  const errors: string[] = [];
  const validKeys = new Set(input.valid_citation_keys);

  // 1. Headline length
  const headlineWords = output.headline.split(/\s+/).filter(w => w.length > 0);
  if (headlineWords.length > input.constraints.max_headline_words) {
    errors.push(`Headline exceeds ${input.constraints.max_headline_words} words (got ${headlineWords.length})`);
  }

  // 2. Summary length — strip dotted paths (citation keys like on_track.kpis.median_ttf)
  //    and abbreviations (e.g., i.e.) before splitting on sentence-ending punctuation
  const summaryForSentences = output.executive_summary.replace(/\b\w+(?:\.\w+)+\b/g, '');
  const sentences = summaryForSentences.split(/[.!?]+/).filter(s => s.trim().length > 0);
  if (sentences.length > input.constraints.max_summary_sentences) {
    errors.push(`Summary exceeds ${input.constraints.max_summary_sentences} sentences (got ${sentences.length})`);
  }

  // 3. Asks count
  if (output.asks.length > input.constraints.max_asks) {
    errors.push(`Too many asks: ${output.asks.length} (max ${input.constraints.max_asks})`);
  }

  // 4. Caveats count
  if (output.caveats.length > input.constraints.max_caveats) {
    errors.push(`Too many caveats: ${output.caveats.length} (max ${input.constraints.max_caveats})`);
  }

  // 5. Refinement citations (if present)
  if (output.refinements) {
    for (const ref of output.refinements) {
      if (!validKeys.has(ref.citation)) {
        errors.push(`Invalid citation: ${ref.citation}`);
      }
    }
  }

  // 6. Outreach is never a decision ask: its counts are not linked to hires,
  //    and the brief says so. A draft that asks one falls back.
  if (input.fact_pack.outreach && output.asks.some(ask => OUTREACH_ASK.test(ask))) {
    errors.push('it asked for a decision about outreach, which is not linked to hires');
  }

  // 7. Number verification — advisory only (log, don't block)
  // The prompt instructs the AI not to invent numbers. Hard-blocking on
  // number mismatches caused persistent false positives from date fragments,
  // computed gaps, and prompt-introduced constants (timeframe thresholds).
  const numbersInSummary = extractNumbers(output.executive_summary);
  const numbersInHeadline = extractNumbers(output.headline);
  const allNumbers = [...numbersInSummary, ...numbersInHeadline];

  const numberWarnings: string[] = [];
  const unverifiedNumbers: number[] = [];
  for (const num of allNumbers) {
    if (!factPackContainsNumber(input.fact_pack, num)) {
      numberWarnings.push(`Number ${num} not found in fact pack`);
      unverifiedNumbers.push(num);
    }
  }
  if (numberWarnings.length > 0) {
    // A number the fact pack does not contain is an invented number. The
    // deterministic brief takes over rather than publishing it.
    console.warn('[ExecBriefNarration] Unverified numbers:', numberWarnings);
    errors.push(...numberWarnings);
  }

  return {
    valid: errors.length === 0,
    errors,
    unverifiedNumbers,
  };
}

/**
 * Strip date-like patterns from text before number extraction.
 * Prevents years, week numbers, and date components from being
 * flagged as invented numbers.
 */
function stripDatePatterns(text: string): string {
  // Remove ISO week references: 2026-W08, 2025-W52
  let cleaned = text.replace(/\d{4}-W\d{1,2}/g, '');
  // Remove ISO date references: 2026-01-20, 2026-02-20
  cleaned = cleaned.replace(/\b\d{4}-\d{2}-\d{2}\b/g, '');
  // Remove 4-digit years (2020-2099)
  cleaned = cleaned.replace(/\b20[2-9]\d\b/g, '');
  // Remove month-day patterns: "February 20", "Feb 20"
  cleaned = cleaned.replace(/\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}\b/gi, '');
  // Remove numeric date formats: 02-20, 02/20, 02-20-2026, 02/20/2026
  cleaned = cleaned.replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, '');
  return cleaned;
}

/**
 * The prompt itself hands the model three day counts: the risk timeframes
 * ("Immediate (<7 days)", "Near (<30 days)", "Strategic (>30 days)") and
 * the stale threshold. A draft that says "within 30 days" is obeying the
 * prompt, not inventing a number, so those phrases are stripped before the
 * check. "30 open reqs" is still checked, and still rejected when the data
 * does not hold 30.
 */
const PROMPT_DAY_COUNTS = [7, 30, STALE_ACTION_DAYS];
function stripPromptTimeframes(text: string): string {
  const days = Array.from(new Set(PROMPT_DAY_COUNTS)).join('|');
  return text.replace(new RegExp(`[<>]?\\s*\\b(?:${days})\\s*\\+?\\s*-?\\s*days?\\b`, 'gi'), '');
}

/**
 * Extract numbers from text (after stripping date patterns and the prompt's own timeframes)
 */
function extractNumbers(text: string): number[] {
  const cleaned = stripPromptTimeframes(stripDatePatterns(text));
  const matches = cleaned.match(/\d+\.?\d*/g);
  if (!matches) return [];
  return matches.map(m => parseFloat(m)).filter(n => !isNaN(n));
}

/**
 * Deep-traverse any object, collecting all numeric values and numbers
 * embedded in strings (e.g. magnitude "+3", labels with counts).
 */
function collectAllNumbers(obj: unknown): Set<number> {
  const nums = new Set<number>();

  function traverse(val: unknown): void {
    if (val == null) return;
    if (typeof val === 'number' && isFinite(val)) {
      nums.add(val);
      // Percentage variant: 0.72 → 72
      if (val > 0 && val <= 1) {
        nums.add(Math.round(val * 100));
      }
    } else if (typeof val === 'string') {
      const matches = val.match(/[\d.]+/g);
      if (matches) {
        for (const m of matches) {
          const n = parseFloat(m);
          if (!isNaN(n) && isFinite(n)) nums.add(n);
        }
      }
    } else if (Array.isArray(val)) {
      for (const item of val) traverse(item);
    } else if (typeof val === 'object') {
      for (const v of Object.values(val as Record<string, unknown>)) {
        traverse(v);
      }
    }
  }

  traverse(obj);
  return nums;
}

/**
 * Check if fact pack contains a number.
 * Uses deep traversal of the entire fact pack plus computed KPI gaps
 * and attention totals so AI-derived values pass validation.
 */
function factPackContainsNumber(pack: ExecReportFactPack, num: number): boolean {
  // Common small numbers are always valid (ordinals, section counts, etc.)
  if (num >= 0 && num <= 10 && Number.isInteger(num)) {
    return true;
  }

  // Deep-traverse the entire fact pack to collect all numbers
  const validNumbers = collectAllNumbers(pack);

  // Add computed KPI gaps — LLMs regularly compute value-vs-target differences
  for (const kpi of pack.on_track.kpis) {
    if (kpi.value !== null && kpi.target > 0) {
      const rawGap = Math.abs(kpi.value - kpi.target);
      validNumbers.add(rawGap);
      validNumbers.add(Math.round(rawGap));
      // Percentage gap: |round(value*100) - round(target*100)|
      if (kpi.value <= 1 && kpi.target <= 1) {
        validNumbers.add(Math.abs(Math.round(kpi.value * 100) - Math.round(kpi.target * 100)));
      }
    }
  }

  // Add attention total (p0 + p1) — AI commonly sums these
  validNumbers.add(pack.attention.p0_count + pack.attention.p1_count);

  // Check with tolerance for rounding
  for (const valid of validNumbers) {
    if (Math.abs(valid - num) < 0.5) {
      return true;
    }
  }

  return false;
}
