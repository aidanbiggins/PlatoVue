/**
 * Candidate names past the pools' size pair first names and surnames anew:
 * every full name is still unique, and no surname piles up on the people
 * further down the list (it once gave about 109 of 270 the same surname).
 */
import { candidateNames, FIRST_NAMES, SURNAMES } from '../demoNames';
import { createRng } from '../rng';

const surnameShare = (names: string[]) => {
  const counts = new Map<string, number>();
  for (const name of names) {
    const last = name.split(' ').slice(1).join(' ');
    counts.set(last, (counts.get(last) ?? 0) + 1);
  }
  return Math.max(...counts.values()) / names.length;
};

it.each([270, 400, 800])('spreads %i names over both pools, each name once', count => {
  const names = candidateNames(count, createRng(7).shuffle);
  expect(names).toHaveLength(count);
  expect(new Set(names).size).toBe(count);
  for (const name of names) {
    const [first, ...rest] = name.split(' ');
    expect(FIRST_NAMES).toContain(first);
    expect(SURNAMES).toContain(rest.join(' '));
  }
  expect(surnameShare(names)).toBeLessThanOrEqual(0.04);
});

it('keeps the first names and surnames distinct up to the pools\' size', () => {
  const names = candidateNames(Math.min(FIRST_NAMES.length, SURNAMES.length), createRng(7).shuffle);
  const firsts = names.map(name => name.split(' ')[0]);
  const lasts = names.map(name => name.split(' ').slice(1).join(' '));
  expect(new Set(firsts).size).toBe(names.length);
  expect(new Set(lasts).size).toBe(names.length);
});
