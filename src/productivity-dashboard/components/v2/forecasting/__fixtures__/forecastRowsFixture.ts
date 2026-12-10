// Test helper: ForecastRows for a few req ids, with the status the one
// on-track rule would give them (forecastRowsService).
import type { ForecastRow, ForecastStatus } from '../../../../services/forecastRowsService';
import { forecastSummary } from '../../../../services/forecastRowsService';

export const TEST_AS_OF = new Date('2026-10-19T12:00:00');

export function forecastRowFor(reqId: string, status: ForecastStatus, daysLate: number | null = null, overrides: Partial<ForecastRow> = {}): ForecastRow {
  return {
    reqId,
    target: status === 'no-target-date' ? { date: null, source: 'Unavailable' } : { date: '2026-11-12', source: 'TTF SLA', days: 45 },
    targetDate: status === 'no-target-date' ? null : new Date('2026-11-12T12:00:00'),
    status,
    etaP50: null,
    etaP75: null,
    daysLate,
    forecast: null,
    benchmarkRange: null,
    forecastPending: status === 'pending',
    ...overrides,
  };
}

export function forecastProps(entries: Array<[string, ForecastStatus, number?]>) {
  const forecastRows = new Map(entries.map(([id, status, late]) => [id, forecastRowFor(id, status, late ?? null)]));
  return { forecastRows, forecastSummary: forecastSummary(Array.from(forecastRows.values())) };
}
