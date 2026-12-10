// Stage Normalization Service for the Recruiter Productivity Dashboard

import { CanonicalStage, Candidate, Event } from '../types';
import { StageMappingConfig, StageMapping, DashboardConfig } from '../types/config';

// ===== STAGE MAPPING DETECTION =====

/**
 * Extracts all unique stage names from candidates and events
 */
export function extractAllStages(candidates: Candidate[], events: Event[]): string[] {
  const stages = new Set<string>();

  // From candidates
  candidates.forEach(c => {
    if (c.current_stage) {
      stages.add(c.current_stage);
    }
  });

  // From events
  events.forEach(e => {
    if (e.from_stage) {
      stages.add(e.from_stage);
    }
    if (e.to_stage) {
      stages.add(e.to_stage);
    }
  });

  return Array.from(stages).sort();
}

/**
 * Auto-suggest mappings based on common naming patterns
 */
export function autoSuggestMappings(atsStages: string[]): StageMapping[] {
  const suggestions: StageMapping[] = [];
  const mapped = new Set<string>();

  const patterns: Array<{ regex: RegExp; canonical: CanonicalStage }> = [
    // Lead stage
    { regex: /^lead$/i, canonical: CanonicalStage.LEAD },
    { regex: /prospect/i, canonical: CanonicalStage.LEAD },
    { regex: /sourced$/i, canonical: CanonicalStage.LEAD },

    // Applied stage
    { regex: /^applied$/i, canonical: CanonicalStage.APPLIED },
    { regex: /^application/i, canonical: CanonicalStage.APPLIED },
    { regex: /^new$/i, canonical: CanonicalStage.APPLIED },
    { regex: /^submitted$/i, canonical: CanonicalStage.APPLIED },

    // Screen stage (recruiter screen)
    { regex: /recruiter.*screen/i, canonical: CanonicalStage.SCREEN },
    { regex: /phone.*screen/i, canonical: CanonicalStage.SCREEN },
    { regex: /^screen$/i, canonical: CanonicalStage.SCREEN },
    { regex: /initial.*screen/i, canonical: CanonicalStage.SCREEN },
    { regex: /ta.*screen/i, canonical: CanonicalStage.SCREEN },

    // HM Screen stage
    { regex: /hiring.*manager.*screen/i, canonical: CanonicalStage.HM_SCREEN },
    { regex: /hm.*screen/i, canonical: CanonicalStage.HM_SCREEN },
    { regex: /manager.*review/i, canonical: CanonicalStage.HM_SCREEN },
    { regex: /submitted.*to.*hm/i, canonical: CanonicalStage.HM_SCREEN },
    { regex: /tech.*screen/i, canonical: CanonicalStage.HM_SCREEN },

    // Onsite/Interview stage
    { regex: /onsite/i, canonical: CanonicalStage.ONSITE },
    { regex: /panel.*interview/i, canonical: CanonicalStage.ONSITE },
    { regex: /virtual.*onsite/i, canonical: CanonicalStage.ONSITE },
    { regex: /interview.*loop/i, canonical: CanonicalStage.ONSITE },
    { regex: /full.*loop/i, canonical: CanonicalStage.ONSITE },
    { regex: /team.*interview/i, canonical: CanonicalStage.ONSITE },
    { regex: /\b(1st|2nd|3rd|first|second|third)\b.*round.*interview/i, canonical: CanonicalStage.ONSITE },

    // Final stage
    { regex: /^final$/i, canonical: CanonicalStage.FINAL },
    { regex: /final.*round/i, canonical: CanonicalStage.FINAL },
    { regex: /exec.*interview/i, canonical: CanonicalStage.FINAL },
    { regex: /leadership.*interview/i, canonical: CanonicalStage.FINAL },
    { regex: /debrief/i, canonical: CanonicalStage.FINAL },
    { regex: /final.*interview/i, canonical: CanonicalStage.FINAL },
    { regex: /decision.*pending/i, canonical: CanonicalStage.FINAL },

    // Offer stage
    { regex: /^offer$/i, canonical: CanonicalStage.OFFER },
    { regex: /offer.*extended/i, canonical: CanonicalStage.OFFER },
    { regex: /offer.*pending/i, canonical: CanonicalStage.OFFER },
    { regex: /pending.*offer/i, canonical: CanonicalStage.OFFER },
    { regex: /offer.*(approval|wizard|details)/i, canonical: CanonicalStage.OFFER },
    { regex: /background.*check/i, canonical: CanonicalStage.OFFER },

    // Hired stage
    { regex: /^hired$/i, canonical: CanonicalStage.HIRED },
    { regex: /offer.*accepted/i, canonical: CanonicalStage.HIRED },
    { regex: /accepted/i, canonical: CanonicalStage.HIRED },
    { regex: /start.*date/i, canonical: CanonicalStage.HIRED },
    { regex: /onboarding|^hired:/i, canonical: CanonicalStage.HIRED },

  ];

  for (const stage of atsStages) {
    if (mapped.has(stage)) continue;

    for (const pattern of patterns) {
      if (pattern.regex.test(stage)) {
        suggestions.push({
          atsStage: stage,
          canonicalStage: pattern.canonical
        });
        mapped.add(stage);
        break;
      }
    }
  }

  return suggestions;
}

