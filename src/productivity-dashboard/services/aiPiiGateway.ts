// AI PII Gateway
// Centralized PII scrubbing for all AI-bound payloads.
// Composes: scrubPII (email/phone/SSN) + field-name-based redaction.

import { scrubPII } from './soWhatScrubber';
import { redactReqTitle } from './askFactPackService';

// Fields whose string values should be replaced with [REDACTED]
const REDACT_FIELDS = new Set([
  'candidateName', 'candidate_name', 'newHireName',
  'owner_name',
  'hm_name',
  'recruiter_name',
]);

// Fields whose string values should pass through redactReqTitle()
const TITLE_FIELDS = new Set(['title', 'req_title']);

// ─────────────────────────────────────────────────────────────
// Core Scrubber
// ─────────────────────────────────────────────────────────────

/**
 * Final safety-net scrubber for any payload going to an AI provider.
 *
 * 1. Recursive email / phone / SSN replacement via scrubPII()
 * 2. Field-name-based redaction:
 *    - owner_name, candidate_name, hm_name, recruiter_name → [REDACTED]
 *    - title, req_title → redactReqTitle()
 *
 * Returns a deep clone — never mutates the input.
 */
export function scrubForAI<T>(payload: T): T {
  // Step 1: deep-clone + email/phone/SSN scrub
  const scrubbed = scrubPII(payload);

  // Step 2: field-name-based redaction
  return walkAndRedact(scrubbed);
}

function walkAndRedact<T>(obj: T): T {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === 'string') return obj as T;

  if (Array.isArray(obj)) {
    return obj.map(item => walkAndRedact(item)) as unknown as T;
  }

  if (typeof obj === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
      if (REDACT_FIELDS.has(key) && typeof value === 'string') {
        result[key] = '[REDACTED]';
      } else if (TITLE_FIELDS.has(key) && typeof value === 'string') {
        result[key] = redactReqTitle(value);
      } else {
        result[key] = walkAndRedact(value);
      }
    }
    return result as T;
  }

  return obj;
}

// ─────────────────────────────────────────────────────────────
// Validation
// ─────────────────────────────────────────────────────────────

/**
 * Validate that a payload has no detectable PII.
 * Returns violation descriptions. Empty array = clean.
 */
export function validateNoPII(payload: unknown): string[] {
  const violations: string[] = [];
  const json = JSON.stringify(payload);

  // Email
  if (/[\w.-]+@[\w.-]+\.\w{2,}/.test(json)) {
    violations.push('Email address detected in payload');
  }
  // Phone (formatted: separators or parentheses; a bare 10-digit run is an id, timestamp, or decimal tail)
  if (/(?<![\d.])(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}(?!\d)/.test(json)) {
    violations.push('Phone number detected in payload');
  }
  // SSN
  if (/\b\d{3}-\d{2}-\d{4}\b/.test(json)) {
    violations.push('SSN detected in payload');
  }
  // Non-anonymized owner_name (not Recruiter/Manager/TA Ops)
  if (
    /"owner_name":\s*"(?!Recruiter|Manager|TA Ops|\[REDACTED\])[^"]+"/i.test(
      json,
    )
  ) {
    violations.push('Non-anonymized owner_name detected');
  }

  return violations;
}
