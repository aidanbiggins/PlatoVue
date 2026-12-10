/**
 * piiService.test.ts — PII Detection & Anonymization Tests
 *
 * Security-critical: These tests verify that PII is correctly detected,
 * anonymized deterministically, and fully removed where required.
 */

import {
  detectPII,
  anonymizeName,
  anonymizeEmail,
  anonymizeCandidate,
  anonymizeCandidates,
  anonymizeCandidatesWithSummary,
} from '../piiService';

// ─────────────────────────────────────────────────────────────
// Factory
// ─────────────────────────────────────────────────────────────

function createCandidate(overrides: Record<string, unknown> = {}) {
  return {
    candidate_id: 'CAN-001',
    candidate_name: 'Jane Doe',
    req_id: 'REQ-001',
    ...overrides,
  };
}

// Known name pools from piiService.ts for pool membership checks
const FIRST_NAMES = [
  'Alex', 'Jordan', 'Taylor', 'Morgan', 'Casey', 'Riley', 'Quinn', 'Avery',
  'Parker', 'Sage', 'River', 'Rowan', 'Finley', 'Hayden', 'Reese', 'Cameron',
  'Dakota', 'Skyler', 'Phoenix', 'Emery', 'Vance', 'Charlie', 'Drew', 'Jamie',
  'Kendall', 'Logan', 'Peyton', 'Sawyer', 'Sydney', 'Tatum', 'Bailey', 'Devon',
];

const LAST_NAMES = [
  'Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis',
  'Rodriguez', 'Martinez', 'Hernandez', 'Lopez', 'Gonzalez', 'Wilson', 'Anderson',
  'Thomas', 'Taylor', 'Moore', 'Jackson', 'Martin', 'Lee', 'Perez', 'Thompson',
  'White', 'Harris', 'Sanchez', 'Clark', 'Ramirez', 'Lewis', 'Robinson', 'Walker',
];

// ─────────────────────────────────────────────────────────────
// detectPII
// ─────────────────────────────────────────────────────────────

