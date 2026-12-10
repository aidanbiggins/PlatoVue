// Status Normalization Service for the Recruiter Productivity Dashboard
// Mirrors stageNormalization.ts pattern: extract → auto-suggest → config-driven normalize

import { Requisition, RequisitionStatus } from '../types/entities';
import { ReqStatusMapping, StatusMappingConfig } from '../types/config';

// ===== STATUS VALUE EXTRACTION =====

/**
 * Extracts all unique raw_status values from requisitions.
 */
export function extractAllStatusValues(reqs: Requisition[]): string[] {
  const values = new Set<string>();
  for (const req of reqs) {
    if (req.raw_status) {
      values.add(req.raw_status);
    }
  }
  return Array.from(values).sort();
}

// ===== AUTO-SUGGEST =====

/**
 * Keyword-based auto-suggestion for status mappings.
 * Uses the same logic as the former inline normalizeReqStatus.
 */
export function autoSuggestStatusMappings(atsValues: string[]): ReqStatusMapping[] {
  const suggestions: ReqStatusMapping[] = [];

  for (const raw of atsValues) {
    const canonical = keywordNormalize(raw);
    suggestions.push({ atsStatus: raw, canonicalStatus: canonical });
  }

  return suggestions;
}

// ===== CONFIG CREATION =====

/**
 * Builds a StatusMappingConfig from mappings and all observed values.
 */
export function createStatusMappingConfig(
  mappings: ReqStatusMapping[],
  allValues: string[]
): StatusMappingConfig {
  const mappedAts = new Set(mappings.map(m => m.atsStatus));
  const unmappedValues = allValues.filter(v => !mappedAts.has(v));

  return {
    mappings,
    unmappedValues,
    isComplete: unmappedValues.length === 0,
  };
}

// ===== VALIDATION =====

/**
 * Checks if all observed values have explicit mappings.
 */
export function validateStatusMappingCompleteness(
  mappings: ReqStatusMapping[],
  allValues: string[]
): { isComplete: boolean; unmappedCount: number } {
  const mappedAts = new Set(mappings.map(m => m.atsStatus));
  const unmappedCount = allValues.filter(v => !mappedAts.has(v)).length;
  return {
    isComplete: unmappedCount === 0,
    unmappedCount,
  };
}

// ===== NORMALIZATION (config-first + keyword fallback) =====

// WeakMap cache: config.mappings array ref → Map<atsStatus, RequisitionStatus>
const normalizeLookupCache = new WeakMap<ReqStatusMapping[], Map<string, RequisitionStatus>>();

function getOrCreateLookup(mappings: ReqStatusMapping[]): Map<string, RequisitionStatus> {
  let lookup = normalizeLookupCache.get(mappings);
  if (!lookup) {
    lookup = new Map<string, RequisitionStatus>();
    for (const m of mappings) {
      lookup.set(m.atsStatus.toLowerCase(), m.canonicalStatus);
    }
    normalizeLookupCache.set(mappings, lookup);
  }
  return lookup;
}

/**
 * Normalizes a raw status string to a RequisitionStatus.
 * 1. Check user's config mappings first (O(1) via cached Map)
 * 2. Fall back to keyword-based heuristic
 */
export function normalizeStatus(
  rawStatus: string | null | undefined,
  config?: StatusMappingConfig
): RequisitionStatus {
  if (!rawStatus || !rawStatus.trim()) return RequisitionStatus.Open;

  const trimmed = rawStatus.trim();

  // Config-first lookup
  if (config && config.mappings.length > 0) {
    const lookup = getOrCreateLookup(config.mappings);
    const match = lookup.get(trimmed.toLowerCase());
    if (match) return match;
  }

  // Keyword fallback
  return keywordNormalize(trimmed);
}

// ===== RE-APPLY =====

/**
 * Re-applies status mappings to all requisitions using their raw_status.
 * Called when the user saves new status mappings.
 */
export function reapplyStatusMappings(
  reqs: Requisition[],
  config: StatusMappingConfig
): Requisition[] {
  return reqs.map(req => {
    if (!req.raw_status) return req;
    return {
      ...req,
      status: normalizeStatus(req.raw_status, config),
    };
  });
}

// ===== KEYWORD HEURISTIC (moved from csvParser.ts) =====

/**
 * Keyword-based normalization for ATS status strings.
 * Order matters — more specific checks before broader ones.
 * When truly unrecognizable, defaults to Open so the req stays visible.
 */
export function keywordNormalize(raw: string): RequisitionStatus {
  const trimmed = raw.trim();
  if (!trimmed) return RequisitionStatus.Open;

  const lower = trimmed.toLowerCase();

  // Exact enum matches (fast path)
  const exactMatch = Object.values(RequisitionStatus).find(v => v.toLowerCase() === lower);
  if (exactMatch) return exactMatch;

  // --- Canceled-ish (check before "closed" since "Closed (Not Filled)" is canceled) ---
  if (lower.includes('not filled') || lower.includes('not approved')) return RequisitionStatus.Canceled;
  if (lower.includes('cancel')) return RequisitionStatus.Canceled;  // Canceled, Cancelled
  if (lower.includes('withdraw') || lower.includes('expired') || lower.includes('rejected')) return RequisitionStatus.Canceled;

  // --- Closed-ish ---
  if (lower.includes('closed') || lower.includes('filled') || lower.includes('completed') || lower.includes('hired')) {
    return RequisitionStatus.Closed;
  }

  // --- OnHold-ish ---
  if (lower.includes('hold') || lower.includes('frozen') || lower.includes('freeze') ||
      lower.includes('paused') || lower.includes('suspend')) {
    return RequisitionStatus.OnHold;
  }

  // --- Open-ish ---
  if (lower.includes('open') || lower.includes('active') || lower.includes('recruiting') ||
      lower.includes('sourcing') || lower.includes('publish') || lower.includes('posted') ||
      lower.includes('approved') || lower.includes('pending') || lower.includes('draft') ||
      lower.includes('new') || lower.includes('in progress') || lower.includes('accepting') ||
      lower.includes('acquisition') || lower.includes('live')) {
    return RequisitionStatus.Open;
  }

  // Truly unknown → default to Open (visible, included in dashboards)
  console.warn(`[normalizeStatus] Unrecognized status "${trimmed}" — defaulting to Open`);
  return RequisitionStatus.Open;
}
