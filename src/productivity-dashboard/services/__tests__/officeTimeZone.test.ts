import { COMPANY_TIME_ZONE, officeNamesOf, officeTimeZone, officesInUse, reqTimeZone, suggestOfficeTimeZone } from '../officeTimeZone';

const req = (offices: string[] | null, location_city: string | null = null) => ({ raw_data: offices ? { offices } : null, location_city });

describe('suggestOfficeTimeZone', () => {
  it.each([
    ['Lakeside, OR', 'America/Los_Angeles'],
    ['San Francisco, CA', 'America/Los_Angeles'],
    ['Riverton, OH', 'America/New_York'],
    ['Austin, TX 78701', 'America/Chicago'],
    ['Kansas City, MO', 'America/Chicago'],
    ['Indianapolis, Indiana', 'America/Indiana/Indianapolis'],
    ['International - Germany', 'Europe/Berlin'],
    ['International - Korea', 'Asia/Seoul'],
    ['International - UK', 'Europe/London'],
  ])('%s → %s', (office, zone) => {
    expect(suggestOfficeTimeZone(office)).toBe(zone);
  });

  it.each(['USA - Remote', 'Canada', 'Australia', '', 'Headquarters'])('names no single-zone place: %s', office => {
    expect(suggestOfficeTimeZone(office)).toBeNull();
  });
});

describe('officeTimeZone', () => {
  it("takes an admin's zone over the name's", () => {
    expect(officeTimeZone('Lakeside, OR', { 'Lakeside, OR': 'America/Denver' })).toBe('America/Denver');
  });

  it('keeps the company zone when an admin chose it', () => {
    expect(officeTimeZone('Lakeside, OR', { 'Lakeside, OR': COMPANY_TIME_ZONE })).toBeNull();
  });

  it('ignores a zone the browser does not know', () => {
    expect(officeTimeZone('Riverton, OH', { 'Riverton, OH': 'Mars/Olympus' })).toBe('America/New_York');
  });
});

describe('reqTimeZone', () => {
  it('is the zone every office shares', () => {
    expect(reqTimeZone(req(['Lakeside, OR', 'San Francisco, CA']))).toBe('America/Los_Angeles');
  });

  it('is null when the offices keep different clocks, or none is known', () => {
    expect(reqTimeZone(req(['Salem, OR', 'Riverton, OH']))).toBeNull();
    expect(reqTimeZone(req(['USA - Remote', 'Lakeside, OR']))).toBeNull();
    expect(reqTimeZone(req([]))).toBeNull();
  });

  it('reads the flattened office when no list was kept', () => {
    expect(officeNamesOf(req(null, 'Riverton, OH'))).toEqual(['Riverton, OH']);
    expect(reqTimeZone(req(null, 'Riverton, OH'))).toBe('America/New_York');
  });
});

describe('officesInUse', () => {
  it('counts the roles naming each office, most first', () => {
    expect(officesInUse([req(['Lakeside, OR']), req(['Lakeside, OR', 'Riverton, OH']), req(['Riverton, OH']), req(['Lakeside, OR'])])).toEqual([
      { office: 'Lakeside, OR', roles: 3 },
      { office: 'Riverton, OH', roles: 2 },
    ]);
  });
});
