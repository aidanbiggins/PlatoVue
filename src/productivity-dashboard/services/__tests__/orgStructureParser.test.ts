import { ORG_STRUCTURE_LIMIT, orgScopeNodeIds, reviewOrgRows, suggestOrgColumns, validateOrgPayload } from '../orgStructureParser';
import type { OrgStructurePayload } from '../../types/orgStructure';

const mapping = suggestOrgColumns(['Unique Identifier', 'Name', 'Reports To', 'Line Detail 1']);
const rows = [
  { 'Unique Identifier': 'root', Name: 'Example Leader', 'Reports To': '', 'Line Detail 1': 'VP' },
  { 'Unique Identifier': 'manager', Name: 'Example Manager', 'Reports To': 'root' },
  { 'Unique Identifier': 'report', Name: 'Example Report', 'Reports To': 'manager' },
  { 'Unique Identifier': 'vacancy', Name: 'Engineer (Unfilled)', 'Reports To': 'manager' },
];

describe('organization structure contracts', () => {
  it('maps the supplied export format without retaining extra columns', () => {
    const result = reviewOrgRows(rows.map(row => ({ ...row, Compensation: 'must not retain' })), mapping);
    expect(result.errors).toEqual([]);
    expect(result.rootIds).toEqual(['root']);
    expect(result.nodes[3].kind).toBe('vacancy');
    expect(JSON.stringify(result.nodes)).not.toContain('Compensation');
  });
  it('distinguishes the three reporting depths', () => {
    const nodes = reviewOrgRows(rows, mapping).nodes;
    expect([...orgScopeNodeIds(nodes, 'root', 'own')]).toEqual(['root']);
    expect([...orgScopeNodeIds(nodes, 'root', 'direct')]).toEqual(['root', 'manager']);
    expect(orgScopeNodeIds(nodes, 'root', 'all').size).toBe(4);
    expect(orgScopeNodeIds(nodes, 'missing', 'all').size).toBe(0);
  });
  it('rejects duplicate IDs, missing parents and reporting cycles', () => {
    expect(reviewOrgRows([...rows, rows[1]], mapping).errors.join()).toMatch(/Duplicate/);
    expect(reviewOrgRows([rows[1]], mapping).errors.join()).toMatch(/missing/);
    expect(reviewOrgRows([{ ...rows[0], 'Reports To': 'report' }, ...rows.slice(1)], mapping).errors.join()).toMatch(/cycle/);
  });
  it('keeps truncated labels unknown instead of calling them employees', () => {
    const result = reviewOrgRows([{ ...rows[0], Name: 'A truncated title...' }], mapping);
    expect(result.nodes[0].kind).toBe('unknown');
    expect(result.warnings.join()).toMatch(/truncated/);
  });
  it('bounds the accepted import size', () => {
    expect(reviewOrgRows(Array(ORG_STRUCTURE_LIMIT + 1).fill(rows[0]), mapping).errors[0]).toMatch(/25,000/);
  });
  it('requires valid dates and distinct verified person matches', () => {
    const payload: OrgStructurePayload = { schemaVersion: 1, asOf: '2026-09-12', sourceName: 'Synthetic fixture', nodes: reviewOrgRows(rows, mapping).nodes, matches: { root: 'hm-root' } };
    expect(validateOrgPayload(payload)).toEqual([]);
    expect(validateOrgPayload({ ...payload, asOf: '2026-02-30' })).toContain('Choose a valid export as-of date.');
    expect(validateOrgPayload({ ...payload, matches: { root: 'hm-root', manager: 'hm-root' } })).not.toEqual([]);
    expect(validateOrgPayload({ ...payload, matches: { vacancy: 'hm-vacancy' } })).not.toEqual([]);
  });
  it.each([null, [], {}, { schemaVersion: 1, nodes: [null], matches: {} }, { schemaVersion: 1, nodes: [{ id: {}, name: 'Example' }], matches: {} }])('returns validation errors rather than crashing on malformed data: %p', value => {
    expect(validateOrgPayload(value).length).toBeGreaterThan(0);
  });
  it('rejects unsupported persisted fields rather than accepting hidden personal data', () => {
    const payload = { schemaVersion: 1, asOf: '2026-09-12', sourceName: 'Synthetic', nodes: reviewOrgRows(rows, mapping).nodes, matches: {} };
    expect(validateOrgPayload({ ...payload, salary: 123 })).not.toEqual([]);
    expect(validateOrgPayload({ ...payload, nodes: [{ ...payload.nodes[0], salary: 123 }] })).not.toEqual([]);
  });
  it('uses the same 100-level bound as publication', () => {
    const chain = Array.from({ length: 101 }, (unused, index) => ({ 'Unique Identifier': String(index), Name: `Person ${index}`, 'Reports To': index ? String(index - 1) : '' }));
    expect(reviewOrgRows(chain.slice(0, 100), mapping).errors).toEqual([]);
    expect(reviewOrgRows(chain, mapping).errors.join()).toMatch(/100 levels/);
  });
  it('accepts multiple accounts per person while retaining legacy single-account structures', () => {
    const payload = { schemaVersion: 2, asOf: '2026-09-12', sourceName: 'Synthetic', nodes: reviewOrgRows(rows, mapping).nodes, matches: { root: ['hm-1', 'hm-2'], manager: ['hm-3'] } };
    expect(validateOrgPayload(payload)).toEqual([]);
    expect(validateOrgPayload({ ...payload, matches: { root: ['hm-1', 'hm-2'], manager: ['hm-2'] } })).not.toEqual([]);
    expect(validateOrgPayload({ ...payload, matches: { root: ['hm-1', 'hm-1'] } })).not.toEqual([]);
    expect(validateOrgPayload({ ...payload, matches: { root: [] } })).not.toEqual([]);
  });
  it('supports a 10,000-person reporting tree without a quadratic child-list build', () => {
    const largeRows = Array.from({ length: 10000 }, (unused, index) => ({ 'Unique Identifier': String(index), Name: `Person ${index}`, 'Reports To': index ? '0' : '' }));
    const result = reviewOrgRows(largeRows, mapping);
    expect(result.errors).toEqual([]);
    expect(orgScopeNodeIds(result.nodes, '0', 'all').size).toBe(10000);
  });
});
