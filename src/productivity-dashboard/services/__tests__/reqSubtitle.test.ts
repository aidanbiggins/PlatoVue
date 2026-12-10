import { reqSubtitle } from '../reqSubtitle';

describe('reqSubtitle', () => {
  it('reads job family, level and region', () => {
    expect(reqSubtitle({ job_family: 'Software', function: 'Engineering', level: 'L5', location_region: 'EMEA' })).toBe('Software · L5 · EMEA');
  });
  it('falls back to function when there is no job family', () => {
    expect(reqSubtitle({ job_family: null, function: 'Engineering', level: 'L5', location_region: '' })).toBe('Engineering · L5');
  });
  it('leaves out what the req does not carry and is null when nothing is left', () => {
    expect(reqSubtitle({ job_family: null, function: null, level: null, location_region: null })).toBeNull();
  });
});
