import { daysOpenText } from '../execReportService';
import { soWhatForFailureMode } from '../commandCenterService';

describe('days_open null propagation (data truth: no opened date is unknown, not 0)', () => {
  it('formats unknown age as words, never 0d', () => {
    expect(daysOpenText(null)).toBe('open date unknown');
    expect(daysOpenText(42)).toBe('42d open');
  });
  it('so-what for aging reqs does not print a fabricated 0 days', () => {
    expect(soWhatForFailureMode('AGING_DECAY', 2, null)).not.toMatch(/\b0 days\b/);
    expect(soWhatForFailureMode('AGING_DECAY', 2, 95)).toMatch(/95 days open/);
  });
});
