// CSVUpload - Ultimate Demo Modal Integration Test
// Verifies the "Load Ultimate Demo" button's generator produces a bundle the
// modal can load, and that demo candidates never carry a name, email or phone
// (docs/candidate-names-design-2026-09-22.md, D1 and D9).

import { generateUltimateDemo } from '../../services/ultimateDemoGenerator';
import { candidateRowLabel } from '../../services/atsLinks';
import { DEFAULT_PACK_CONFIG, MINIMAL_PACK_CONFIG } from '../../types/demoTypes';

const PII_KEYS = ['name', 'candidate_name', 'email', 'phone'] as const;

function piiKeysPresent(candidates: object[]): string[] {
  const found = new Set<string>();
  for (const c of candidates) {
    for (const key of PII_KEYS) {
      if (key in c) found.add(key);
    }
  }
  return [...found];
}

describe('CSVUpload - Ultimate Demo Integration', () => {
  describe('UltimateDemoModal data generation', () => {
    it('should generate demo data with default pack config', () => {
      const bundle = generateUltimateDemo('test-seed', DEFAULT_PACK_CONFIG);

      expect(bundle.requisitions.length).toBeGreaterThan(0);
      expect(bundle.candidates.length).toBeGreaterThan(0);
      expect(bundle.events.length).toBeGreaterThan(0);
      expect(bundle.users.length).toBeGreaterThan(0);
      expect(bundle.seed).toBe('test-seed');
      expect(bundle.packsEnabled).toEqual(DEFAULT_PACK_CONFIG);
    });

    it('should generate demo data with minimal pack config', () => {
      const bundle = generateUltimateDemo('test-seed', MINIMAL_PACK_CONFIG);

      expect(bundle.requisitions.length).toBeGreaterThan(0);
      expect(bundle.candidates.length).toBeGreaterThan(0);
      expect(bundle.seed).toBe('test-seed');
      expect(bundle.packsEnabled).toEqual(MINIMAL_PACK_CONFIG);
    });

    it('emits no candidate name, email or phone even with the synthetic_pii pack enabled', () => {
      expect(DEFAULT_PACK_CONFIG.synthetic_pii).toBe(true);
      const bundle = generateUltimateDemo('test-seed', DEFAULT_PACK_CONFIG);

      // The key must be absent, not merely empty: a row shape with a name
      // field is what the design forbids.
      expect(piiKeysPresent(bundle.candidates)).toEqual([]);
    });

    it('emits no candidate name, email or phone when the synthetic_pii pack is disabled', () => {
      const config = { ...DEFAULT_PACK_CONFIG, synthetic_pii: false };
      const bundle = generateUltimateDemo('test-seed', config);

      expect(piiKeysPresent(bundle.candidates)).toEqual([]);
    });

    it('treats the synthetic_pii pack as a no-op: candidates are identical with it on or off', () => {
      // The generator anchors every date to "now", so freeze the clock: the
      // two bundles must then match field for field, not just in shape.
      jest.useFakeTimers();
      jest.setSystemTime(new Date('2026-09-22T12:00:00.000Z'));
      try {
        const on = generateUltimateDemo('pii-noop', { ...DEFAULT_PACK_CONFIG, synthetic_pii: true });
        const off = generateUltimateDemo('pii-noop', { ...DEFAULT_PACK_CONFIG, synthetic_pii: false });

        expect(on.candidates).toEqual(off.candidates);
        expect(on.packsEnabled.synthetic_pii).toBe(true);
        expect(off.packsEnabled.synthetic_pii).toBe(false);
      } finally {
        jest.useRealTimers();
      }
    });

    it('gives every demo candidate a cand_<session>_<n> id that prints as "Candidate n", never a name', () => {
      const bundle = generateUltimateDemo('test-seed', DEFAULT_PACK_CONFIG);
      const demoId = /^cand_[a-z0-9]+_(\d+)$/i;

      for (const c of bundle.candidates) {
        const match = demoId.exec(c.candidate_id);
        expect(match).not.toBeNull();
        expect(candidateRowLabel(null, c.candidate_id)).toBe(`Candidate ${Number(match![1])}`);
      }
    });

    it('should generate deterministic data with same seed', () => {
      const bundle1 = generateUltimateDemo('determinism-test', DEFAULT_PACK_CONFIG);
      const bundle2 = generateUltimateDemo('determinism-test', DEFAULT_PACK_CONFIG);

      expect(bundle1.requisitions.length).toBe(bundle2.requisitions.length);
      expect(bundle1.candidates.length).toBe(bundle2.candidates.length);
      expect(bundle1.events.length).toBe(bundle2.events.length);
      expect(bundle1.requisitions[0].req_id).toBe(bundle2.requisitions[0].req_id);
    });
  });

  describe('Capability Preview', () => {
    it('should include capability preview in bundle', () => {
      const bundle = generateUltimateDemo('test-seed', DEFAULT_PACK_CONFIG);

      expect(bundle.capabilityPreview).toBeDefined();
      expect(bundle.capabilityPreview.enabled).toBeInstanceOf(Array);
      expect(bundle.capabilityPreview.disabled).toBeInstanceOf(Array);
      expect(bundle.capabilityPreview.disabledReasons).toBeDefined();
    });

    it('should show disabled capabilities when packs are off', () => {
      const config = { ...MINIMAL_PACK_CONFIG };
      const bundle = generateUltimateDemo('test-seed', config);

      // With minimal config, some capabilities should be disabled
      expect(bundle.capabilityPreview.disabled.length).toBeGreaterThan(0);
    });
  });
});
