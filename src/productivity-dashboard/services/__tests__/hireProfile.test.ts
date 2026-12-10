import type { Requisition } from '../../types/entities';
import { exemptStatusOf, levelLadderOf } from '../hireProfile';

const req = (custom: Record<string, unknown> | null, level: string | null = null) =>
  ({ raw_data: custom ? { custom_fields: custom } : null, level } as unknown as Requisition);

describe('hireProfile', () => {
  it('reads Greenhouse exempt status, and nothing else as one', () => {
    expect(exemptStatusOf(req({ exempt_status: 'Exempt' }))).toBe('exempt');
    expect(exemptStatusOf(req({ exempt_status: 'Non-Exempt' }))).toBe('non-exempt');
    expect(exemptStatusOf(req({ exempt_status: 'non exempt' }))).toBe('non-exempt');
    expect(exemptStatusOf(req({ exempt_status: 'Hourly' }))).toBe('unknown');
    expect(exemptStatusOf(req({}))).toBe('unknown');
    expect(exemptStatusOf(req(null))).toBe('unknown');
    expect(exemptStatusOf(undefined)).toBe('unknown');
  });

  it('reads the S, P, M ladder from the level, and nothing else as one', () => {
    expect(levelLadderOf(req(null, 'S1 - I'))).toBe('S');
    expect(levelLadderOf(req(null, 'P3 - Band C'))).toBe('P');
    expect(levelLadderOf(req(null, 'M5 - Director'))).toBe('M');
    expect(levelLadderOf(req(null, 'Senior'))).toBe('unknown');
    expect(levelLadderOf(req(null, 'Manager'))).toBe('unknown');
    expect(levelLadderOf(req(null, null))).toBe('unknown');
  });
});
