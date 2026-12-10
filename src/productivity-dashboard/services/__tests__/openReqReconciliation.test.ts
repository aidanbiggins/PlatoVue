import Papa from 'papaparse';
import { buildOpenReqReconciliation, openReqReconciliationCsv } from '../openReqReconciliation';
import type { ReconciliationContext } from '../openReqReconciliation';
import { buildOpenReqInventory } from '../openReqStatusService';
import type { Candidate, Requisition } from '../../types/entities';
import { RequisitionStatus } from '../../types/entities';
import { DEFAULT_CONFIG } from '../../types/config';

const context: ReconciliationContext = { workspaceId: 'org-1', assessedAt: '2026-09-12T12:00:00.000Z', loadedAt: null, preparedAt: '2026-09-12T13:00:00.000Z', scope: 'Example branch', viewDefinition: 'orgRoot=root&view=data', structureRevision: 3, freshness: 'snapshot' };
const row = (id: string, raw?: unknown, status = RequisitionStatus.Open) => buildOpenReqInventory([{ req_id: id, req_title: id, status, openings_count: 8, raw_data: raw === undefined ? {} : { openings: raw } } as Requisition], [], [], DEFAULT_CONFIG, new Date(context.assessedAt))[0];
const records = (csv: string) => Papa.parse<Record<string, string>>(csv, { header: true }).data;

describe('open requisition reconciliation', () => {
  it('distinguishes reported capacity, remaining demand and assigned openings', () => {
    const report = buildOpenReqReconciliation([row('role', [
      { id: 'open', status: 'open' },
      { id: 'assigned', status: 'closed', application_id: 'candidate-private-id' },
      { id: 'closed', status: 'closed' },
    ])], context);
    expect(report.totals).toMatchObject({ roles: 1, knownRemaining: 1, resolvedRoles: 1, unresolvedRoles: 0 });
    const record = records(openReqReconciliationCsv(report, 'roles'))[0];
    expect(record['Reported ATS capacity (not remaining demand)']).toBe('8');
    expect(record['Openings to fill']).toBe('1');
    expect(record['Counting rule version']).toBe('open-req-inventory-v2');
    expect(record['Assigned opening records (not confirmed starts)']).toBe('1');
    expect(record['Closed unassigned opening records']).toBe('1');
    expect(JSON.stringify(report)).not.toContain('candidate-private-id');
  });
  it('keeps unknown demand separate from known zero and does not sum partial evidence', () => {
    const report = buildOpenReqReconciliation([row('missing'), row('zero', []), row('partial', [{ id: 'valid', status: 'open' }, { status: 'open' }])], context);
    expect(report.totals).toMatchObject({ roles: 3, resolvedRoles: 1, unresolvedRoles: 2, knownRemaining: 0 });
    const output = records(openReqReconciliationCsv(report, 'roles'));
    expect(output.map(record => record['Openings to fill'])).toEqual(['Unknown', '0', 'Unknown']);
  });
  it('does not invent an opening row when individual evidence is absent', () => {
    const output = records(openReqReconciliationCsv(buildOpenReqReconciliation([row('missing')], context), 'openings'));
    expect(output[0]['Opening ID']).toBe('');
    expect(output[0]['Opening state']).toBe('');
    expect(output[0]['Evidence availability']).toContain('this row is not an opening');
  });
  it('deduplicates requisitions without collapsing their multiple manager accounts', () => {
    const first = row('same', [], RequisitionStatus.OnHold);
    first.managerIds = ['manager-1', 'manager-2'];
    const report = buildOpenReqReconciliation([first, first], context);
    expect(report.totals).toMatchObject({ roles: 1, paused: 1 });
    expect(report.roles[0].managerIds).toEqual(['manager-1', 'manager-2']);
  });
  it('holds primitive evidence steady without retaining candidates or source objects', () => {
    const source = row('first', [{ id: 'opening', status: 'open', opened_at: '2026-09-01' }]);
    source.applications = [{ candidate_id: 'private-application', name: 'Private Name' } as Candidate];
    const sourceContext = { ...context };
    const report = buildOpenReqReconciliation([source], sourceContext);
    source.req.req_title = 'changed';
    source.openings[0].state = 'closed';
    source.managerIds.push('new-manager');
    sourceContext.scope = 'another branch';
    expect(report.roles[0].title).toBe('first');
    expect(report.roles[0].openings[0].state).toBe('open');
    expect(report.roles[0].managerIds).not.toContain('new-manager');
    expect(report.context.scope).toBe(context.scope);
    expect(report.totals.applications).toBe(1);
    expect(JSON.stringify(report)).not.toMatch(/Private Name|private-application/);
    expect(openReqReconciliationCsv(report, 'roles')).not.toMatch(/Private Name|private-application/);
  });
  it.each(['=HYPERLINK("https://example.com")', ' +SUM(1,2)', '\t=1+1', '\r@SUM(1)', '-1+2'])('neutralizes spreadsheet formulas in source text: %s', title => {
    const report = buildOpenReqReconciliation([row(title, [])], context);
    expect(records(openReqReconciliationCsv(report, 'roles'))[0].Role).toBe(`'${title}`);
  });
  it('round-trips commas, quotes, carriage returns, line breaks and Unicode', () => {
    const title = 'Engineering, "Énergie"\rNew\nLine';
    const report = buildOpenReqReconciliation([row(title, [])], context);
    const output = records(openReqReconciliationCsv(report, 'roles'));
    expect(output).toHaveLength(1);
    expect(output[0].Role).toBe(title);
    expect(output[0]['Assessment time UTC']).toBe(context.assessedAt);
    expect(output[0]['Data loaded time UTC']).toBe('Unknown');
    expect(output[0]['Structure revision']).toBe('3');
    expect(output[0]['View definition (first data row only; reporting dates do not limit inventory)']).toBe(context.viewDefinition);
  });
  it('exports every supplied role, not just the first UI page, at 10,000-role scale', () => {
    const template = row('template', [{ id: 'opening', status: 'open' }]);
    const rows = Array.from({ length: 10000 }, (_, index) => ({ ...template, req: { ...template.req, req_id: `role-${index}` } }));
    const report = buildOpenReqReconciliation(rows, context);
    expect(report.totals).toMatchObject({ roles: 10000, knownRemaining: 10000 });
    const output = records(openReqReconciliationCsv(report, 'roles'));
    expect(output).toHaveLength(10000);
    expect(output[9999]['Requisition ID']).toBe('role-9999');
    expect(output[9999]['View definition (first data row only; reporting dates do not limit inventory)']).toBe('');
  });
  it('does not multiply a large filter definition by every opening record', () => {
    const largeDefinition = `hiringManagerIds=${'manager-123,'.repeat(10000)}`;
    const report = buildOpenReqReconciliation([row('multi', [{ id: 'first', status: 'open' }, { id: 'second', status: 'open' }])], { ...context, viewDefinition: largeDefinition });
    const csv = openReqReconciliationCsv(report, 'openings');
    expect(csv.split(largeDefinition)).toHaveLength(2);
    expect(csv.length).toBeLessThan(largeDefinition.length + 3000);
  });
  it('handles an empty authorized selection without inventing zero-evidence requisitions', () => {
    const report = buildOpenReqReconciliation([], context);
    expect(report.roles).toEqual([]);
    expect(report.totals.roles).toBe(0);
    expect(openReqReconciliationCsv(report, 'roles').split('\r\n')).toHaveLength(1);
  });
});