/**
 * Name-based suggestions for outcome stages ("Rejected - Not a fit", "Candidate
 * withdrew"). These are only ever offered for the admin to accept; they are not
 * part of autoSuggestMappings, which can be applied without review.
 *
 * - "reject" -> REJECTED (the company said no).
 * - "withdr" -> WITHDREW (the candidate left before an offer).
 * - "declin" is ambiguous: a candidate declines an offer, a company can decline
 *   a candidate. There is no canonical stage for a declined offer, so it is
 *   suggested as REJECTED only when the name says the company did it; anything
 *   else (including "Candidate declined" and "Offer declined") gets no suggestion.
 * - A name carrying both a reject and a withdraw word gets no suggestion.
 * Stages that already have a mapping are skipped.
 */
export function suggestOutcomeStageMappings(
  atsStages: string[],
  mappings: StageMapping[]
): Array<{ atsStage: string; canonicalStage: CanonicalStage; reason: string }> {
  const mapped = new Set(mappings.map(m => m.atsStage));
  const out: Array<{ atsStage: string; canonicalStage: CanonicalStage; reason: string }> = [];
  for (const stage of atsStages) {
    if (mapped.has(stage)) continue;
    const reject = /reject/i.test(stage);
    const withdraw = /withdr/i.test(stage);
    const companyDeclined = /declin/i.test(stage)
      && /(company|employer|recruiter|hiring manager|\bwe\b)/i.test(stage)
      && !/(candidate|applicant|offer)/i.test(stage);
    if (withdraw && !reject && !/declin/i.test(stage)) {
      out.push({ atsStage: stage, canonicalStage: CanonicalStage.WITHDREW, reason: 'The name says the candidate withdrew.' });
    } else if ((reject || companyDeclined) && !withdraw) {
      out.push({ atsStage: stage, canonicalStage: CanonicalStage.REJECTED, reason: 'The name says the company rejected the candidate.' });
    }
  }
  return out;
}

/**
 * Validates that all required canonical stages have at least one mapping.
 * A stage in the data already named for a funnel stage (SCREEN, OFFER…)
 * counts too: normalizeStage reads those names before any mapping.
 */
export function validateStageMappingCompleteness(mappings: StageMapping[], dataStages: readonly string[] = []): {
  isComplete: boolean;
  missingStages: CanonicalStage[];
  mappedStages: CanonicalStage[];
} {
  // These are the stages required for funnel conversion metrics
  // REJECTED/WITHDREW are tracked via disposition field, not current_stage
  const requiredStages: CanonicalStage[] = [
    CanonicalStage.SCREEN,
    CanonicalStage.HM_SCREEN,
    CanonicalStage.ONSITE,
    CanonicalStage.OFFER,
    CanonicalStage.HIRED
  ];

  const mappedCanonical = new Set(mappings.map(m => m.canonicalStage));
  for (const stage of dataStages) if (CANONICAL_STAGE_VALUES.has(stage as CanonicalStage)) mappedCanonical.add(stage as CanonicalStage);
  const missingStages = requiredStages.filter(s => !mappedCanonical.has(s));

  return {
    isComplete: missingStages.length === 0,
    missingStages,
    mappedStages: Array.from(mappedCanonical)
  };
}

