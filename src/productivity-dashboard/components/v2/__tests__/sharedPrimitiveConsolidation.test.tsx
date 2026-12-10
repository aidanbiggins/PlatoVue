/**
 * One primitive per concept.
 *
 * AUDIT_ROUND2 findings 1.1, 1.2, 1.6, 1.7 and 1.8: the wave agents each
 * consolidated a primitive inside their own screen group, so the app ended up
 * with two `SectionHeaderV2` components, three badge dialects, two `formatPct`
 * contracts and eight local `STAT_LABEL` constants. Each assertion here locks
 * one of those back down.
 */

import * as fs from 'fs';
import * as path from 'path';
import React from 'react';
import { render, screen } from '@testing-library/react';

import { Badge } from '../../common/controls';
import { BUTTON_SIZE } from '../../common/buttonStyles';
import { STAT_LABEL, FIELD_LABEL, BADGE, TONE } from '../../common/controls/controlStyles';
import { formatHours, formatPct, NA } from '../format';
import { ScaleToggle } from '../../../hooks/useChartScale';
import { SectionHeaderV2 } from '../SectionHeaderV2';

const V2_DIR = path.join(__dirname, '..');

function walk(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      walk(full, acc);
    } else if (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts')) {
      acc.push(full);
    }
  }
  return acc;
}

const V2_FILES = walk(V2_DIR);

function read(file: string): string {
  return fs.readFileSync(file, 'utf-8');
}

function rel(file: string): string {
  return path.relative(V2_DIR, file).split(path.sep).join('/');
}

describe('one SectionHeaderV2', () => {
  it('gives crowded chart controls their own full-width row', () => {
    const { container } = render(<SectionHeaderV2 title="Weekly activity" actionsPlacement="below" actions={<button>Chart series</button>} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).not.toContain('md:flex-row');
    expect(screen.getByRole('button', { name: 'Chart series' }).parentElement?.className).toContain('w-full');
  });

  it('keeps inline controls on the title row on phones, bounded so a scrollable control row is not clipped', () => {
    const { container } = render(<SectionHeaderV2 title="Weekly activity" actions={<button>Chart series</button>} />);
    const root = container.firstElementChild as HTMLElement;
    // One row that wraps: a small control sits beside the title, a wide one drops under it.
    expect(['flex-row', 'flex-wrap', 'items-center'].every(c => root.classList.contains(c))).toBe(true);
    expect(root.classList.contains('flex-col')).toBe(false);
    expect(root.classList.contains('md:flex-row')).toBe(true);
    const actions = screen.getByRole('button', { name: 'Chart series' }).parentElement;
    expect(actions?.classList.contains('min-w-0')).toBe(true);
    expect(actions?.classList.contains('max-w-full')).toBe(true);
    expect(actions?.classList.contains('flex-shrink-0')).toBe(false);
  });

  it('only components/v2/SectionHeaderV2.tsx declares one', () => {
    const declaring = V2_FILES.filter((f) => /function SectionHeaderV2\b/.test(read(f))).map(rel);
    expect(declaring).toEqual(['SectionHeaderV2.tsx']);
  });

  it('the HM tabs import the canonical one, not a copy from hmShared', () => {
    for (const file of ['HMFrictionTabV2.tsx', 'HMOverviewV2.tsx']) {
      const src = read(path.join(V2_DIR, file));
      expect(src).toMatch(/import \{ SectionHeaderV2 \} from '\.\/SectionHeaderV2'/);
      expect(src).not.toMatch(/SectionHeaderV2[^\n]*from '\.\/hmShared'/);
    }
  });
});

