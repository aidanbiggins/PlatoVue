// atsLinks: deep links back into Greenhouse, and honest labels for candidate
// rows.
//
// Rows carry no name field. A name is resolved at render, through
// CandidateLabel, only for accounts granted `candidate_names.view`; without
// one the label is derived from the id and says what the row is
// ("Application 10000001", "Candidate 42") — never an id dressed up as a
// person. Two regressions are pinned: the bottlenecks drawer once title-cased
// the candidate_id into "Gh-app-10000001", and cand_first_last ids were once
// de-slugged into "Jane Doe". Both are gone on purpose.

import { candidateRowLabel, greenhouseApplicationUrl, greenhouseJobUrl, normalizeGreenhouseHost, configureAtsLinks, greenhouseHost, DEFAULT_GREENHOUSE_HOST } from '../atsLinks';

describe('greenhouseApplicationUrl', () => {
  it('builds a person URL scoped to the application', () => {
    expect(
      greenhouseApplicationUrl({ candidate_id: 'gh-app-10000001', ats_candidate_id: '123' })
    ).toBe('https://app.greenhouse.io/people/123?application_id=10000001');
  });

  it('returns null when the ATS person id is missing', () => {
    expect(
      greenhouseApplicationUrl({ candidate_id: 'gh-app-10000001', ats_candidate_id: null })
    ).toBeNull();
    expect(
      greenhouseApplicationUrl({ candidate_id: 'gh-app-10000001', ats_candidate_id: undefined })
    ).toBeNull();
    expect(
      greenhouseApplicationUrl({ candidate_id: 'gh-app-10000001', ats_candidate_id: '   ' })
    ).toBeNull();
  });

  it('returns null when the ATS person id is not numeric', () => {
    expect(
      greenhouseApplicationUrl({ candidate_id: 'gh-app-10000001', ats_candidate_id: 'abc' })
    ).toBeNull();
    expect(
      greenhouseApplicationUrl({ candidate_id: 'gh-app-10000001', ats_candidate_id: '12a' })
    ).toBeNull();
  });

  it('returns null for non-Greenhouse candidate ids', () => {
    expect(
      greenhouseApplicationUrl({ candidate_id: 'cand_jane_doe', ats_candidate_id: '123' })
    ).toBeNull();
    expect(
      greenhouseApplicationUrl({ candidate_id: 'gh-app-abc', ats_candidate_id: '123' })
    ).toBeNull();
    expect(greenhouseApplicationUrl({ candidate_id: '', ats_candidate_id: '123' })).toBeNull();
  });
});

describe('greenhouseJobUrl', () => {
  afterEach(() => configureAtsLinks({ greenhouseAppHost: null }));

  it('builds the job dashboard URL from the internal req key', () => {
    expect(greenhouseJobUrl({ req_id: 'gh-job-4000001' })).toBe('https://app.greenhouse.io/sdash/4000001');
  });

  it('returns null for a requisition that did not come from Greenhouse', () => {
    expect(greenhouseJobUrl({ req_id: 'REQ-1' })).toBeNull();
    expect(greenhouseJobUrl({ req_id: 'JR900005' })).toBeNull();
    expect(greenhouseJobUrl({ req_id: 'gh-job-abc' })).toBeNull();
    expect(greenhouseJobUrl({ req_id: 'gh-job-' })).toBeNull();
    expect(greenhouseJobUrl({ req_id: 'gh-app-10000001' })).toBeNull();
    expect(greenhouseJobUrl({ req_id: '' })).toBeNull();
  });

  it('uses the per-org host, or one handed in directly (workers)', () => {
    configureAtsLinks({ greenhouseAppHost: 'app2.greenhouse.io' });
    expect(greenhouseJobUrl({ req_id: 'gh-job-4000001' })).toBe('https://app2.greenhouse.io/sdash/4000001');
    expect(greenhouseJobUrl({ req_id: 'gh-job-4000001' }, 'app2')).toBe('https://app2.greenhouse.io/sdash/4000001');
    expect(greenhouseJobUrl({ req_id: 'gh-job-4000001' }, 'evil.example.com')).toBe('https://app2.greenhouse.io/sdash/4000001');
  });
});

