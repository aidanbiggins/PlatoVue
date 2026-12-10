/**
 * hasLeftPipeline — the one rule for "no longer in play on this req":
 * rejected, withdrew, or moved to another req. A transfer is not a
 * rejection (it never counts against pass rates) but the person is gone
 * from this application's pipeline all the same.
 */
import { hasLeftPipeline, LEFT_PIPELINE_DISPOSITIONS } from '../selectors';
import { CandidateDisposition } from '../../../types';

describe('hasLeftPipeline', () => {
  it('is true for rejected, withdrawn and transferred', () => {
    for (const d of [CandidateDisposition.Rejected, CandidateDisposition.Withdrawn, CandidateDisposition.Transferred]) {
      expect(hasLeftPipeline({ disposition: d })).toBe(true);
      expect(LEFT_PIPELINE_DISPOSITIONS.has(d)).toBe(true);
    }
  });
  it('is false for active, hired and incomplete', () => {
    for (const d of [CandidateDisposition.Active, CandidateDisposition.Hired, CandidateDisposition.Incomplete]) {
      expect(hasLeftPipeline({ disposition: d })).toBe(false);
    }
  });
});
