/**
 * AI-assisted stage mapping.
 *
 * Setting up PlatoVue means telling it which of an ATS's stage names mean
 * "recruiter screen", "onsite", "offer" and so on. Rule-based matching
 * handles the obvious ones; the rest ("Ready For Director (Revision)",
 * "Holding Pen", "Team Screen") need judgment. This service asks the user's own
 * model (BYOK) for a proposal, one row per ATS stage, and validates the
 * answer against the canonical taxonomy before anything reaches the screen.
 *
 * What leaves the tenant: stage names and counts. Never candidate rows.
 * Nothing is applied automatically: the caller shows the proposal and the
 * user applies it through the same save path as a manual mapping.
 */

import { CanonicalStage } from '../types';
import type { Candidate, Event } from '../types/entities';
import type { StageMapping } from '../types/config';
import type { AiProviderConfig } from '../types/aiTypes';
import { sendAiRequest } from './aiService';

// ─────────────────────────────────────────────────────────────
// Inventory: what the model is shown
// ─────────────────────────────────────────────────────────────

export interface StageInventoryRow {
  /** Raw ATS stage name, exactly as it appears in the data. */
  stage: string;
  /** Candidates whose current stage is this one. */
  candidatesNow: number;
  /** Events that entered or left this stage. */
  eventsSeen: number;
  /** The mapping in force today, if any. */
  current: CanonicalStage | null;
}

/** Counts per raw stage, over the loaded data. Pure. */
export function buildStageInventory(
  candidates: Candidate[],
  events: Event[],
  mappings: StageMapping[]
): StageInventoryRow[] {
  const cands = new Map<string, number>();
  const evs = new Map<string, number>();
  for (const c of candidates) {
    if (c.current_stage) cands.set(c.current_stage, (cands.get(c.current_stage) ?? 0) + 1);
  }
  for (const e of events) {
    if (e.from_stage) evs.set(e.from_stage, (evs.get(e.from_stage) ?? 0) + 1);
    if (e.to_stage) evs.set(e.to_stage, (evs.get(e.to_stage) ?? 0) + 1);
  }
  const current = new Map(mappings.map(m => [m.atsStage, m.canonicalStage]));
  const names = new Set<string>([...cands.keys(), ...evs.keys()]);
  return Array.from(names)
    .map(stage => ({
      stage,
      candidatesNow: cands.get(stage) ?? 0,
      eventsSeen: evs.get(stage) ?? 0,
      current: current.get(stage) ?? null,
    }))
    .sort((a, b) => b.candidatesNow - a.candidatesNow || b.eventsSeen - a.eventsSeen || a.stage.localeCompare(b.stage));
}

// ─────────────────────────────────────────────────────────────
// Prompt
// ─────────────────────────────────────────────────────────────

/** The taxonomy the model maps into, with the meaning PlatoVue assigns. */
export const CANONICAL_STAGE_GUIDE: Array<{ stage: CanonicalStage; meaning: string }> = [
  { stage: CanonicalStage.LEAD, meaning: 'Prospect or sourced lead before an application exists' },
  { stage: CanonicalStage.APPLIED, meaning: 'Application received; not yet reviewed by a recruiter' },
  { stage: CanonicalStage.SCREEN, meaning: 'Recruiter screen or phone screen run by the recruiting team' },
  { stage: CanonicalStage.HM_SCREEN, meaning: 'Hiring manager review or hiring manager interview' },
  { stage: CanonicalStage.ONSITE, meaning: 'Main interview loop: onsite, panel, technical, case study, presentation' },
  { stage: CanonicalStage.FINAL, meaning: 'Final round after the loop: executive interview, reference check, final decision' },
  { stage: CanonicalStage.OFFER, meaning: 'Offer extended, in approval, or awaiting the candidate' },
  { stage: CanonicalStage.HIRED, meaning: 'Offer accepted; hired or onboarding' },
  { stage: CanonicalStage.REJECTED, meaning: 'The company said no to the candidate, at any stage' },
  { stage: CanonicalStage.WITHDREW, meaning: 'The candidate withdrew or declined the offer' },
];

export const STAGE_SUGGEST_SYSTEM_PROMPT = `You map an applicant tracking system's stage names onto PlatoVue's canonical hiring stages.

Canonical stages, in pipeline order, with what each means:
${CANONICAL_STAGE_GUIDE.map(g => `- ${g.stage}: ${g.meaning}`).join('\n')}

Rules:
1. Map by what happens at the stage, not by the word used. "Phone Interview 2" after a recruiter screen is HM_SCREEN. "Team Screen" is usually ONSITE. "Reference Check" is FINAL.
2. Terminal outcomes follow recruiting terminology: the company rejects (REJECTED); the candidate withdraws or declines an offer (WITHDREW). "Decline - Backup Candidates" is a company rejection.
3. Holding, backup, template, department, or bookkeeping stages that are not a step a candidate moves through ("HOLD", "GAMMA", "Engineering", "Spring Review") get canonical null with a one-line reason. Do not force a mapping.
4. Prefer the mapping already in force when it is defensible; say so in the reason.
5. Respond with JSON only, no prose, in exactly this shape:
{"suggestions":[{"stage":"<raw stage name>","canonical":"<CANONICAL or null>","confidence":"high|medium|low","reason":"<one short sentence>"}]}
Include every stage you were given exactly once, spelled exactly as given.`;

