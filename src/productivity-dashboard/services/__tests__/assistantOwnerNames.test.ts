import { ownerNamesForPack, restoreOwnerNames, restoreOwnerNamesInText } from '../assistantOwnerNames';
import { buildAnonymizationMaps } from '../askFactPackService';
import type { Requisition, User } from '../../types/entities';

const users = [
  { user_id: 'u-b', name: 'Bea Recruiter' },
  { user_id: 'u-a', name: 'Al Manager' },
  { user_id: 'u-c', name: '' },
] as unknown as User[];
const reqs = [
  { req_id: 'r1', hiring_manager_id: 'u-a' },
  { req_id: 'r2', hiring_manager_id: 'u-c' },
] as unknown as Requisition[];

describe('ownerNamesForPack', () => {
  it('maps each pack label back to the name of the person it stands for', () => {
    const maps = buildAnonymizationMaps(users, reqs);
    const names = ownerNamesForPack(users, reqs);
    expect(names.get(maps.recruiters.get('u-b')!)).toBe('Bea Recruiter');
    expect(names.get(maps.hms.get('u-a')!)).toBe('Al Manager');
    // No name recorded: the label stays, rather than an invented name.
    expect(names.has(maps.hms.get('u-c')!)).toBe(false);
  });

  it('passes names through the display function (data masking)', () => {
    const names = ownerNamesForPack(users, reqs, (name) => `masked:${name}`);
    expect([...names.values()]).toContain('masked:Al Manager');
  });
});

describe('restoreOwnerNames', () => {
  const names = new Map([['Manager 1', 'Al Manager'], ['Recruiter 2', 'Bea Recruiter']]);

  it('swaps labels in prose and leaves unknown labels alone', () => {
    expect(restoreOwnerNamesInText('Manager 1 owes feedback; Manager 9 too.', names))
      .toBe('Al Manager owes feedback; Manager 9 too.');
  });

  it('does not touch a job title that ends in a number', () => {
    expect(restoreOwnerNamesInText('Hiring for Engineering Manager 1 is open', names))
      .toBe('Hiring for Engineering Manager 1 is open');
    expect(restoreOwnerNamesInText('tasks for Manager 1', names)).toBe('tasks for Al Manager');
    expect(restoreOwnerNamesInText('Ask Manager 1 today.', names)).toBe('Ask Al Manager today.');
    expect(restoreOwnerNames({ req_title: 'Manager 1' }, names)).toEqual({ req_title: 'Manager 1' });
  });

  it('walks an answer: headline, table rows and callouts', () => {
    const answer = {
      headline: 'Recruiter 2 is overloaded',
      blocks: [
        { type: 'table', rows: [{ owner_label: 'Manager 1', due_in_days: -3 }] },
        { type: 'callout', text: 'Ask Manager 1 today.' },
      ],
    };
    const restored = restoreOwnerNames(answer, names);
    expect(restored.headline).toBe('Bea Recruiter is overloaded');
    expect(restored.blocks[0]).toEqual({ type: 'table', rows: [{ owner_label: 'Al Manager', due_in_days: -3 }] });
    expect(restored.blocks[1]).toEqual({ type: 'callout', text: 'Ask Al Manager today.' });
    expect(answer.headline).toBe('Recruiter 2 is overloaded');
  });
});
