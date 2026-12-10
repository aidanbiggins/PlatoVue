import { soWhatForFailureMode } from '../commandCenterService';

describe('soWhatForFailureMode', () => {
  it('gives a consequence for every real failure mode, not a restatement', () => {
    const modes = ['EMPTY_PIPELINE', 'HM_DELAY', 'OFFER_RISK', 'COMPLEXITY_MISMATCH', 'AGING_DECAY', 'STALLED_PIPELINE'];
    for (const m of modes) {
      const text = soWhatForFailureMode(m, 3, 90);
      expect(text).not.toBe('Root cause not yet verified');
      expect(text).not.toMatch(/^3 active candidates after 90 days open$/);
    }
    expect(soWhatForFailureMode('HM_DELAY', 3, 90)).toMatch(/Hiring manager delays/);
    expect(soWhatForFailureMode('AGING_DECAY', 3, 90)).toMatch(/90 days open/);
    expect(soWhatForFailureMode('STALLED_PIPELINE', 1, 40)).toMatch(/1 active candidate but none moving/);
  });
  it('says the root cause is unverified for unknown modes instead of inventing one', () => {
    expect(soWhatForFailureMode('UNKNOWN', 2, 10)).toBe('Root cause not yet verified');
  });
});
