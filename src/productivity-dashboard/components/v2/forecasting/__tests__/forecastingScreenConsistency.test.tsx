/**
 * Screen-consistency contract for Plan → Forecasting.
 *
 * Locks in the wave-3 pass: the page title renders, the no-req state is a named
 * empty state, missing values render the `NA` em dash rather than '?' or
 * 'Unknown', the sliders share one class string, and the forecasting surfaces
 * read the one shared confidence colour map.
 */

import * as fs from 'fs';
import * as path from 'path';
import React from 'react';
import { render, screen } from '@testing-library/react';

import { ForecastingTabV2 } from '../ForecastingTabV2';
import type { DashboardConfig } from '../../../../types/config';

// forecastingService pulls in the worker loader; its `import.meta.url` cannot
// be parsed by CJS Jest.
jest.mock('../../../../workers/forecastingWorkerLoader', () => ({
  getForecastingWorker: jest.fn(() => null),
}));

jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: jest.fn(),
}));

const DIR = path.join(__dirname, '..');
const FILES = [
  'ForecastingTabV2.tsx',
  'OracleBacksideV2.tsx',
  'OracleConfidenceWidgetV2.tsx',
  'RoleHealthDashboard.tsx',
];

function read(file: string): string {
  return fs.readFileSync(path.join(DIR, file), 'utf-8');
}

beforeEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useDashboard } = require('../../../../hooks/useDashboardContext');
  useDashboard.mockReturnValue({
    state: { isLoading: false, dataStore: { requisitions: [] } },
  });
});

describe('Forecasting screen — style contract', () => {
  it.each(FILES)('%s never uses transition-all', (file) => {
    expect(read(file)).not.toMatch(/transition-all/);
  });

  it.each(FILES)('%s has no raw h1–h6 markup', (file) => {
    expect(read(file)).not.toMatch(/<h[1-6][\s>]/);
  });

  it.each(FILES)('%s uses no off-scale font size', (file) => {
    expect(read(file)).not.toMatch(/text-\[/);
  });

  it('has no CTA taller than the 44px standard', () => {
    for (const file of FILES) {
      expect(read(file)).not.toMatch(/min-h-\[48px\]/);
    }
  });

  it('renders no missing value as "?" or "Unknown"', () => {
    // RoleHealthDashboard printed '?' on the mobile card and 'Unknown' in the
    // table for the same missing predictedFillDate.
    const source = read('RoleHealthDashboard.tsx');
    expect(source).not.toMatch(/'\?'/);
    expect(source).not.toMatch(/>Unknown</);
  });

  it('declares no local confidence colour map', () => {
    for (const file of FILES) {
      expect(read(file)).not.toMatch(/const confidenceStyles\b/);
    }
  });

  it('routes every range slider through the kit Slider', () => {
    // The kit Slider carries the 44px hit area, the filled track and the
    // touch-sized thumb; a hand-built range input brought back the hairline.
    const sliderFiles = ['OracleBacksideV2.tsx', 'OracleConfidenceWidgetV2.tsx'];
    let sliders = 0;
    for (const file of sliderFiles) {
      const source = read(file);
      expect(source).not.toMatch(/type="range"/);
      sliders += (source.match(/<Slider\b/g) ?? []).length;
    }
    expect(sliders).toBe(3);
  });

  it('does not hand-roll a table body beside SortableHeaderV2', () => {
    // Role health used SortableHeaderV2 for the head and a raw <tbody> below it.
    const source = read('RoleHealthDashboard.tsx');
    expect(source).toMatch(/<DataTableV2\b/);
    expect(source).not.toMatch(/<tbody/);
  });
});

describe('Forecasting screen — render', () => {
  const config = { stageMapping: {} } as unknown as DashboardConfig;

  it('shows the page title and a named empty state with no reqs', () => {
    const { container } = render(
      <ForecastingTabV2
        requisitions={[]}
        candidates={[]}
        events={[]}
        users={[]}
        hmFriction={[]}
        config={config}
      />
    );

    expect(screen.getByRole('heading', { name: 'Forecasting' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /no requisitions loaded/i })).toBeTruthy();
    expect(screen.getByText(/import a csv or connect your ats/i)).toBeTruthy();
    expect(container.innerHTML).not.toMatch(/transition-all/);
  });
});
