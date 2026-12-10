/**
 * Meeting Pack AI Narration Service
 * Generates AI-enhanced narration for capacity meeting packs with strict validation.
 * Follows the same pattern as execBriefNarrationService.ts.
 */

import type { RebalanceDecision } from '../types/rebalanceDecisionTypes';
import type { MeetingPackOptions } from './rebalanceDecisionService';
import { sendAiRequest, AiProviderConfig } from './aiService';
import { scrubForAI } from './aiPiiGateway';

// ============================================
// TYPES
// ============================================

export interface MeetingPackAINarration {
  summary: string;          // 2-3 sentences
  key_risks: string[];      // max 2
  recommendation: string;   // 1 sentence
  generated_by: string;
  validated: boolean;
}

interface NarrationInput {
  decisions_summary: {
    total: number;
    accepted: number;
    rejected: number;
    deferred: number;
    pending: number;
    projected_relief_hrs: number;
  };
  team_context: {
    team_utilization_pct: number | null;
    total_reqs: number | null;
    overload_count: number | null;
    available_count: number | null;
  };
  constraints: {
    max_summary_sentences: 3;
    max_risks: 2;
    max_recommendation_sentences: 1;
  };
}

interface NarrationOutput {
  summary: string;
  key_risks: string[];
  recommendation: string;
}

// ============================================
// MAIN FUNCTION
// ============================================

/**
 * Generate AI narration for a meeting pack.
 * Returns validated narration or null if validation fails.
 */
export async function generateMeetingPackNarration(
  decisions: RebalanceDecision[],
  weekKey: string,
  context: MeetingPackOptions['context'] | undefined,
  aiConfig: AiProviderConfig
): Promise<MeetingPackAINarration | null> {
  const input = buildNarrationInput(decisions, context);
  const prompt = buildPrompt(input, weekKey);

  try {
    const response = await sendAiRequest(
      aiConfig,
      [{ role: 'user', content: scrubForAI(prompt) }],
      { taskType: 'meeting_pack_narration' }
    );

    if (!response.content) {
      console.warn('[MeetingPackNarration] AI returned empty response');
      return null;
    }

    const parsed = parseResponse(response.content);
    if (!parsed) {
      console.warn('[MeetingPackNarration] Failed to parse AI response');
      return null;
    }

    const errors = validate(parsed, input);
    if (errors.length > 0) {
      console.warn('[MeetingPackNarration] Validation failed:', errors);
      return null;
    }

    return {
      summary: parsed.summary,
      key_risks: parsed.key_risks,
      recommendation: parsed.recommendation,
      generated_by: aiConfig.provider,
      validated: true,
    };
  } catch (error) {
    console.error('[MeetingPackNarration] Error:', error);
    return null;
  }
}

// ============================================
// INPUT BUILDING
// ============================================

function buildNarrationInput(
  decisions: RebalanceDecision[],
  context: MeetingPackOptions['context'] | undefined
): NarrationInput {
  const accepted = decisions.filter(d => d.status === 'ACCEPTED');
  const rejected = decisions.filter(d => d.status === 'REJECTED');
  const deferred = decisions.filter(d => d.status === 'DEFERRED');
  const pending = decisions.filter(d => d.status === 'PENDING');

  const reliefHrs = accepted.reduce(
    (sum, d) => sum + (d.recommendation.demandImpact ?? 0),
    0
  );

  return {
    decisions_summary: {
      total: decisions.length,
      accepted: accepted.length,
      rejected: rejected.length,
      deferred: deferred.length,
      pending: pending.length,
      projected_relief_hrs: Math.round(reliefHrs),
    },
    team_context: {
      team_utilization_pct: context?.teamUtilizationPct ?? null,
      total_reqs: context?.totalReqs ?? null,
      overload_count: context?.overloadCount ?? null,
      available_count: context?.availableCount ?? null,
    },
    constraints: {
      max_summary_sentences: 3,
      max_risks: 2,
      max_recommendation_sentences: 1,
    },
  };
}

// ============================================
// PROMPT BUILDING
// ============================================

