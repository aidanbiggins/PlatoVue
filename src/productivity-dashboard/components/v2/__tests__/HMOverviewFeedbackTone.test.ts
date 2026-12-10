// The HM leaderboard colours Feedback wait with the HM friction page's own
// bands (hours), not a hard-coded 3 days. LatencyStats.median is in days.
import { feedbackWaitTone } from '../HMOverviewV2';

describe('feedbackWaitTone', () => {
  it('is plain within the fast band (24h), amber within the slow band (48h), red beyond', () => {
    expect(feedbackWaitTone(0.5)).toBe('text-foreground');
    expect(feedbackWaitTone(1)).toBe('text-foreground');
    expect(feedbackWaitTone(1.5)).toContain('text-warning');
    expect(feedbackWaitTone(2)).toContain('text-warning');
    expect(feedbackWaitTone(2.5)).toContain('text-destructive');
    // The old rule coloured nothing until past 3 days.
    expect(feedbackWaitTone(3)).toContain('text-destructive');
  });
});
