import { hasOpenReqDataGaps, openReqPrimarySignal, openReqSort, openReqView, selectOpenReqRows } from '../openReqPresentation';
import { buildOpenReqInventory } from '../openReqStatusService';
import type { OpenReqRow, OperationalSignal } from '../openReqStatusService';
import { RequisitionStatus } from '../../types/entities';
import type { Requisition } from '../../types/entities';
import { DEFAULT_CONFIG } from '../../types/config';

const signal = (id: string): OperationalSignal => ({ id, title: id, detail: '', action: '', count: null });
const row = (title: string, overrides: Partial<OpenReqRow> = {}): OpenReqRow => ({
  ...buildOpenReqInventory([{ req_id: title, req_title: title, status: RequisitionStatus.Open } as Requisition], [], [], DEFAULT_CONFIG, new Date('2026-09-12'))[0],
  condition: 'No detected issues', signals: [], ...overrides,
});

describe('open requisition portfolio presentation', () => {
  it('uses safe defaults for missing or unsupported URL values', () => {
    expect(openReqView(null)).toBe('all');
    expect(openReqView('invented')).toBe('all');
    expect(openReqView('data')).toBe('data');
    expect(openReqSort('invented')).toBe('priority');
    expect(openReqSort('openings')).toBe('openings');
  });
  it('separates operational attention from source coverage', () => {
    const attention = row('Attention', { condition: 'Needs attention', signals: [signal('no-movement')] });
    const coverage = row('Coverage', { condition: 'Unable to assess', signals: [signal('movement-history-partial')] });
    expect(selectOpenReqRows([attention, coverage], 'attention', false, 'priority')).toEqual([attention]);
    expect(selectOpenReqRows([attention, coverage], 'data', false, 'priority')).toEqual([coverage]);
    expect(hasOpenReqDataGaps(attention)).toBe(false);
  });
  it('keeps paused roles out of the active view unless requested', () => {
    const paused = row('Paused', { condition: 'Paused' });
    const active = row('Active');
    expect(selectOpenReqRows([paused, active], 'all', false, 'title')).toEqual([active]);
    expect(selectOpenReqRows([paused, active], 'paused', false, 'title')).toEqual([paused]);
    expect(selectOpenReqRows([paused, active], 'all', true, 'title')).toEqual([active, paused]);
  });
  it('prioritizes supported attention without mutating the source array', () => {
    const source = [row('Clear'), row('Unknown', { condition: 'Unable to assess' }), row('Attention', { condition: 'Needs attention' })];
    const original = [...source];
    expect(selectOpenReqRows(source, 'all', false, 'priority').map(item => item.req.req_title)).toEqual(['Attention', 'Unknown', 'Clear']);
    expect(source).toEqual(original);
  });
  it('sorts unknown capacity after known zero, not as the largest demand', () => {
    const unknown = row('Unknown', { remaining: null });
    const zero = row('Zero', { remaining: 0 });
    const five = row('Five', { remaining: 5 });
    expect(selectOpenReqRows([unknown, zero, five], 'all', false, 'openings')).toEqual([five, zero, unknown]);
  });
  it('sorts latest activity first and missing activity last', () => {
    const missing = row('Missing');
    const earlier = row('Earlier', { lastActivity: { at: new Date('2026-09-01'), label: 'Application received' } });
    const latest = row('Latest', { lastActivity: { at: new Date('2026-09-11'), label: 'Stage transition' } });
    expect(selectOpenReqRows([missing, earlier, latest], 'all', false, 'activity')).toEqual([latest, earlier, missing]);
  });
  it('shows a supported operational signal before neutral data limitations', () => {
    expect(openReqPrimarySignal(row('Role', { signals: [signal('capacity-unresolved'), signal('no-movement')] }))).toBe('no-movement');
    expect(openReqPrimarySignal(row('Role', { signals: [signal('stage-age-unavailable')] }))).toBe('Some checks need more source data');
    expect(openReqPrimarySignal(row('Role', { condition: 'Paused', signals: [signal('no-movement')] }))).toBe('Paused in the source system');
  });
  it('orders role names as people read numbers: Role 2 before Role 10', () => {
    const names = ['Role 10', 'Role 2', 'Role 1'].map(title => row(title));
    expect(selectOpenReqRows(names, 'all', false, 'title').map(item => item.req.req_title)).toEqual(['Role 1', 'Role 2', 'Role 10']);
  });
});
