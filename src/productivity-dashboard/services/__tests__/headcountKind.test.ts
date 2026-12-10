/**
 * New position, backfill or unbudgeted: one mapping for the weekly update
 * and the Leader view, and the words a screen or a file prints for it.
 */
import { headcountKindOf, headcountLabel, headcountRecordedOf } from '../headcountKind';
import { HeadcountType, type Requisition } from '../../types/entities';

const req = (value: unknown, headcount_type: HeadcountType | null = null) =>
  ({ headcount_type, raw_data: value === undefined ? null : { custom_fields: { additional_headcount_or_replacement: value } } }) as Pick<Requisition, 'headcount_type' | 'raw_data'>;

describe('headcountKind', () => {
  it.each([
    ['New Headcount', 'New', 'New position'],
    ['Backfill', 'Backfill', 'Backfill'],
    ['Post for Competitive Fill', 'Backfill', 'Backfill'],
    ['Unapproved Position', 'Unbudgeted', 'Unbudgeted'],
    ['Something Else', 'Unspecified', 'Something Else'],
  ])('reads %s as %s and prints it as %s', (value, kind, label) => {
    const r = req(value);
    expect(headcountKindOf(r)).toBe(kind);
    expect(headcountRecordedOf(r)).toBe(value);
    expect(headcountLabel(headcountKindOf(r), headcountRecordedOf(r))).toBe(label);
  });

  it('says Not recorded when the source wrote nothing, never a guess', () => {
    for (const r of [req(undefined), req(''), req('   '), req(42)]) {
      expect(headcountKindOf(r)).toBe('Unspecified');
      expect(headcountRecordedOf(r)).toBeNull();
      expect(headcountLabel('Unspecified', null)).toBe('Not recorded');
    }
  });

  it('prefers the source column over the custom field, and prints Intern as written', () => {
    expect(headcountKindOf(req('Backfill', HeadcountType.New))).toBe('New');
    const intern = req(undefined, HeadcountType.Intern);
    expect(headcountKindOf(intern)).toBe('Unspecified');
    expect(headcountLabel(headcountKindOf(intern), headcountRecordedOf(intern))).toBe('Intern');
  });

  it('reads an imported file\'s answer back from where it is saved, after a reload', () => {
    const reloaded = { headcount_type: null, raw_data: { headcount_type: 'Backfill' } } as Pick<Requisition, 'headcount_type' | 'raw_data'>;
    expect(headcountKindOf(reloaded)).toBe('Backfill');
    expect(headcountRecordedOf(reloaded)).toBe('Backfill');
  });

  it('ignores a value from a different column (Requisition Type, Full Time) and falls through to the ATS field', () => {
    const regular = { headcount_type: 'Regular' as HeadcountType, raw_data: { custom_fields: { additional_headcount_or_replacement: 'Backfill' } } } as Pick<Requisition, 'headcount_type' | 'raw_data'>;
    expect(headcountKindOf(regular)).toBe('Backfill');
    const fullTime = { headcount_type: 'Full Time' as HeadcountType, raw_data: null } as Pick<Requisition, 'headcount_type' | 'raw_data'>;
    expect(headcountKindOf(fullTime)).toBe('Unspecified');
    expect(headcountRecordedOf(fullTime)).toBeNull();
  });
});