/**
 * The mapping the Stage Mapping page opens on: the saved one, or, when
 * nothing is saved, the name-match suggestion over the stages in the data.
 */
export function effectiveStageMappings(saved: StageMapping[], candidates: Candidate[], events: Event[]): StageMapping[] {
  return saved.length > 0 ? saved : autoSuggestMappings(extractAllStages(candidates, events));
}

/**
 * The funnel stages no ATS stage maps to, as Stage Mapping warns about them
 * (validateStageMappingCompleteness, Hired left out: a hire comes from the
 * disposition and hire date, so it never blocks). Empty when there is no data.
 */
export function missingFunnelStageMappings(saved: StageMapping[], candidates: Candidate[], events: Event[]): CanonicalStage[] {
  if (candidates.length === 0 && events.length === 0) return [];
  const mappings = effectiveStageMappings(saved, candidates, events);
  const blocking = (missing: CanonicalStage[]) => missing.filter(stage => stage !== CanonicalStage.HIRED);
  // A complete mapping (the usual case) needs no pass over the data; only a
  // gap asks whether a stage already named for that funnel stage fills it.
  const fromMappings = blocking(validateStageMappingCompleteness(mappings).missingStages);
  if (fromMappings.length === 0) return fromMappings;
  return blocking(validateStageMappingCompleteness(mappings, extractAllStages(candidates, events)).missingStages);
}

/**
 * Creates a stage mapping configuration from a list of mappings and unmapped stages
 */
export function createStageMappingConfig(
  mappings: StageMapping[],
  allStages: string[]
): StageMappingConfig {
  const mappedAtsStages = new Set(mappings.map(m => m.atsStage));
  const unmappedStages = allStages.filter(s => !mappedAtsStages.has(s));
  const completeness = validateStageMappingCompleteness(mappings, allStages);

  return {
    mappings,
    unmappedStages,
    isComplete: completeness.isComplete
  };
}

// ===== STAGE NORMALIZATION =====

// Set of valid canonical stage values for quick lookup
const CANONICAL_STAGE_VALUES = new Set(Object.values(CanonicalStage));
// Spellings of canonical stages written by other producers (ATS edge
// functions write WITHDRAWN; the enum is WITHDREW). Not user mappings.
const CANONICAL_ALIASES: Record<string, CanonicalStage> = {
  WITHDRAWN: CanonicalStage.WITHDREW,
  WITHDRAW: CanonicalStage.WITHDREW,
};

// WeakMap cache: config.mappings array ref → Map<lowercaseAtsStage, CanonicalStage>
// Avoids O(n) .find() per call — normalizeStage is called 250k+ times during metrics computation.
const normalizeLookupCache = new WeakMap<StageMapping[], Map<string, CanonicalStage>>();

function getOrCreateNormalizeLookup(mappings: StageMapping[]): Map<string, CanonicalStage> {
  let lookup = normalizeLookupCache.get(mappings);
  if (!lookup) {
    lookup = new Map<string, CanonicalStage>();
    for (const m of mappings) {
      lookup.set(m.atsStage.toLowerCase(), m.canonicalStage);
    }
    normalizeLookupCache.set(mappings, lookup);
  }
  return lookup;
}

/**
 * Normalizes an ATS stage name to a canonical stage.
 * First checks if the input is already a canonical stage value,
 * then falls back to looking up in the mappings config.
 */
export function normalizeStage(
  atsStage: string | null | undefined,
  config: StageMappingConfig
): CanonicalStage | null {
  if (!atsStage) return null;

  // First, check if the stage is already a canonical value
  // This handles synthetic events that use canonical stages directly
  if (CANONICAL_STAGE_VALUES.has(atsStage as CanonicalStage)) {
    return atsStage as CanonicalStage;
  }
  const alias = CANONICAL_ALIASES[atsStage.toUpperCase()];
  if (alias) return alias;

  // Use cached Map lookup instead of O(n) .find()
  const lookup = getOrCreateNormalizeLookup(config.mappings);
  return lookup.get(atsStage.toLowerCase()) ?? null;
}

/**
 * Normalizes all stages in candidates array
 */
export interface NormalizedCandidate extends Candidate {
  canonicalStage: CanonicalStage | null;
}

export function normalizeCandidateStages(
  candidates: Candidate[],
  config: StageMappingConfig
): NormalizedCandidate[] {
  return candidates.map(c => ({
    ...c,
    canonicalStage: normalizeStage(c.current_stage, config)
  }));
}

