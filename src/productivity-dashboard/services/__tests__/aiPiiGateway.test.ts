/**
 * Tests for aiPiiGateway — centralized PII scrubbing for AI-bound payloads.
 *
 * Covers: scrubForAI (email/phone/SSN/name-field/title-field redaction,
 * null safety, deep nesting, arrays, immutability) and validateNoPII.
 */

import { scrubForAI, validateNoPII } from '../aiPiiGateway';

// ─── scrubForAI ─────────────────────────────────────────────

describe('scrubForAI', () => {
  it('strips email addresses from nested objects', () => {
    const input = { contact: { email: 'jane@acme.com', phone: '555' } };
    const result = scrubForAI(input);
    expect(result.contact.email).toBe('[EMAIL_REDACTED]');
  });

  it('strips phone numbers from nested objects', () => {
    const input = { data: { note: 'Call 555-123-4567 for details' } };
    const result = scrubForAI(input);
    expect(result.data.note).not.toContain('555-123-4567');
    expect(result.data.note).toContain('[PHONE_REDACTED]');
  });

  it('strips SSNs from nested objects', () => {
    const input = { record: { ssn: '123-45-6789' } };
    const result = scrubForAI(input);
    expect(result.record.ssn).toBe('[SSN_REDACTED]');
  });

  it('replaces owner_name with [REDACTED]', () => {
    const input = { owner_name: 'Jane Smith', value: 42 };
    const result = scrubForAI(input);
    expect(result.owner_name).toBe('[REDACTED]');
    expect(result.value).toBe(42);
  });

  it('replaces candidate_name with [REDACTED]', () => {
    const input = { candidate_name: 'Bob Johnson' };
    const result = scrubForAI(input);
    expect(result.candidate_name).toBe('[REDACTED]');
  });

  it('replaces hm_name and recruiter_name with [REDACTED]', () => {
    const input = { hm_name: 'Alice Manager', recruiter_name: 'Charlie Recruiter' };
    const result = scrubForAI(input);
    expect(result.hm_name).toBe('[REDACTED]');
    expect(result.recruiter_name).toBe('[REDACTED]');
  });

  it('applies redactReqTitle() to title fields', () => {
    const input = { title: "John's Team Backfill" };
    const result = scrubForAI(input);
    // redactReqTitle strips possessive "John's" → "Team Backfill"
    expect(result.title).not.toContain("John's");
    expect(result.title).toContain('Team Backfill');
  });

  it('applies redactReqTitle() to req_title fields', () => {
    const input = { req_title: "Sarah's Engineering Role" };
    const result = scrubForAI(input);
    expect(result.req_title).not.toContain("Sarah's");
  });

  it('handles null and undefined gracefully', () => {
    expect(scrubForAI(null)).toBeNull();
    expect(scrubForAI(undefined)).toBeUndefined();
  });

  it('preserves non-PII data (numbers, booleans, safe strings)', () => {
    const input = {
      count: 42,
      active: true,
      label: 'Senior Engineer',
      ratio: 0.85,
    };
    const result = scrubForAI(input);
    expect(result).toEqual(input);
  });

  it('handles deeply nested objects (3+ levels)', () => {
    const input = {
      level1: {
        level2: {
          level3: {
            owner_name: 'Deep Name',
            email: 'deep@test.com',
          },
        },
      },
    };
    const result = scrubForAI(input);
    expect(result.level1.level2.level3.owner_name).toBe('[REDACTED]');
    expect(result.level1.level2.level3.email).toBe('[EMAIL_REDACTED]');
  });

  it('handles arrays of objects with PII fields', () => {
    const input = {
      items: [
        { candidate_name: 'Alice', score: 90 },
        { candidate_name: 'Bob', score: 85 },
      ],
    };
    const result = scrubForAI(input);
    expect(result.items[0].candidate_name).toBe('[REDACTED]');
    expect(result.items[1].candidate_name).toBe('[REDACTED]');
    expect(result.items[0].score).toBe(90);
  });

  it('does not mutate input', () => {
    const input = { owner_name: 'Jane', title: "Nils's Req" };
    const frozen = JSON.parse(JSON.stringify(input));
    scrubForAI(input);
    expect(input).toEqual(frozen);
  });
});

// ─── validateNoPII ──────────────────────────────────────────

describe('validateNoPII', () => {
  it('returns empty array for clean payloads', () => {
    const clean = { count: 10, label: 'Requisitions', status: 'active' };
    expect(validateNoPII(clean)).toEqual([]);
  });

  it('detects email addresses', () => {
    const dirty = { note: 'Contact john@example.com' };
    const violations = validateNoPII(dirty);
    expect(violations).toContain('Email address detected in payload');
  });

  it('detects phone numbers', () => {
    const dirty = { note: 'Call 555-123-4567' };
    const violations = validateNoPII(dirty);
    expect(violations).toContain('Phone number detected in payload');
  });

  it('detects SSNs', () => {
    const dirty = { ssn: '123-45-6789' };
    const violations = validateNoPII(dirty);
    expect(violations).toContain('SSN detected in payload');
  });
});