describe('detectPII', () => {
  test('detects name with spaces as PII', () => {
    const result = detectPII([createCandidate({ candidate_name: 'Jane Doe' })]);
    expect(result.hasPII).toBe(true);
    expect(result.candidateCount).toBe(1);
    expect(result.detectedFields).toContainEqual(
      expect.objectContaining({ field: 'candidate_name', type: 'name' })
    );
  });

  test('detects name via the name field when candidate_name is absent', () => {
    const result = detectPII([{
      candidate_id: 'CAN-002',
      name: 'John Smith',
    }]);
    expect(result.hasPII).toBe(true);
    expect(result.detectedFields).toContainEqual(
      expect.objectContaining({ type: 'name' })
    );
  });

  test('does NOT flag short ID-like strings (length <= 3, no space) as name PII', () => {
    const result = detectPII([createCandidate({ candidate_name: 'JD' })]);
    // 'JD' has length 2, no space — should not be detected as a name
    const nameFields = result.detectedFields.filter(f => f.type === 'name');
    expect(nameFields).toHaveLength(0);
  });

  test('flags long names without spaces (length > 3) as PII', () => {
    const result = detectPII([createCandidate({ candidate_name: 'JaneDoe' })]);
    expect(result.hasPII).toBe(true);
    expect(result.detectedFields).toContainEqual(
      expect.objectContaining({ type: 'name' })
    );
  });

  test('detects email addresses', () => {
    const result = detectPII([createCandidate({ email: 'jane@acme.com' })]);
    expect(result.hasPII).toBe(true);
    expect(result.detectedFields).toContainEqual(
      expect.objectContaining({ field: 'email', type: 'email' })
    );
    // Sample should be masked (not raw email)
    const emailSample = result.sampleData.find(s => s.type === 'email');
    expect(emailSample).toBeDefined();
    expect(emailSample!.value).not.toBe('jane@acme.com');
    expect(emailSample!.value).toContain('@');
  });

  test('detects phone numbers in dashed format', () => {
    const result = detectPII([createCandidate({ phone: '555-123-4567' })]);
    expect(result.hasPII).toBe(true);
    expect(result.detectedFields).toContainEqual(
      expect.objectContaining({ type: 'phone' })
    );
  });

  test('detects phone numbers as 10-digit string', () => {
    const result = detectPII([createCandidate({ phone: '5551234567' })]);
    expect(result.hasPII).toBe(true);
    expect(result.detectedFields).toContainEqual(
      expect.objectContaining({ type: 'phone' })
    );
  });

  test('detects phone numbers in parenthesized format', () => {
    const result = detectPII([createCandidate({ phone: '(555) 123-4567' })]);
    expect(result.hasPII).toBe(true);
    expect(result.detectedFields).toContainEqual(
      expect.objectContaining({ type: 'phone' })
    );
  });

  test('detects SSNs and fully masks them in samples', () => {
    const result = detectPII([createCandidate({ ssn: '123-45-6789' })]);
    expect(result.hasPII).toBe(true);
    expect(result.detectedFields).toContainEqual(
      expect.objectContaining({ type: 'ssn' })
    );
    const ssnSample = result.sampleData.find(s => s.type === 'ssn');
    expect(ssnSample).toBeDefined();
    expect(ssnSample!.value).toBe('***-**-****');
  });

  test('returns hasPII: false when no PII is present', () => {
    const result = detectPII([{
      candidate_id: 'CAN-003',
      candidate_name: 'AB',  // too short, no space
      req_id: 'REQ-001',
      status: 'active',
      stage: 'Screen',
    }]);
    expect(result.hasPII).toBe(false);
    expect(result.candidateCount).toBe(0);
    expect(result.detectedFields).toHaveLength(0);
  });

  test('detects mixed PII types on a single candidate', () => {
    const result = detectPII([createCandidate({
      candidate_name: 'Jane Doe',
      email: 'jane@acme.com',
      phone: '555-123-4567',
      ssn: '123-45-6789',
    })]);
    expect(result.hasPII).toBe(true);
    expect(result.candidateCount).toBe(1);
    const types = result.detectedFields.map(f => f.type);
    expect(types).toContain('name');
    expect(types).toContain('email');
    expect(types).toContain('phone');
    expect(types).toContain('ssn');
  });

  test('handles empty array', () => {
    const result = detectPII([]);
    expect(result.hasPII).toBe(false);
    expect(result.candidateCount).toBe(0);
    expect(result.detectedFields).toHaveLength(0);
    expect(result.sampleData).toHaveLength(0);
  });

  test('caps name samples at 5', () => {
    const candidates = Array.from({ length: 8 }, (_, i) =>
      createCandidate({ candidate_id: `CAN-${i}`, candidate_name: `Person ${i}` })
    );
    const result = detectPII(candidates);
    const nameSamples = result.sampleData.filter(s => s.type === 'name');
    expect(nameSamples.length).toBeLessThanOrEqual(5);
  });

  test('counts candidates with PII correctly across multiple candidates', () => {
    const candidates = [
      createCandidate({ candidate_id: 'CAN-A', candidate_name: 'Jane Doe' }),
      createCandidate({ candidate_id: 'CAN-B', candidate_name: 'AB' }), // no PII
      createCandidate({ candidate_id: 'CAN-C', candidate_name: 'John Smith' }),
    ];
    const result = detectPII(candidates);
    expect(result.candidateCount).toBe(2);
  });

  test('accumulates field counts across candidates', () => {
    const candidates = [
      createCandidate({ candidate_id: 'CAN-A', candidate_name: 'Jane Doe' }),
      createCandidate({ candidate_id: 'CAN-B', candidate_name: 'John Smith' }),
      createCandidate({ candidate_id: 'CAN-C', candidate_name: 'Alex Johnson' }),
    ];
    const result = detectPII(candidates);
    const nameField = result.detectedFields.find(f => f.type === 'name');
    expect(nameField).toBeDefined();
    expect(nameField!.count).toBe(3);
  });
});

// ─────────────────────────────────────────────────────────────
// anonymizeName
// ─────────────────────────────────────────────────────────────

describe('anonymizeName', () => {
  test('is deterministic — same inputs produce same output', () => {
    const a = anonymizeName('Jane Doe', 'CAN-001');
    const b = anonymizeName('Jane Doe', 'CAN-001');
    expect(a).toBe(b);
  });

  test('different candidate IDs produce different anonymized names', () => {
    const a = anonymizeName('Jane Doe', 'CAN-001');
    const b = anonymizeName('Jane Doe', 'CAN-002');
    expect(a).not.toBe(b);
  });

  test('returns "FirstName LastName" format', () => {
    const result = anonymizeName('Jane Doe', 'CAN-001');
    const parts = result.split(' ');
    expect(parts).toHaveLength(2);
    expect(parts[0].length).toBeGreaterThan(0);
    expect(parts[1].length).toBeGreaterThan(0);
  });

  test('names come from the defined pools', () => {
    const result = anonymizeName('Jane Doe', 'CAN-001');
    const [first, last] = result.split(' ');
    expect(FIRST_NAMES).toContain(first);
    expect(LAST_NAMES).toContain(last);
  });
});

// ─────────────────────────────────────────────────────────────
// anonymizeEmail
// ─────────────────────────────────────────────────────────────

