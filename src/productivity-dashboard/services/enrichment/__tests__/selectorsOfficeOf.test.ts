import { officeOf } from '../selectors';

describe('officeOf: where the role sits, from any ATS', () => {
  test('Greenhouse: the one office in raw_data.offices', () => {
    expect(officeOf({ raw_data: { offices: ['Lakeside, OR'] }, location_city: 'Lakeside, OR' })).toBe('Lakeside, OR');
    expect(officeOf({ raw_data: { offices: [{ name: ' San Francisco, CA ' }] }, location_city: null })).toBe('San Francisco, CA');
  });

  test('Greenhouse: no office or several name no single place, even when location_city holds the first', () => {
    expect(officeOf({ raw_data: { offices: [] }, location_city: null })).toBeNull();
    expect(officeOf({ raw_data: { offices: ['Eugene, OR', 'Remote'] }, location_city: 'Eugene, OR' })).toBeNull();
  });

  test('every other source: location_city as recorded', () => {
    expect(officeOf({ raw_data: null, location_city: 'Austin' })).toBe('Austin');
    expect(officeOf({ raw_data: { req_title: 'x' }, location_city: ' Eugene, OR ' })).toBe('Eugene, OR');
    expect(officeOf({ raw_data: null, location_city: '  ' })).toBeNull();
    expect(officeOf({ raw_data: null, location_city: null })).toBeNull();
    expect(officeOf(undefined)).toBeNull();
  });
});