/**
 * Normalizes all stages in events array
 */
export interface NormalizedEvent extends Event {
  canonicalFromStage: CanonicalStage | null;
  canonicalToStage: CanonicalStage | null;
}

export function normalizeEventStages(
  events: Event[],
  config: StageMappingConfig
): NormalizedEvent[] {
  return events.map(e => ({
    ...e,
    canonicalFromStage: normalizeStage(e.from_stage, config),
    canonicalToStage: normalizeStage(e.to_stage, config)
  }));
}

// ===== STAGE ORDERING =====

const STAGE_ORDER: Record<CanonicalStage, number> = {
  [CanonicalStage.LEAD]: 0,
  [CanonicalStage.APPLIED]: 1,
  [CanonicalStage.SCREEN]: 2,
  [CanonicalStage.HM_SCREEN]: 3,
  [CanonicalStage.ONSITE]: 4,
  [CanonicalStage.FINAL]: 5,
  [CanonicalStage.OFFER]: 6,
  [CanonicalStage.HIRED]: 7,
  [CanonicalStage.REJECTED]: 8,
  [CanonicalStage.WITHDREW]: 9
};

export function compareStages(a: CanonicalStage, b: CanonicalStage): number {
  return STAGE_ORDER[a] - STAGE_ORDER[b];
}

export function isProgression(from: CanonicalStage, to: CanonicalStage): boolean {
  // A progression is moving forward in the funnel (lower to higher order)
  // Reject/Withdraw are considered end states, not progressions
  if (to === CanonicalStage.REJECTED || to === CanonicalStage.WITHDREW) {
    return false;
  }
  return STAGE_ORDER[to] > STAGE_ORDER[from];
}

export function getNextStage(current: CanonicalStage): CanonicalStage | null {
  const currentOrder = STAGE_ORDER[current];
  const nextOrder = currentOrder + 1;

  // Find stage with next order
  const entry = Object.entries(STAGE_ORDER).find(([_, order]) => order === nextOrder);
  return entry ? entry[0] as CanonicalStage : null;
}

// ===== CONFIG MANAGEMENT =====

const CONFIG_STORAGE_KEY = 'productivity_dashboard_config';
const CONFIG_HISTORY_KEY = 'productivity_dashboard_config_history';

/**
 * Saves configuration to local storage
 */
export function saveConfig(config: DashboardConfig): void {
  localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
}

/**
 * Loads configuration from local storage
 */
export function loadConfig(): DashboardConfig | null {
  const stored = localStorage.getItem(CONFIG_STORAGE_KEY);
  if (!stored) return null;

  try {
    const config = JSON.parse(stored) as DashboardConfig;
    config.lastUpdated = new Date(config.lastUpdated);
    return config;
  } catch {
    return null;
  }
}

/**
 * Records a config change for audit purposes
 */
export function recordConfigChange(
  userId: string,
  userName: string,
  changeType: 'stageMapping' | 'levelWeights' | 'marketWeights' | 'nicheWeights' | 'thresholds',
  previousValue: unknown,
  newValue: unknown
): void {
  const history = getConfigHistory();

  history.push({
    id: `change_${Date.now()}`,
    timestamp: new Date(),
    userId,
    userName,
    changeType,
    previousValue: JSON.stringify(previousValue),
    newValue: JSON.stringify(newValue)
  });

  // Keep last 100 changes
  if (history.length > 100) {
    history.splice(0, history.length - 100);
  }

  localStorage.setItem(CONFIG_HISTORY_KEY, JSON.stringify(history));
}

/**
 * Gets config change history
 */
export function getConfigHistory(): Array<{
  id: string;
  timestamp: Date;
  userId: string;
  userName: string;
  changeType: string;
  previousValue: string;
  newValue: string;
}> {
  const stored = localStorage.getItem(CONFIG_HISTORY_KEY);
  if (!stored) return [];

  try {
    const history = JSON.parse(stored);
    return history.map((h: { timestamp: string | Date; id: string; userId: string; userName: string; changeType: string; previousValue: string; newValue: string }) => ({
      ...h,
      timestamp: new Date(h.timestamp)
    }));
  } catch {
    return [];
  }
}