describe('anonymizeEmail', () => {
  test('is deterministic — same inputs produce same output', () => {
    const a = anonymizeEmail('jane@acme.com', 'CAN-001');
    const b = anonymizeEmail('jane@acme.com', 'CAN-001');
    expect(a).toBe(b);
  });

  test('always uses safe @example.com domain', () => {
    const result = anonymizeEmail('jane@acme.com', 'CAN-001');
    expect(result).toMatch(/@example\.com$/);
  });

  test('matches candidate{N}@example.com format', () => {
    const result = anonymizeEmail('jane@acme.com', 'CAN-001');
    expect(result).toMatch(/^candidate\d+@example\.com$/);
  });
});

// ─────────────────────────────────────────────────────────────
// anonymizeCandidate
// ─────────────────────────────────────────────────────────────

describe('anonymizeCandidate', () => {
  test('anonymizes candidate_name', () => {
    const original = createCandidate({ candidate_name: 'Jane Doe' });
    const result = anonymizeCandidate(original);
    expect(result.candidate_name).not.toBe('Jane Doe');
    expect(result.candidate_name).toBeDefined();
  });

  test('anonymizes both candidate_name and name when both present', () => {
    const original = createCandidate({
      candidate_name: 'Jane Doe',
      name: 'Jane Doe',
    });
    const result = anonymizeCandidate(original);
    expect(result.candidate_name).not.toBe('Jane Doe');
    expect(result.name).not.toBe('Jane Doe');
  });

  test('anonymizes email fields to @example.com', () => {
    const original = createCandidate({ email: 'jane@acme.com' });
    const result = anonymizeCandidate(original);
    expect(result.email).toMatch(/@example\.com$/);
    expect(result.email).not.toBe('jane@acme.com');
  });

  test('removes phone numbers (sets to empty string)', () => {
    const original = createCandidate({ phone: '555-123-4567' });
    const result = anonymizeCandidate(original);
    expect(result.phone).toBe('');
  });

  test('removes SSNs (sets to empty string)', () => {
    const original = createCandidate({ ssn: '123-45-6789' });
    const result = anonymizeCandidate(original);
    expect(result.ssn).toBe('');
  });

  test('preserves non-PII fields', () => {
    const original = createCandidate({
      req_id: 'REQ-042',
      status: 'active',
      score: 85,
    });
    const result = anonymizeCandidate(original);
    expect(result.candidate_id).toBe('CAN-001');
    expect(result.req_id).toBe('REQ-042');
    expect(result.status).toBe('active');
    expect(result.score).toBe(85);
  });

  test('does not mutate the original candidate object', () => {
    const original = createCandidate({ candidate_name: 'Jane Doe', email: 'jane@acme.com' });
    const originalName = original.candidate_name;
    const originalEmail = original.email;
    anonymizeCandidate(original);
    expect(original.candidate_name).toBe(originalName);
    expect(original.email).toBe(originalEmail);
  });

  test('CRITICAL: no original PII remains in output', () => {
    const original = createCandidate({
      candidate_name: 'Jane Doe',
      email: 'jane.doe@megacorp.io',
      phone: '(212) 555-9876',
      ssn: '987-65-4321',
    });
    const result = anonymizeCandidate(original);
    const allValues = Object.values(result).filter(v => typeof v === 'string');
    const joined = allValues.join(' ');

    expect(joined).not.toContain('Jane Doe');
    expect(joined).not.toContain('jane.doe@megacorp.io');
    expect(joined).not.toContain('(212) 555-9876');
    expect(joined).not.toContain('987-65-4321');
  });
});

// ─────────────────────────────────────────────────────────────
// anonymizeCandidates (batch)
// ─────────────────────────────────────────────────────────────

