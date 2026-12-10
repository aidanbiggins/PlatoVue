/**
 * CountShareSwitch — "#" or "%": a panel's groups as counts, or as each
 * group's share of the panel's total.
 *
 * Only for panels whose groups do not overlap and add up to the total (a mix:
 * hires by source, open reqs by age). The bars keep their lengths in either
 * mode, so the shape never changes; only the numbers read differently, and a
 * tooltip or aria-label always carries both ("12 of 186, 6%"). The evidence a
 * bar opens is the same rows either way.
 *
 *   const [mode, setMode] = useCountShare();
 *   <CountShareSwitch value={mode} onChange={setMode} ariaLabel="Show hires as" />
 */
import React, { useState } from 'react';
import { Segmented } from '../common/controls';
import { NA, formatPct } from './format';

export type CountShareMode = 'count' | 'share';

const OPTIONS: { value: CountShareMode; label: string; title: string }[] = [
  { value: 'count', label: '#', title: 'Counts' },
  { value: 'share', label: '%', title: 'Share of the total' },
];

interface CountShareSwitchProps {
  value: CountShareMode;
  onChange: (next: CountShareMode) => void;
  ariaLabel: string;
  /**
   * The panel's current picture has no share (the funnel's Cohort view): the
   * switch is hidden but keeps its place, so flipping views never moves the
   * controls. Never shown greyed out: a "%" that does nothing reads as broken.
   */
  shareDisabled?: boolean;
}

export function CountShareSwitch({ value, onChange, ariaLabel, shareDisabled = false }: CountShareSwitchProps) {
  const control = (
    <Segmented size="sm" ariaLabel={ariaLabel} value={value} onChange={onChange} options={OPTIONS} className="shrink-0" />
  );
  if (!shareDisabled) return control;
  return <span className="invisible shrink-0" aria-hidden="true">{control}</span>;
}

/** The panel's mode, '#' first. Not remembered: every visit starts on counts. */
export function useCountShare(): [CountShareMode, (next: CountShareMode) => void] {
  return useState<CountShareMode>('count');
}

/**
 * A count's share of the total in whole percents. A share above zero that
 * would round to 0 reads "<1%", so a small group never reads as none. With no
 * total there is no share: NA.
 */
export function formatShare(count: number, total: number): string {
  if (!(total > 0)) return NA;
  const pct = (count / total) * 100;
  if (count > 0 && pct < 0.5) return '<1%';
  return formatPct(Math.round(pct));
}

/** The number a mode shows: the count, or its share of the total. */
export function countOrShare(mode: CountShareMode, count: number, total: number): string {
  return mode === 'share' ? formatShare(count, total) : count.toLocaleString();
}

/** Both at once, for a tooltip or an aria-label: "12 of 186, 6%". */
export function countAndShare(count: number, total: number): string {
  return `${count.toLocaleString()} of ${total.toLocaleString()}, ${formatShare(count, total)}`;
}

/** A count's share of the total in percent points, unrounded (a chart's value in share mode). */
export function sharePct(count: number, total: number): number {
  return total > 0 ? (count / total) * 100 : 0;
}

/** An axis tick in share mode (the value is already in percent points), whole percents. */
export function pctTick(v: number): string {
  return v > 0 && v < 0.5 ? '<1%' : formatPct(Math.round(v));
}