describe('candidateRowLabel', () => {
  it('prefers the resolved name', () => {
    expect(candidateRowLabel('Jane Doe', 'gh-app-10000001')).toBe('Jane Doe');
    expect(candidateRowLabel('  Jane Doe  ', 'gh-app-10000001')).toBe('Jane Doe');
  });

  it('labels a nameless Greenhouse row by its application number', () => {
    expect(candidateRowLabel(null, 'gh-app-10000001')).toBe('Application 10000001');
    expect(candidateRowLabel(undefined, 'gh-app-1')).toBe('Application 1');
    expect(candidateRowLabel('', 'gh-app-10000001')).toBe('Application 10000001');
    expect(candidateRowLabel('   ', 'gh-app-10000001')).toBe('Application 10000001');
  });

  it('labels a demo row by its sequence number, never a name', () => {
    // sampleDataGenerator writes cand_<session>_<n>; ultimateDemoGenerator
    // pads n to five digits. Both print the number.
    expect(candidateRowLabel(null, 'cand_a1b2c3_42')).toBe('Candidate 42');
    expect(candidateRowLabel(null, 'cand_a1b2c3_00007')).toBe('Candidate 7');
    expect(candidateRowLabel(null, 'cand_demo_1')).toBe('Candidate 1');
  });

  it('never de-slugs a cand_first_last id into a person', () => {
    // The old prettifier turned these into "Jane Doe" / "Jane". An id is not
    // a name: a name is shown only when the viewer's account resolved one.
    expect(candidateRowLabel(null, 'cand_jane_doe')).toBe('cand_jane_doe');
    expect(candidateRowLabel(null, 'cand_jane_doe_smith')).toBe('cand_jane_doe_smith');
    expect(candidateRowLabel(null, 'cand_jane')).toBe('cand_jane');
  });

  it('falls back to the raw id for anything else', () => {
    expect(candidateRowLabel(null, 'ICIMS-9981')).toBe('ICIMS-9981');
    // Id-less CSV rows get synth_cand_<req>_row_<n>: an id, never a name.
    expect(candidateRowLabel(null, 'synth_cand_REQ-1_row_3')).toBe('synth_cand_REQ-1_row_3');
    expect(candidateRowLabel(null, '')).toBe('');
  });
});

describe('Greenhouse host', () => {
  afterEach(() => configureAtsLinks({ greenhouseAppHost: null }));

  it('normalizes a host, a bare shard name or a pasted URL, and refuses anything else', () => {
    expect(normalizeGreenhouseHost('app2.greenhouse.io')).toBe('app2.greenhouse.io');
    expect(normalizeGreenhouseHost('APP2')).toBe('app2.greenhouse.io');
    expect(normalizeGreenhouseHost('https://app2.greenhouse.io/people/1?application_id=2')).toBe('app2.greenhouse.io');
    expect(normalizeGreenhouseHost('app.greenhouse.io')).toBe('app.greenhouse.io');
    expect(normalizeGreenhouseHost('')).toBeNull();
    expect(normalizeGreenhouseHost('evil.example.com')).toBeNull();
    expect(normalizeGreenhouseHost('app2.greenhouse.io.evil.com')).toBeNull();
  });

  it('builds links for the configured host, and for a host handed in directly (workers)', () => {
    expect(greenhouseHost()).toBe(DEFAULT_GREENHOUSE_HOST);
    configureAtsLinks({ greenhouseAppHost: 'app2.greenhouse.io' });
    expect(greenhouseApplicationUrl({ candidate_id: 'gh-app-10000001', ats_candidate_id: '123' }))
      .toBe('https://app2.greenhouse.io/people/123?application_id=10000001');
    expect(greenhouseApplicationUrl({ candidate_id: 'gh-app-10000001', ats_candidate_id: '123' }, 'app2'))
      .toBe('https://app2.greenhouse.io/people/123?application_id=10000001');
    // An invalid configured host falls back to the default rather than a guess.
    configureAtsLinks({ greenhouseAppHost: 'not a host' });
    expect(greenhouseHost()).toBe(DEFAULT_GREENHOUSE_HOST);
  });
});
