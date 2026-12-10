import { firstOpenedAt, transformRawData } from '../rowTransform';
import { fillClockStart } from '../fillClock';
import type { Candidate } from '../../types/entities';

// Greenhouse moves a job's opened_at forward when it is reopened; the first
// opening's date stays put. A req's age and "opened" date read the earliest.
describe('req opened date', () => {
  it('keeps the earliest of the job date and the first opening, ignoring missing or invalid ones', () => {
    expect(firstOpenedAt('2026-09-01T00:00:00Z', '2025-03-04T00:00:00Z')?.toISOString()).toBe('2025-03-04T00:00:00.000Z');
    expect(firstOpenedAt('2025-01-01T00:00:00Z', '2025-03-04T00:00:00Z')?.toISOString()).toBe('2025-01-01T00:00:00.000Z');
    expect(firstOpenedAt('2026-09-01T00:00:00Z', null)?.toISOString()).toBe('2026-09-01T00:00:00.000Z');
    expect(firstOpenedAt(null, 'not a date')).toBeNull();
    expect(firstOpenedAt(null, null)).toBeNull();
  });

  it('a reopened req keeps its first open date, and the ATS date is still there', () => {
    const { requisitions } = transformRawData([{ req_id: 'gh-job-1', opened_at: '2026-09-01T00:00:00Z', first_opening_opened_at: '2025-03-04T00:00:00Z' }], [], [], []);
    expect(requisitions[0].opened_at?.toISOString()).toBe('2025-03-04T00:00:00.000Z');
    expect(requisitions[0].ats_opened_at?.toISOString()).toBe('2026-09-01T00:00:00.000Z');
  });
});

describe('fill clock after the opened-date switch', () => {
  it('still refuses a job date that ratcheted past the application, though opened_at now reads the first opening', () => {
    const { requisitions } = transformRawData([{ req_id: 'gh-job-1', opened_at: '2026-09-01T00:00:00Z', first_opening_opened_at: '2025-03-04T00:00:00Z', raw_data: { openings: [{ id: 1, opened_at: '2025-03-04T00:00:00Z' }, { id: 2, opened_at: '2025-06-01T00:00:00Z' }] } }], [], [], []);
    const start = fillClockStart({ candidate_id: 'gh-app-9', applied_at: new Date('2026-05-01T00:00:00Z') } as Candidate, requisitions[0]);
    expect(start.at).toBeNull();
  });
});