export function buildStageSuggestUserMessage(inventory: StageInventoryRow[]): string {
  const lines = inventory.map(r =>
    `- "${r.stage}" · ${r.candidatesNow} candidates now · ${r.eventsSeen} stage events` +
    (r.current ? ` · currently mapped to ${r.current}` : ' · not mapped')
  );
  return `Stages to map (${inventory.length}):\n${lines.join('\n')}`;
}

// ─────────────────────────────────────────────────────────────
// Response validation
// ─────────────────────────────────────────────────────────────

export type SuggestionConfidence = 'high' | 'medium' | 'low';

export interface StageSuggestion {
  stage: string;
  canonical: CanonicalStage | null;
  confidence: SuggestionConfidence;
  reason: string;
}

const CANONICAL_VALUES = new Set<string>(Object.values(CanonicalStage));
const CONFIDENCE_VALUES = new Set<string>(['high', 'medium', 'low']);

/** Pull the first JSON object out of a model reply that may carry fences or prose. */
export function extractJsonObject(content: string): unknown | null {
  const trimmed = content.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [fenced?.[1], trimmed];
  for (const text of candidates) {
    if (!text) continue;
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) continue;
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch {
      // try the next candidate
    }
  }
  return null;
}

/**
 * Validate a reply against the stages that were asked about. Unknown stages
 * are dropped, unknown canonical values become null with a note, and each
 * stage appears once. Returns null when the reply has no usable shape.
 */
export function parseStageSuggestions(content: string, knownStages: string[]): StageSuggestion[] | null {
  const parsed = extractJsonObject(content) as { suggestions?: unknown } | null;
  if (!parsed || !Array.isArray(parsed.suggestions)) return null;
  const known = new Set(knownStages);
  const seen = new Set<string>();
  const out: StageSuggestion[] = [];
  for (const raw of parsed.suggestions as Array<Record<string, unknown>>) {
    if (!raw || typeof raw.stage !== 'string') continue;
    const stage = raw.stage;
    if (!known.has(stage) || seen.has(stage)) continue;
    seen.add(stage);
    const canonicalRaw = raw.canonical == null ? null : String(raw.canonical).toUpperCase();
    // Legacy spelling from older taxonomies.
    const canonicalNorm = canonicalRaw === 'WITHDRAWN' ? CanonicalStage.WITHDREW : canonicalRaw;
    const canonical = canonicalNorm && CANONICAL_VALUES.has(canonicalNorm) ? (canonicalNorm as CanonicalStage) : null;
    const confidence = CONFIDENCE_VALUES.has(String(raw.confidence)) ? (raw.confidence as SuggestionConfidence) : 'low';
    const reason = typeof raw.reason === 'string' && raw.reason.trim()
      ? raw.reason.trim()
      : canonical ? 'No reason given.' : 'Not a stage a candidate moves through.';
    out.push({
      stage,
      canonical,
      confidence: canonical ? confidence : 'low',
      reason: canonicalRaw && !canonical ? `Model proposed "${canonicalRaw}", which is not a PlatoVue stage.` : reason,
    });
  }
  return out;
}

// ─────────────────────────────────────────────────────────────
// Call
// ─────────────────────────────────────────────────────────────

export interface StageSuggestResult {
  suggestions: StageSuggestion[];
  /** Stages the model did not answer for. */
  unanswered: string[];
  error?: string;
}

export async function suggestStageMappings(
  config: AiProviderConfig,
  inventory: StageInventoryRow[]
): Promise<StageSuggestResult> {
  const knownStages = inventory.map(r => r.stage);
  if (knownStages.length === 0) return { suggestions: [], unanswered: [] };
  const response = await sendAiRequest(
    config,
    [{ role: 'user', content: buildStageSuggestUserMessage(inventory) }],
    { systemPrompt: STAGE_SUGGEST_SYSTEM_PROMPT, taskType: 'stage_mapping_suggest' }
  );
  if (response.error || !response.content) {
    return { suggestions: [], unanswered: knownStages, error: response.error?.message || 'The model returned no answer.' };
  }
  const suggestions = parseStageSuggestions(response.content, knownStages);
  if (!suggestions) {
    return { suggestions: [], unanswered: knownStages, error: 'The model did not answer in the expected format. Try again.' };
  }
  const answered = new Set(suggestions.map(s => s.stage));
  return { suggestions, unanswered: knownStages.filter(s => !answered.has(s)) };
}
