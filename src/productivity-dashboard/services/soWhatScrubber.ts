// "So What?" PII Scrubber + Payload Shrinker
// Ensures no PII reaches the AI provider and payload stays within limits

import { PageFactPack, PAYLOAD_LIMITS } from '../types/soWhatTypes';

// ─────────────────────────────────────────────────────────────
// PII Patterns (consistent with piiService.ts)
// ─────────────────────────────────────────────────────────────

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
// Formatted numbers only; a bare 10-digit run inside a metric (0.0416666666) must not be redacted.
const PHONE_PATTERN = /(?<![\d.])(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}(?!\d)/g;
const SSN_PATTERN = /\b\d{3}[-.\s]?\d{2}[-.\s]?\d{4}\b/g;

// ─────────────────────────────────────────────────────────────
// PII Scrubbing
// ─────────────────────────────────────────────────────────────

/**
 * Recursively walk an object and redact PII from all string values.
 * Returns a deep clone with PII replaced by [REDACTED].
 */
export function scrubPII<T>(obj: T): T {
  if (obj === null || obj === undefined) return obj;

  if (typeof obj === 'string') {
    const s = obj as string;
    const scrubbed = s
      .replace(EMAIL_PATTERN, '[EMAIL_REDACTED]')
      .replace(PHONE_PATTERN, '[PHONE_REDACTED]')
      .replace(SSN_PATTERN, '[SSN_REDACTED]');
    return scrubbed as unknown as T;
  }

  if (Array.isArray(obj)) {
    return obj.map(item => scrubPII(item)) as unknown as T;
  }

  if (typeof obj === 'object') {
    const PII_NAME_FIELDS = new Set(['owner_name', 'candidate_name', 'hm_name', 'recruiter_name', 'hmName', 'recruiterName', 'candidateName', 'ownerName']);
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      if (PII_NAME_FIELDS.has(key) && typeof value === 'string') {
        result[key] = '[REDACTED]';
      } else {
        result[key] = scrubPII(value);
      }
    }
    return result as T;
  }

  return obj;
}

// ─────────────────────────────────────────────────────────────
// Payload Shrinking
// ─────────────────────────────────────────────────────────────

/**
 * Trim arrays to a max length, preserving only the first N items.
 */
function trimArrays(obj: unknown, maxItems: number): unknown {
  if (obj === null || obj === undefined) return obj;

  if (Array.isArray(obj)) {
    return obj.slice(0, maxItems).map(item => trimArrays(item, maxItems));
  }

  if (typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      result[key] = trimArrays(value, maxItems);
    }
    return result;
  }

  return obj;
}

/**
 * Progressive shrinking: drop least-important sections first.
 * Ordered from least critical to most critical across all page types.
 */
const DROP_ORDER = [
  'whatif', 'changes',
  'weekly_trends', 'oa_trend', 'aging_buckets',
  'top_zombie_reqs', 'top_fast_hms', 'top_slow_hms',
  'rebalance_recommendations', 'recruiter_summaries',
  'by_source', 'top_recruiters', 'bottom_recruiters',
  'risk', 'attention', 'bottleneck',
] as const;

function progressiveShrink(data: Record<string, unknown>, targetChars: number): Record<string, unknown> {
  let result = { ...data };

  for (const section of DROP_ORDER) {
    const serialized = JSON.stringify(result);
    if (serialized.length <= targetChars) return result;

    if (section in result) {
      // First pass: truncate arrays inside the section
      const sectionData = result[section];
      if (sectionData && typeof sectionData === 'object') {
        result[section] = trimArrays(sectionData, 3);
      }
    }
  }

  // If still over, drop sections entirely starting from the end
  for (const section of [...DROP_ORDER].reverse()) {
    const serialized = JSON.stringify(result);
    if (serialized.length <= targetChars) return result;

    if (section in result) {
      delete result[section];
    }
  }

  return result;
}

/**
 * Collect all dot-notation key paths from an object.
 */
export function collectKeyPaths(obj: unknown, prefix = ''): string[] {
  const paths: string[] = [];
  if (obj === null || obj === undefined || typeof obj !== 'object') {
    if (prefix) paths.push(prefix);
    return paths;
  }

  if (Array.isArray(obj)) {
    obj.forEach((item, i) => {
      paths.push(...collectKeyPaths(item, `${prefix}[${i}]`));
    });
    if (prefix) paths.push(prefix);
    return paths;
  }

  for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;
    paths.push(fullKey);
    paths.push(...collectKeyPaths(value, fullKey));
  }

  return [...new Set(paths)];
}

// ─────────────────────────────────────────────────────────────
// Main Export
// ─────────────────────────────────────────────────────────────

/**
 * Scrub PII and shrink payload before sending to AI.
 * Returns a new fact pack safe for model consumption.
 */
export function scrubAndShrinkFactPack<T>(
  factPack: PageFactPack<T>,
  limits = PAYLOAD_LIMITS
): PageFactPack<T> {
  // Step 1: Deep-clone and scrub PII from data
  const scrubbed = scrubPII(factPack.data);

  // Step 2: Trim arrays to max items
  const trimmed = trimArrays(scrubbed, limits.MAX_ARRAY_ITEMS) as T;

  // Step 3: Progressive shrink if still over size limit
  let finalData = trimmed;
  const serialized = JSON.stringify(finalData);
  if (serialized.length > limits.MAX_PAYLOAD_CHARS && typeof finalData === 'object' && finalData !== null) {
    finalData = progressiveShrink(
      finalData as unknown as Record<string, unknown>,
      limits.MAX_PAYLOAD_CHARS
    ) as unknown as T;
  }

  // Step 4: Update valid_key_paths to match surviving keys
  const survivingPaths = collectKeyPaths(finalData);

  return {
    ...factPack,
    data: finalData,
    valid_key_paths: survivingPaths,
    generated_at: factPack.generated_at,
  };
}
