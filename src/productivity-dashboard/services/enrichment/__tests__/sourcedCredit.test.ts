/**
 * sourcedCredit — an application is sourced when it is credited to someone
 * AND its channel shows sourcing (owner's rule, 2026-10-10). Fixtures go
 * through the same source normalization enrichment runs, so the fallback
 * that files a credited no-source row as Sourced is exercised, not assumed.
 */
import {
  isInboundApplication,
  isReferralApplication,
  isSourcedCredit,
  isUncreditedSourced,
  showsSourcing,
} from '../sourcedCredit';
import { normalizeSourceRows, type SourceCategoryMapping } from '../../../../shared/sourceCategory';
import type { Candidate } from '../../../types';

interface Raw {
  sourced_by_id?: string | null;
  source?: string;
  raw_source?: string | null;
  source_type?: string | null;
  is_prospect?: boolean | null;
}

/** A Greenhouse row as the backfill stores it, then normalized as enrichment does. */
function app(raw: Raw, mappings?: SourceCategoryMapping[]): Candidate {
  const row = {
    candidate_id: 'c', req_id: 'r',
    sourced_by_id: raw.sourced_by_id ?? null,
    source: raw.source ?? 'Other',
    raw_source: raw.raw_source === undefined ? (raw.source ?? undefined) : (raw.raw_source ?? undefined),
    source_type: raw.source_type ?? null,
    is_prospect: raw.is_prospect ?? null,
  };
  return normalizeSourceRows([row], mappings).candidates[0] as unknown as Candidate;
}

const groupsOf = (c: Candidate) => ({
  sourced: isSourcedCredit(c),
  uncredited: isUncreditedSourced(c),
  referral: isReferralApplication(c),
  inbound: isInboundApplication(c),
});

describe('isSourcedCredit', () => {
  it('counts a credit on a Greenhouse Prospecting source as sourced', () => {
    const c = app({ sourced_by_id: 'src-1', source: 'LinkedIn', source_type: 'Prospecting' });
    expect(c.normalized_source_category).toBe('Sourced');
    expect(groupsOf(c)).toEqual({ sourced: true, uncredited: false, referral: false, inbound: false });
  });

  it('does not count a credit on an Indeed job-board applicant: that is whoever loaded or moved it', () => {
    const c = app({ sourced_by_id: 'src-1', source: 'Indeed', source_type: 'Third-party boards' });
    expect(c.normalized_source_category).toBe('Applied (Job Board)');
    expect(groupsOf(c)).toEqual({ sourced: false, uncredited: false, referral: false, inbound: true });
  });

  it('counts an Indeed source filed under Prospecting as sourced: the ATS source type decides', () => {
    const c = app({ sourced_by_id: 'src-1', source: 'Indeed', source_type: 'Prospecting' });
    expect(c.normalized_source_category).toBe('Sourced');
    expect(isSourcedCredit(c)).toBe(true);
  });

  it('counts a credited prospect as sourced, even with no source named', () => {
    const c = app({ sourced_by_id: 'src-1', source: 'Other', raw_source: null, source_type: null, is_prospect: true });
    expect(c.normalized_source_category).toBe('Sourced');
    expect(isSourcedCredit(c)).toBe(true);
  });

  it('does not let the credited fallback make an Other source with no type sourced', () => {
    // Normalization files this row as Sourced because the credit is all it has.
    const c = app({ sourced_by_id: 'hm-1', source: 'Other', raw_source: null, source_type: null });
    expect(c.normalized_source_category).toBe('Sourced');
    expect(showsSourcing(c)).toBe(false);
    expect(groupsOf(c)).toEqual({ sourced: false, uncredited: false, referral: false, inbound: true });
  });

  it('never counts a referral as sourced, whoever is credited', () => {
    const c = app({ sourced_by_id: 'emp-9', source: 'Employee Referral', source_type: 'Referrals' });
    expect(groupsOf(c)).toEqual({ sourced: false, uncredited: false, referral: true, inbound: false });
  });

  it('counts a source named for prospecting with no source type as sourced', () => {
    const c = app({ sourced_by_id: 'src-1', source: 'LinkedIn (Prospecting)', source_type: null });
    expect(c.normalized_source_category).toBe('Sourced');
    expect(isSourcedCredit(c)).toBe(true);
  });

  it('is never sourced without a credit: a sourcing channel with no one named is "Sourced, no sourcer credit"', () => {
    const c = app({ sourced_by_id: null, source: 'LinkedIn', source_type: 'Prospecting' });
    expect(groupsOf(c)).toEqual({ sourced: false, uncredited: true, referral: false, inbound: false });
    expect(isSourcedCredit(app({ sourced_by_id: null, source: 'Indeed', source_type: 'Third-party boards' }))).toBe(false);
  });

  it('honours an org mapping that names a source as sourcing', () => {
    const mapping: SourceCategoryMapping[] = [{ rawSource: 'Indeed Resume', category: 'Sourced' }];
    const c = app({ sourced_by_id: 'src-1', source: 'Indeed Resume', source_type: 'Third-party boards' }, mapping);
    expect(c.normalized_source_category).toBe('Sourced');
    expect(isSourcedCredit(c, mapping)).toBe(true);
    // Asked without the mapping, the channel no longer shows sourcing.
    expect(isSourcedCredit(c)).toBe(false);
  });

  it('puts every application in exactly one of the four groups', () => {
    const rows = [
      app({ sourced_by_id: 'src-1', source: 'LinkedIn', source_type: 'Prospecting' }),
      app({ sourced_by_id: 'src-1', source: 'Indeed', source_type: 'Third-party boards' }),
      app({ sourced_by_id: 'rec-1', source: 'Jobs page on your website', source_type: 'Jobs page' }),
      app({ sourced_by_id: 'rec-1', source: 'Northwind Staffing', source_type: 'Agencies' }),
      app({ sourced_by_id: 'rec-1', source: 'Internal Applicant', source_type: 'Internal' }),
      app({ sourced_by_id: 'hm-1', source: 'Other', raw_source: null, source_type: null }),
      app({ sourced_by_id: 'emp-9', source: 'Employee Referral', source_type: 'Referrals' }),
      app({ sourced_by_id: null, source: 'Employee Referral', source_type: 'Referrals' }),
      app({ sourced_by_id: null, source: 'LinkedIn (Prospecting)' }),
      app({ sourced_by_id: null, source: 'Indeed', source_type: 'Third-party boards' }),
      app({ sourced_by_id: null, source: 'Other', raw_source: null, source_type: null }),
      app({ sourced_by_id: 'src-1', source: 'Other', raw_source: null, source_type: null, is_prospect: true }),
    ];
    for (const c of rows) {
      const g = groupsOf(c);
      expect(Object.values(g).filter(Boolean)).toHaveLength(1);
    }
    expect(rows.filter(c => isSourcedCredit(c))).toHaveLength(2);
    expect(rows.filter(c => isUncreditedSourced(c))).toHaveLength(1);
    expect(rows.filter(c => isReferralApplication(c))).toHaveLength(2);
    expect(rows.filter(c => isInboundApplication(c))).toHaveLength(7);
  });
});