describe('anonymizeCandidates', () => {
  test('anonymizes all candidates in array', () => {
    const candidates = [
      createCandidate({ candidate_id: 'CAN-A', candidate_name: 'Alice Wonderland' }),
      createCandidate({ candidate_id: 'CAN-B', candidate_name: 'Bob Builder' }),
    ];
    const results = anonymizeCandidates(candidates);
    expect(results).toHaveLength(2);
    expect(results[0].candidate_name).not.toBe('Alice Wonderland');
    expect(results[1].candidate_name).not.toBe('Bob Builder');
  });

  test('handles empty array', () => {
    const results = anonymizeCandidates([]);
    expect(results).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────
// anonymizeCandidatesWithSummary
// ─────────────────────────────────────────────────────────────

describe('anonymizeCandidatesWithSummary', () => {
  test('returns accurate name count', () => {
    const candidates = [
      createCandidate({ candidate_id: 'CAN-A', candidate_name: 'Alice A' }),
      createCandidate({ candidate_id: 'CAN-B', candidate_name: 'Bob B' }),
      createCandidate({ candidate_id: 'CAN-C', candidate_name: 'Carol C' }),
    ];
    const { summary } = anonymizeCandidatesWithSummary(candidates);
    expect(summary.totalCandidates).toBe(3);
    expect(summary.namesAnonymized).toBe(3);
  });

  test('returns accurate email count', () => {
    const candidates = [
      createCandidate({ candidate_id: 'CAN-A', email: 'a@test.com' }),
      createCandidate({ candidate_id: 'CAN-B', email: 'b@test.com' }),
      createCandidate({ candidate_id: 'CAN-C' }), // no email
    ];
    const { summary } = anonymizeCandidatesWithSummary(candidates);
    expect(summary.emailsAnonymized).toBe(2);
  });

  test('returns accurate phone count', () => {
    const candidates = [
      createCandidate({ candidate_id: 'CAN-A', phone: '555-111-2222' }),
    ];
    const { summary } = anonymizeCandidatesWithSummary(candidates);
    expect(summary.phonesRemoved).toBe(1);
  });

  test('counts SSN removal as otherFieldsCleaned', () => {
    const candidates = [
      createCandidate({ candidate_id: 'CAN-A', ssn: '111-22-3333' }),
    ];
    const { summary } = anonymizeCandidatesWithSummary(candidates);
    expect(summary.otherFieldsCleaned).toBe(1);
  });

  test('handles empty array', () => {
    const { candidates, summary } = anonymizeCandidatesWithSummary([]);
    expect(candidates).toEqual([]);
    expect(summary.totalCandidates).toBe(0);
    expect(summary.namesAnonymized).toBe(0);
  });

  test('does not double-count when both candidate_name and name exist', () => {
    const candidates = [
      createCandidate({
        candidate_id: 'CAN-A',
        candidate_name: 'Jane Doe',
        name: 'Jane Doe',
      }),
    ];
    const { summary } = anonymizeCandidatesWithSummary(candidates);
    expect(summary.namesAnonymized).toBe(1);
  });
});

// ─────────────────────────────────────────────────────────────
// Security invariants
// ─────────────────────────────────────────────────────────────

describe('Security invariants', () => {
  test('CRITICAL: all anonymized emails use @example.com domain', () => {
    const candidates = Array.from({ length: 100 }, (_, i) =>
      createCandidate({
        candidate_id: `CAN-${i}`,
        candidate_name: `Person ${i}`,
        email: `person${i}@company${i}.com`,
      })
    );
    const results = anonymizeCandidates(candidates);
    for (const c of results) {
      expect(c.email).toMatch(/@example\.com$/);
    }
  });

  test('CRITICAL: phone and SSN fields are fully cleared after anonymization', () => {
    const candidates = [
      createCandidate({
        candidate_id: 'CAN-SEC-1',
        phone: '(212) 555-1234',
        ssn: '123-45-6789',
      }),
      createCandidate({
        candidate_id: 'CAN-SEC-2',
        phone: '5559876543',
        ssn: '987-65-4321',
      }),
    ];
    const results = anonymizeCandidates(candidates);
    for (const c of results) {
      expect(c.phone).toBe('');
      expect(c.ssn).toBe('');
    }
  });

  test('CRITICAL: original PII values are absent from all anonymized candidates', () => {
    const originalNames = ['Jane Doe', 'Bob Marley', 'Alice Wonderland'];
    const originalEmails = ['jane@corp.com', 'bob@music.com', 'alice@rabbit.io'];
    const candidates = originalNames.map((name, i) =>
      createCandidate({
        candidate_id: `CAN-${i}`,
        candidate_name: name,
        email: originalEmails[i],
        phone: `555-000-000${i}`,
      })
    );
    const results = anonymizeCandidates(candidates);
    const allOutputText = results.map(c =>
      Object.values(c).filter(v => typeof v === 'string').join(' ')
    ).join(' ');

    for (const name of originalNames) {
      expect(allOutputText).not.toContain(name);
    }
    for (const email of originalEmails) {
      expect(allOutputText).not.toContain(email);
    }
  });

  test('hash determinism at scale — re-anonymizing identical input yields identical output', () => {
    const candidates = Array.from({ length: 50 }, (_, i) =>
      createCandidate({
        candidate_id: `CAN-${i}`,
        candidate_name: `Candidate ${i} Name`,
        email: `c${i}@test.com`,
      })
    );
    const first = anonymizeCandidates(candidates);
    const second = anonymizeCandidates(candidates);
    expect(first).toEqual(second);
  });
});
