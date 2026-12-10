import { commandCenterScopeKey, reqsInDimensionScope } from '../commandCenterScope';
import type { Requisition } from '../../types/entities';

const req = (req_id: string, o: Partial<Requisition> = {}) => ({ req_id, function: 'Eng', business_unit: 'Ops', location_region: 'NA', location_type: 'Remote', ...o }) as Requisition;

describe('Command Center scope: the location type filter', () => {
  const reqs = [req('remote'), req('onsite', { location_type: 'Onsite' }), req('none', { location_type: null } as Partial<Requisition>)];

  it('keeps only reqs of a picked location type, as the metrics engine and Open req status read it', () => {
    expect(reqsInDimensionScope(reqs, { locationTypes: ['Remote'] }).map(r => r.req_id)).toEqual(['remote']);
    expect(reqsInDimensionScope(reqs, {}).map(r => r.req_id)).toEqual(['remote', 'onsite', 'none']);
  });

  it('keys a scoped run by it, so the worker never answers one location type with another', () => {
    expect(commandCenterScopeKey({ locationTypes: ['Remote'] })).toBe('t:Remote');
    expect(commandCenterScopeKey({ locationTypes: [] })).toBeNull();
  });
});
