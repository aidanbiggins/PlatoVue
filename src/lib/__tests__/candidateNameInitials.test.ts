/**
 * @jest-environment node
 */
// The initials an initials-only reader sees in place of a candidate's name
// (supabase/functions/_shared/candidateNames.ts, migration 110). The full
// name is reduced inside the function and never reaches that browser.
import { initialsOf } from '../../../supabase/functions/_shared/candidateNames';

it('takes the first and last initials with an ellipsis between them', () => {
  expect(initialsOf('Augustin Ruiz')).toBe('A…R');
  expect(initialsOf('Mary Anne van der Berg')).toBe('M…B');
  expect(initialsOf('  giovanni   ventura vera ')).toBe('G…V');
});

it('gives one initial for a single-word name', () => {
  expect(initialsOf('Madonna')).toBe('M…');
});

it('reads a "Last, First" name the right way round', () => {
  expect(initialsOf('Ruiz, Augustin')).toBe('A…R');
  expect(initialsOf('Smith, John Jr.')).toBe('J…S');
});

it('does not take a suffix as an initial', () => {
  expect(initialsOf('Martin Luther King Jr.')).toBe('M…K');
  expect(initialsOf('Thurston Howell III')).toBe('T…H');
  expect(initialsOf('Jr.')).toBe('J…');
});

it('keeps a whole character as the initial, not a code unit', () => {
  expect(initialsOf('Øyvind Ælfredsson')).toBe('Ø…Æ');
  expect(initialsOf('🙂 Smith')).toBe('🙂…S');
});

it('gives nothing for nothing', () => {
  expect(initialsOf('   ')).toBe('');
});
