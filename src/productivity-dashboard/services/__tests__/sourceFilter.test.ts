// The source master filter: a candidate attribute applied once at the data
// boundary, carried in the URL and the metrics cache key like every other
// master filter.

import { applySourceFilter, sourceChannelOptions, candidateMatchesSources } from '../sourceFilter';
import { candidateMatchesFilters, hasActiveDimensionalFilters } from '../filterUtils';
import { filtersFingerprint } from '../dataVersion';
import { filtersToSearchParams, searchParamsToFilters } from '../../utils/urlState';
import type { Candidate, Event, Requisition } from '../../types/entities';
import type { MetricFilters } from '../../types';

const cand = (id: string, source: string | null, category?: string): Candidate => ({
  candidate_id: id, req_id: 'R1', source: source ?? '', normalized_source_category: category,
  disposition: 'Active', applied_at: new Date('2026-01-01'), hired_at: null, offer_extended_at: null, offer_accepted_at: null,
} as unknown as Candidate);
const ev = (id: string, candidateId: string | null): Event => ({ event_id: id, candidate_id: candidateId, req_id: 'R1', event_type: 'STAGE_CHANGE', event_at: new Date() } as unknown as Event);
const req = { req_id: 'R1', recruiter_id: 'REC', hiring_manager_id: 'HM' } as unknown as Requisition;
const base: MetricFilters = { dateRange: { startDate: new Date('2026-01-01'), endDate: new Date('2026-12-31') }, useWeighted: false, normalizeByLoad: false };

describe('applySourceFilter', () => {
  const store = {
    candidates: [cand('a', 'LinkedIn Recruiter', 'Sourced'), cand('b', 'Jobs page on your website', 'Applied (Career Site)'), cand('c', null)],
    events: [ev('e1', 'a'), ev('e2', 'b'), ev('e3', null)],
  };
  it('keeps only candidates on the selected channels, and the events on them', () => {
    const view = applySourceFilter(store, ['Sourced']);
    expect(view.candidates.map(c => c.candidate_id)).toEqual(['a']);
    expect(view.events.map(e => e.event_id)).toEqual(['e1', 'e3']); // req-level event stays
  });
  it('returns the same store when nothing is selected, so nothing recomputes', () => {
    expect(applySourceFilter(store, undefined)).toBe(store);
    expect(applySourceFilter(store, [])).toBe(store);
  });
  it('reads a missing source as Unknown, never as a guess', () => {
    expect(candidateMatchesSources(cand('c', null), ['Unknown'])).toBe(true);
    expect(candidateMatchesSources(cand('c', null), ['Sourced'])).toBe(false);
  });
  it('lists the channels present, largest first', () => {
    expect(sourceChannelOptions(store.candidates)).toEqual([
      { value: 'Applied (Career Site)', count: 1 }, { value: 'Sourced', count: 1 }, { value: 'Unknown', count: 1 },
    ]);
  });
});

describe('the rest of the app carries it', () => {
  it('candidateMatchesFilters honours the source filter', () => {
    const f = { ...base, sources: ['Referral'] };
    expect(candidateMatchesFilters(cand('a', 'Employee referral', 'Referral'), [req], f)).toBe(true);
    expect(candidateMatchesFilters(cand('b', 'x', 'Sourced'), [req], f)).toBe(false);
    expect(hasActiveDimensionalFilters(f)).toBe(true);
  });
  it('is part of the metrics cache key', () => {
    expect(filtersFingerprint({ ...base, sources: ['Sourced'] })).not.toBe(filtersFingerprint(base));
  });
  it('round-trips through a shareable link', () => {
    const params = filtersToSearchParams({ ...base, sources: ['Sourced', 'Applied (Career Site)'] }, 'overview');
    const back = searchParamsToFilters(params, base);
    expect(back.sources).toEqual(['Sourced', 'Applied (Career Site)']);
  });
});
