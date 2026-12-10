import { filterScopeLabel } from '../filterScopeLabel';
import { UNSPECIFIED_FILTER_VALUE } from '../../types/metrics';

const users = [{ user_id: 'rec-1', name: 'Opal Abernathy' }];

describe('filterScopeLabel', () => {
  it('is null when nothing narrows the numbers', () => {
    expect(filterScopeLabel({}, users, null)).toBeNull();
  });
  it('names the org-chart chip in its own words', () => {
    expect(filterScopeLabel({}, users, 'Odile Whitfield & team')).toBe('Odile Whitfield & team');
  });
  it('names two filters, and counts past two', () => {
    expect(filterScopeLabel({ recruiterIds: ['rec-1'] }, users, 'Odile Whitfield & team')).toBe('Odile Whitfield & team · Opal Abernathy');
    expect(filterScopeLabel({ businessUnits: ['BETA', UNSPECIFIED_FILTER_VALUE] }, users, 'Odile Whitfield & team')).toBe('Odile Whitfield & team + 2 more');
    expect(filterScopeLabel({ businessUnits: [UNSPECIFIED_FILTER_VALUE] }, users, null)).toBe('Unspecified');
  });
});