function buildPrompt(input: NarrationInput, weekKey: string): string {
  const { decisions_summary: ds, team_context: tc, constraints } = input;

  const contextLines: string[] = [];
  contextLines.push(`Week: ${weekKey}`);
  contextLines.push(`Total rebalance decisions: ${ds.total}`);
  contextLines.push(`  Accepted: ${ds.accepted}`);
  contextLines.push(`  Rejected: ${ds.rejected}`);
  contextLines.push(`  Deferred: ${ds.deferred}`);
  contextLines.push(`  Pending: ${ds.pending}`);
  contextLines.push(`Projected relief from accepted moves: ${ds.projected_relief_hrs} hrs/week`);

  if (tc.team_utilization_pct !== null) {
    contextLines.push(`Team utilization: ${tc.team_utilization_pct}%`);
  }
  if (tc.total_reqs !== null) {
    contextLines.push(`Total open reqs: ${tc.total_reqs}`);
  }
  if (tc.overload_count !== null) {
    contextLines.push(`Overloaded recruiters: ${tc.overload_count}`);
  }
  if (tc.available_count !== null) {
    contextLines.push(`Available/underutilized recruiters: ${tc.available_count}`);
  }

  return `You are an executive communications assistant summarizing capacity planning decisions for a weekly recruiting leadership meeting.

## Writing Style
- Make your writing clear, concise, and impactful.
- Use a 5th grade reading level so all concepts are clear.
- Use general business language. Use McKinsey senior partner logic.
- Explain all technical concepts using general business terms.
- Do not exaggerate. Do not make up numbers. Do not add context that is not there.
- Focus on translating process and steps into concepts that other professionals can clearly understand.
- Be thorough.

## STRICT RULES
1. NEVER invent or compute numbers — only reference numbers from the data provided below
2. NEVER add information not present in the data
3. Summary: maximum ${constraints.max_summary_sentences} sentences
4. Key risks: maximum ${constraints.max_risks} items
5. Recommendation: exactly ${constraints.max_recommendation_sentences} sentence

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

TREND: When the data includes a prior value or change, give direction + magnitude + time window.
  Example: "Relief hours up 12 hrs/wk after 2 accepted moves". If no prior value is given, do not claim a trend.

CAUSAL: State the primary driver, not possibilities. If root cause is unknown, say "Root cause not yet verified."

TIME: Every risk must include a timeframe: Immediate (<7 days), Near (<30 days), or Strategic (>30 days).

COMPARATIVE: Compare a metric against target, prior period, capacity, or benchmark ONLY when that comparison value is in the data below. Never invent a prior value, a change, or a time window; if none is given, state the value alone.

PRIORITY: Label each risk — P0 (blocks execution), P1 (slows execution), P2 (informational).

COMPRESSION: Context must be ≤1 line per metric. Summarize if longer.

VALIDATION: Before output, verify — each metric answers "why?", each risk answers "so what?", each action answers "why now?". If not, revise.

## Data
${contextLines.join('\n')}

## Output Format
Respond with a JSON object in this exact format:
{
  "summary": "2-3 sentence summary of the capacity planning decisions and their impact",
  "key_risks": ["Risk 1", "Risk 2"],
  "recommendation": "One sentence recommendation for leadership"
}

Generate the narration now. Remember: ONLY reference numbers from the data above, never invent data.`;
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

function parseResponse(content: string): NarrationOutput | null {
  try {
    const jsonMatch = content.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;

    const parsed = JSON.parse(jsonMatch[0]);

    if (!parsed.summary || typeof parsed.summary !== 'string') return null;
    if (!parsed.recommendation || typeof parsed.recommendation !== 'string') return null;

    return {
      summary: stripClassificationLabels(parsed.summary),
      key_risks: Array.isArray(parsed.key_risks)
        ? parsed.key_risks.filter((r: unknown) => typeof r === 'string').map(stripClassificationLabels)
        : [],
      recommendation: stripClassificationLabels(parsed.recommendation),
    };
  } catch {
    return null;
  }
}

// ============================================
// VALIDATION
// ============================================

export function validate(
  output: NarrationOutput,
  input: NarrationInput
): string[] {
  const errors: string[] = [];

  // 1. Summary sentence count — strip dotted paths (citation keys, abbreviations)
  const summaryForSentences = output.summary.replace(/\b\w+(?:\.\w+)+\b/g, '');
  const summarySentences = summaryForSentences
    .split(/[.!?]+/)
    .filter(s => s.trim().length > 0);
  if (summarySentences.length > input.constraints.max_summary_sentences) {
    errors.push(
      `Summary exceeds ${input.constraints.max_summary_sentences} sentences (got ${summarySentences.length})`
    );
  }

  // 2. Risks count
  if (output.key_risks.length > input.constraints.max_risks) {
    errors.push(
      `Too many risks: ${output.key_risks.length} (max ${input.constraints.max_risks})`
    );
  }

  // 3. Recommendation sentence count — strip dotted paths
  const recForSentences = output.recommendation.replace(/\b\w+(?:\.\w+)+\b/g, '');
  const recSentences = recForSentences
    .split(/[.!?]+/)
    .filter(s => s.trim().length > 0);
  if (recSentences.length > input.constraints.max_recommendation_sentences) {
    errors.push(
      `Recommendation exceeds ${input.constraints.max_recommendation_sentences} sentence (got ${recSentences.length})`
    );
  }

  // 4. Number verification — advisory only (log, don't block)
  // The prompt instructs the AI not to invent numbers. Hard-blocking on
  // number mismatches caused persistent false positives from date fragments,
  // computed gaps, and prompt-introduced constants (timeframe thresholds).
  const validNumbers = collectValidNumbers(input);
  const allText = [output.summary, ...output.key_risks, output.recommendation].join(' ');
  const foundNumbers = extractNumbers(allText);

  const numberWarnings: string[] = [];
  for (const num of foundNumbers) {
    if (!numberIsValid(num, validNumbers)) {
      numberWarnings.push(`Number ${num} not found in input data`);
    }
  }
  if (numberWarnings.length > 0) {
    // Invented numbers fail validation; the deterministic pack is used instead.
    console.warn('[MeetingPackNarration] Unverified numbers:', numberWarnings);
    errors.push(...numberWarnings);
  }

  return errors;
}

function collectValidNumbers(input: NarrationInput): Set<number> {
  const nums = new Set<number>();

  // Deep-traverse the entire input to collect all numeric values
  function traverse(val: unknown): void {
    if (val == null) return;
    if (typeof val === 'number' && isFinite(val)) {
      nums.add(val);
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

  traverse(input);

  // Common small numbers are always valid (ordinals, section counts, etc.)
  for (let i = 0; i <= 10; i++) nums.add(i);

  return nums;
}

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

function extractNumbers(text: string): number[] {
  const cleaned = stripDatePatterns(text);
  const matches = cleaned.match(/\d+\.?\d*/g);
  if (!matches) return [];
  return matches.map(m => parseFloat(m)).filter(n => !isNaN(n));
}

function numberIsValid(num: number, validNumbers: Set<number>): boolean {
  for (const valid of validNumbers) {
    if (Math.abs(valid - num) < 0.5) return true;
  }
  // Percentages: if N is in the set, N% could appear as the same number
  return false;
}
