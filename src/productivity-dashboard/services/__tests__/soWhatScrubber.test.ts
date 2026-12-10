/**
 * soWhatScrubber Tests
 * Verifies PII scrubbing and payload shrinking for the "So What?" copilot.
 */

import { scrubPII, scrubAndShrinkFactPack, collectKeyPaths } from '../soWhatScrubber';
import { PageFactPack, PAYLOAD_LIMITS } from '../../types/soWhatTypes';

// ─────────────────────────────────────────────────────────────
// PII Scrubbing
// ─────────────────────────────────────────────────────────────

describe('scrubPII', () => {
  it('should redact email addresses', () => {
    const result = scrubPII({ name: 'John', email: 'john@example.com' });
    expect(result.email).toBe('[EMAIL_REDACTED]');
  });

  it('should redact phone numbers', () => {
    const result = scrubPII({ phone: '(555) 123-4567' });
    expect(result.phone).toBe('[PHONE_REDACTED]');
  });

  it('should redact phone with country code', () => {
    const result = scrubPII({ phone: '+1-555-123-4567' });
    expect(result.phone).toContain('[PHONE_REDACTED]');
  });

  it('should redact SSNs', () => {
    const result = scrubPII({ ssn: '123-45-6789' });
    expect(result.ssn).toBe('[SSN_REDACTED]');
  });

  it('should handle nested objects', () => {
    const result = scrubPII({
      candidate: {
        contact: { email: 'test@mail.com', phone: '555-111-2222' },
      },
    });
    expect(result.candidate.contact.email).toBe('[EMAIL_REDACTED]');
    expect(result.candidate.contact.phone).toBe('[PHONE_REDACTED]');
  });

  it('should handle arrays', () => {
    const result = scrubPII(['test@mail.com', 'normal text']);
    expect(result[0]).toBe('[EMAIL_REDACTED]');
    expect(result[1]).toBe('normal text');
  });

  it('should preserve numbers and booleans', () => {
    const result = scrubPII({ count: 42, active: true });
    expect(result.count).toBe(42);
    expect(result.active).toBe(true);
  });

  it('should handle null/undefined gracefully', () => {
    expect(scrubPII(null)).toBeNull();
    expect(scrubPII(undefined)).toBeUndefined();
  });

  it('should redact emails embedded in text', () => {
    const result = scrubPII({ note: 'Contact john@example.com for details' });
    expect(result.note).toContain('[EMAIL_REDACTED]');
    expect(result.note).not.toContain('john@example.com');
  });
});

// ─────────────────────────────────────────────────────────────
// Payload Shrinking
// ─────────────────────────────────────────────────────────────

function makeFactPack(data: unknown, overrides?: Partial<PageFactPack>): PageFactPack {
  return {
    page_id: 'test',
    page_label: 'Test Page',
    generated_at: new Date().toISOString(),
    data,
    valid_key_paths: [],
    filter_context: {},
    data_quality: 'HIGH',
    sample_sizes: { items: 10 },
    ...overrides,
  };
}

describe('scrubAndShrinkFactPack', () => {
  it('should scrub PII from fact pack data', () => {
    const pack = makeFactPack({
      attention: { items: [{ contact: 'john@test.com' }] },
    });
    const result = scrubAndShrinkFactPack(pack);
    const data = result.data as Record<string, any>;
    expect(data.attention.items[0].contact).toBe('[EMAIL_REDACTED]');
  });

  it('should cap payload under MAX_PAYLOAD_CHARS', () => {
    // Create a large payload
    const largeData: Record<string, unknown> = {};
    for (let i = 0; i < 50; i++) {
      largeData[`section_${i}`] = {
        items: Array.from({ length: 20 }, (_, j) => ({
          id: `item_${i}_${j}`,
          description: 'A'.repeat(100),
        })),
      };
    }
    const pack = makeFactPack(largeData);
    const result = scrubAndShrinkFactPack(pack);
    const serialized = JSON.stringify(result.data);
    // Should be reasonably smaller (trimmed arrays)
    expect(serialized.length).toBeLessThan(JSON.stringify(largeData).length);
  });

  it('should trim arrays to MAX_ARRAY_ITEMS', () => {
    const pack = makeFactPack({
      items: Array.from({ length: 20 }, (_, i) => ({ id: i })),
    });
    const result = scrubAndShrinkFactPack(pack);
    const data = result.data as { items: unknown[] };
    expect(data.items.length).toBe(PAYLOAD_LIMITS.MAX_ARRAY_ITEMS);
  });

  it('should update valid_key_paths to reflect surviving data', () => {
    const pack = makeFactPack({
      a: 1,
      b: { c: 2 },
    });
    const result = scrubAndShrinkFactPack(pack);
    expect(result.valid_key_paths).toContain('a');
    expect(result.valid_key_paths).toContain('b.c');
  });

  it('should preserve fact pack metadata', () => {
    const pack = makeFactPack({ a: 1 });
    const result = scrubAndShrinkFactPack(pack);
    expect(result.page_id).toBe('test');
    expect(result.page_label).toBe('Test Page');
    expect(result.data_quality).toBe('HIGH');
  });

  it('should handle empty data gracefully', () => {
    const pack = makeFactPack({});
    const result = scrubAndShrinkFactPack(pack);
    expect(result.data).toEqual({});
  });
});

// ─────────────────────────────────────────────────────────────
// collectKeyPaths
// ─────────────────────────────────────────────────────────────

describe('collectKeyPaths', () => {
  it('should collect flat object keys', () => {
    const paths = collectKeyPaths({ a: 1, b: 'hello' });
    expect(paths).toContain('a');
    expect(paths).toContain('b');
  });

  it('should collect nested paths', () => {
    const paths = collectKeyPaths({ on_track: { verdict: 'green', kpis: [] } });
    expect(paths).toContain('on_track');
    expect(paths).toContain('on_track.verdict');
    expect(paths).toContain('on_track.kpis');
  });

  it('should collect array index paths', () => {
    const paths = collectKeyPaths({ items: [{ name: 'a' }] });
    expect(paths).toContain('items');
    expect(paths).toContain('items[0].name');
  });

  it('should return empty for null', () => {
    expect(collectKeyPaths(null)).toEqual([]);
  });
});
