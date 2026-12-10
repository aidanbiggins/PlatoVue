/**
 * ExpectedFillsStrip — open reqs expected to fill, by month.
 *
 * Each req's simulated P50 fill date (reqForecastService, the same forecast
 * the table and the req drawer show) placed in its month. The model fills a
 * req once (its first hire), so a req with several openings counts once; the
 * label says "reqs", not hires of every opening. Every bar opens its reqs.
 * Reqs with no simulated forecast are not placed: the line under the strip
 * says how many, and the panel's ? (the page help's sentence) says why.
 */
import React, { useMemo } from 'react';
import { format } from 'date-fns';
import type { Candidate } from '../../../types/entities';
import type { ForecastRow } from '../../../services/forecastRowsService';
import { expectedFillsByMonth } from '../../../services/forecastRowsService';
import type { EvidenceLookup } from '../../../services/evidenceRows';
import { requisitionEvidence } from '../../../services/outcomeEvidence';
import { useEvidence } from '../evidence';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { FORECASTING_PANEL_HELP } from '../../../help/pageHelp';

export interface ExpectedFillsStripProps {
  rows: readonly ForecastRow[];
  asOf: Date;
  /** The forecast pass is still placing reqs. */
  computing: boolean;
  candidates: Candidate[];
  lookup: EvidenceLookup;
}

export function ExpectedFillsStrip({ rows, asOf, computing, candidates, lookup }: ExpectedFillsStripProps) {
  const { openEvidence } = useEvidence();
  const { buckets, notForecast } = useMemo(() => expectedFillsByMonth(rows, asOf), [rows, asOf]);
  const rowById = useMemo(() => new Map(rows.map(row => [row.reqId, row])), [rows]);
  const max = Math.max(1, ...buckets.map(b => b.reqIds.length));
  const placed = buckets.reduce((sum, b) => sum + b.reqIds.length, 0);

  const openBucket = (label: string, reqIds: string[]) => {
    openEvidence(requisitionEvidence({
      title: `Expected to fill · ${label}`,
      subtitle: 'Forecasting',
      description: `Open reqs whose simulated fill date (the 50% forecast) falls in ${label === 'Later' ? 'a later month' : label}. A req with several openings counts once: the forecast is its first hire.`,
      label: 'Requisitions',
      reqIds,
      candidates,
      lookup,
      measureHeader: 'Forecast (50%)',
      measureOf: (_req, reqId) => {
        const p50 = rowById.get(reqId)?.forecast?.p50 ?? null;
        return p50 ? { value: p50.getTime(), text: format(p50, 'MMM d, yyyy') } : { value: null, text: 'Not forecast' };
      },
    }));
  };

  return (
    <section className="glass-panel p-4" aria-label="Open reqs expected to fill, by month">
      {/* Which forecast date places a req, and why some are not placed: the page help's sentence, behind the ?. */}
      <SectionHeaderV2 title="Expected fills by month" help={FORECASTING_PANEL_HELP.expectedFills} />
      <div className="mt-3 flex items-end gap-2 overflow-x-auto pb-1" role="list">
        {buckets.map(bucket => {
          const n = bucket.reqIds.length;
          const height = Math.round((n / max) * 64);
          return (
            <div key={bucket.label} role="listitem" className="flex min-w-[56px] flex-1 flex-col items-center gap-1">
              <button
                type="button"
                disabled={n === 0}
                aria-label={`${n} ${n === 1 ? 'req' : 'reqs'} expected to fill in ${bucket.label}${n ? ', open the reqs' : ''}`}
                title={n === 0 ? 'No open req is forecast to fill in this month' : undefined}
                onClick={() => openBucket(bucket.label, bucket.reqIds)}
                className="flex min-h-[44px] w-full flex-col items-center justify-end gap-1 rounded-md px-1 pt-1 outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default disabled:hover:bg-transparent"
              >
                <span className={`text-sm font-semibold tabular-nums ${n ? 'text-foreground' : 'text-muted-foreground'}`}>{n}</span>
                <span className="w-full rounded-sm bg-primary/70" style={{ height: `${Math.max(n ? 4 : 0, height)}px` }} aria-hidden="true" />
              </button>
              <span className="text-xs text-muted-foreground">{bucket.label}</span>
            </div>
          );
        })}
      </div>
      {/* Kept mounted (empty when every req is placed) so the status is announced when it changes. */}
      <p className="mt-2 text-xs text-muted-foreground empty:hidden" role="status">
        {computing
          ? `Forecasting each open req… ${placed} placed so far.`
          : notForecast.length > 0
            ? `${notForecast.length} open ${notForecast.length === 1 ? 'req has' : 'reqs have'} no simulated forecast and ${notForecast.length === 1 ? 'is' : 'are'} not placed.`
            : null}
      </p>
    </section>
  );
}

export default ExpectedFillsStrip;
