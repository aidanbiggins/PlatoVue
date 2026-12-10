// Chart geometry coverage
//
// `services/chartTheme.useChartDefaults` owns the mobile chart geometry: the
// x-axis tick thinning (four ticks max on a phone), the smaller tick font, the
// label truncation, the standard heights and the series cap. A V2 file that
// renders a Recharts `ResponsiveContainer` and hand-rolls those numbers is how
// two charts on the same screen end up different heights.
//
// This asserts the rule over `components/v2/**` and names — with a reason each
// — the files that are legitimately outside it. The exemption list only ever
// shrinks. (`components/pipeline-health/PipelineHealthCard.tsx` also renders a
// chart but sits outside `v2/`, so it is not in scope here.)

import * as fs from 'fs';
import * as path from 'path';

const V2_DIR = path.resolve(__dirname, '../../components/v2');

/**
 * Files that render a `ResponsiveContainer` without `useChartDefaults`, and
 * why. Every entry is a chart whose x axis is not a category axis, so the tick
 * thinning `xAxisProps` exists for has nothing to thin.
 */
const EXEMPT: Record<string, string> = {
  'OffersTabV2.tsx':
    'horizontal bars — the XAxis is type="number"; the categories are on the YAxis',
  'HMFrictionTabV2.tsx':
    'horizontal bars and a scatter — both axes are type="number"',
  'SourceEffectivenessTabV2.tsx':
    'horizontal bars — the XAxis is type="number"',
  'velocity-insights/MiniChartsV2.tsx':
    'fixed-size sparklines; axes are hidden and the caller sizes the card',
  'velocity-insights/VelocityInsightsTabV2.tsx':
    'horizontal bars and sparklines with hidden axes',
  'exec-brief/WeeklyHiringUpdateView.tsx':
    'print/PDF and public-share surface — geometry is fixed by the page, not the viewport',
  'forecasting/RoleHealthDashboard.tsx':
    'horizontal bars — the XAxis is type="number"',
};

function walk(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      walk(full, acc);
    } else if (entry.name.endsWith('.tsx')) {
      acc.push(full);
    }
  }
  return acc;
}

describe('Chart geometry coverage', () => {
  const chartFiles = walk(V2_DIR)
    .filter((file) => /ResponsiveContainer/.test(fs.readFileSync(file, 'utf-8')))
    .map((file) => path.relative(V2_DIR, file));

  test('CHART-001: the sweep finds the V2 chart files', () => {
    expect(chartFiles.length).toBeGreaterThan(5);
  });

  test('CHART-002: every category-axis chart uses useChartDefaults', () => {
    const offenders = chartFiles.filter((file) => {
      if (file in EXEMPT) return false;
      const source = fs.readFileSync(path.join(V2_DIR, file), 'utf-8');
      return !/useChartDefaults/.test(source);
    });

    expect(offenders).toEqual([]);
  });

  test('CHART-003: no exemption outlives the file it names', () => {
    const stale = Object.keys(EXEMPT).filter(
      (file) => !fs.existsSync(path.join(V2_DIR, file)),
    );
    expect(stale).toEqual([]);
  });

  test('CHART-004: every exemption carries a reason', () => {
    for (const [file, reason] of Object.entries(EXEMPT)) {
      expect(reason.length).toBeGreaterThan(20);
      expect(file).toMatch(/\.tsx$/);
    }
  });
});