describe('one formatter set in format.ts', () => {
  it('no v2 file keeps a local formatHours or formatPct', () => {
    const offenders = V2_FILES.filter(
      (f) => rel(f) !== 'format.ts' && /(?:function|const) format(Hours|Pct)\b/.test(read(f)),
    ).map(rel);
    expect(offenders).toEqual([]);
  });

  it('formatHours reads in hours under a day and days above it', () => {
    expect(formatHours(18.4)).toBe('18.4h');
    expect(formatHours(36)).toBe('1.5d');
  });

  it('formatPct keeps null null and never prints 0% for unknown', () => {
    expect(formatPct(null)).toBe(NA);
    expect(formatPct(undefined)).toBe(NA);
    expect(formatPct(NaN)).toBe(NA);
  });

  it('formatPct prints a rate at whole points, a sub-point rate to one decimal', () => {
    expect(formatPct(0)).toBe('0%');
    expect(formatPct(0.4)).toBe('0.4%');
    expect(formatPct(72.4)).toBe('72%');
  });

  it('formatPct signs a change and always gives it one decimal', () => {
    expect(formatPct(12.5, { signed: true })).toBe('+12.5%');
    expect(formatPct(-3, { signed: true })).toBe('-3.0%');
    expect(formatPct(0, { signed: true })).toBe('0.0%');
  });
});

describe('one STAT_LABEL', () => {
  it('no v2 file declares the stat-label string as a local constant', () => {
    const offenders = V2_FILES.filter((f) =>
      /const STAT_LABEL\s*(:[^=]*)?=\s*['"]/.test(read(f)),
    ).map(rel);
    expect(offenders).toEqual([]);
  });

  it('is the field label at a heavier weight, and carries no margin of its own', () => {
    expect(STAT_LABEL).toContain('text-xs');
    expect(STAT_LABEL).not.toContain('uppercase');
    expect(STAT_LABEL).not.toContain('tracking-wider');
    expect(STAT_LABEL).toContain('font-semibold');
    expect(STAT_LABEL).not.toMatch(/\bmb-/);
    expect(FIELD_LABEL).toContain('font-medium');
    expect(FIELD_LABEL).not.toMatch(/\bmb-/);
  });
});

describe('one badge dialect', () => {
  it('the kit badge is the rounded-md tone pill', () => {
    render(<Badge tone="destructive">3 breached</Badge>);
    const el = screen.getByText('3 breached');
    expect(el.className).toContain('rounded-md');
    // 12px, the legibility floor (Untitled's smallest badge).
    expect(el.className).toContain('text-xs');
    expect(el.className).toContain('text-destructive');
    // A chip is rounded-full; a badge is not.
    expect(el.className).not.toContain('rounded-full');
  });

  it('BADGE and TONE stay the one source the audits read', () => {
    expect(BADGE).toContain('rounded-md');
    expect(Object.keys(TONE)).toEqual(
      expect.arrayContaining(['neutral', 'success', 'warning', 'destructive', 'info']),
    );
  });

  it('the Capacity and Bottleneck panels no longer ship the -subtle + ring pill', () => {
    for (const file of [
      'capacity/TeamWorkloadSummaryV2.tsx',
      'capacity/RebalanceRecommendationsV2.tsx',
      'bottlenecks/ReqDrilldownDrawerV2.tsx',
    ]) {
      expect(read(path.join(V2_DIR, file))).not.toMatch(/rounded-full[^"'`]*ring-1/);
    }
  });
});

describe('44px on a phone', () => {
  it('a small button is dense on desktop only', () => {
    expect(BUTTON_SIZE.sm).toContain('min-h-[44px]');
    expect(BUTTON_SIZE.sm).toContain('md:min-h-[36px]');
  });

  it('the log/linear toggle is 44px in both axes on touch', () => {
    render(<ScaleToggle scale="log" onChange={() => undefined} />);
    for (const name of ['Log', 'Linear']) {
      const btn = screen.getByRole('button', { name });
      expect(btn.className).toContain('min-h-[44px]');
      expect(btn.className).toContain('min-w-[44px]');
      expect(btn.className).toContain('md:min-w-0');
    }
  });
});
