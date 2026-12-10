/**
 * How one requisition's complexity score was calculated, for the shared
 * evidence drawer (Recruiter page → Requisitions → Complexity).
 *
 * The score is four weights multiplied together (calculateReqComplexityScore):
 * level × market × niche × hiring manager. The weights are read with
 * getComplexityBreakdown over the same config and the same HM weights the
 * metrics run scored with (createHMWeightsMap over its HM friction), so the
 * product is the table's number. This file only says, for each weight, which
 * field of the req it came from and whether it fell back to the default 1.00;
 * whether a weight defaults is decided by the scoring service, never here.
 */
import React from 'react';
import type { Requisition } from '../../types/entities';
import type { HiringManagerFriction } from '../../types/metrics';
import type { DashboardConfig } from '../../types/config';
import type { EvidenceRequest } from '../../types/evidence';
import { createHMWeightsMap, getComplexityBreakdown } from '../../services/complexityScoring';
import { reqDisplayId } from '../../services/reqDisplay';
import { formatLatency } from './format';
import { hmWeightDefaultNote } from './hmShared';

export interface ComplexityFactor {
  key: 'level' | 'market' | 'niche' | 'hm';
  label: string;
  weight: number;
  /** The req's own field the weight was looked up by, and where the weight came from. */
  source: string;
  /** True when nothing was set for this req, so the weight is the default 1.00. */
  defaulted: boolean;
}

export interface ReqComplexityExplanation {
  factors: ComplexityFactor[];
  /** level × market × niche × hiring manager, unrounded. */
  total: number;
}

/** Weights print as the table prints the score: two decimals. */
export const formatComplexity = (value: number) => value.toFixed(2);

const MARKET_TYPES = ['Remote', 'Hybrid', 'Onsite'] as const;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Each weight behind a req's complexity score, with the input it came from.
 * `hmFriction` is the metrics run's own (state.hmFriction): its weights are
 * the ones the score was computed with.
 */
export function explainReqComplexity(
  req: Requisition,
  hmFriction: HiringManagerFriction[],
  config: DashboardConfig
): ReqComplexityExplanation {
  // The weight exactly as calculateAllComplexityScores reads it.
  const hmWeight = createHMWeightsMap(hmFriction).get(req.hiring_manager_id) || 1.0;
  const b = getComplexityBreakdown(req, hmWeight, '', config);

  const level = req.level?.trim() || null;
  const levelSet = !!(req.level && config.levelWeights[req.level]);
  const levelSource = levelSet
    ? `Level ${level}, from the level weights`
    : level ? `Level ${level} has no weight set: default` : 'Level not set: default';

  const type = MARKET_TYPES.find(t => t === req.location_type) ?? null;
  const city = req.location_city?.trim() || null;
  const hardMarket = !!req.location_city && config.marketWeights.hardMarketsList.some(
    c => c.toLowerCase() === req.location_city?.toLowerCase()
  );
  const base = type
    ? `${type} ${formatComplexity(config.marketWeights[type])}, from the market weights`
    : req.location_type
      ? `Location type "${req.location_type}" has no market weight: default 1.00`
      : 'Location type not set: default 1.00';
  const marketSource = hardMarket
    ? `${base}, plus the hard-market bonus ${formatComplexity(config.marketWeights.hardMarketBonus)} for ${city}`
    : base;

  const family = req.job_family?.trim() || null;
  const nicheSet = !!(req.job_family && config.nicheWeights[req.job_family]);
  const nicheSource = nicheSet
    ? `Job family ${family}, from the niche weights`
    : family ? `Job family ${family} has no weight set: default` : 'Job family not set: default';

  const row = req.hiring_manager_id ? hmFriction.find(f => f.hmId === req.hiring_manager_id) : undefined;
  let hmSource: string;
  let hmDefaulted = true;
  if (!req.hiring_manager_id) {
    hmSource = 'No hiring manager on this req: default';
  } else if (!row) {
    hmSource = 'No decision waits read for this hiring manager: default';
  } else if (row.hmWeightDefaultReason) {
    hmSource = `Default: ${hmWeightDefaultNote(row.hmWeightDefaultReason, config.thresholds.minLoopsForHMWeight)}`;
  } else {
    hmDefaulted = false;
    // The median the scoring divides by: every hiring manager's median decision wait.
    const p50 = median(hmFriction.map(f => f.decisionLatencyMedian).filter((v): v is number => v !== null));
    const ratio = p50 && row.decisionLatencyMedian !== null ? row.decisionLatencyMedian / p50 : null;
    const held = ratio !== null && (ratio < 0.8 || ratio > 1.3);
    hmSource = `Their median decision wait ${formatLatency(row.decisionLatencyMedian)} ÷ ${formatLatency(p50)}, the median across hiring managers${held ? `; ${ratio!.toFixed(2)} is held to the 0.80–1.30 range` : ''}`;
  }

  return {
    factors: [
      { key: 'level', label: 'Level', weight: b.levelWeight, source: levelSource, defaulted: !levelSet },
      { key: 'market', label: 'Market', weight: b.marketWeight, source: marketSource, defaulted: !type && !hardMarket },
      { key: 'niche', label: 'Niche', weight: b.nicheWeight, source: nicheSource, defaulted: !nicheSet },
      { key: 'hm', label: 'Hiring manager', weight: b.hmWeight, source: hmSource, defaulted: hmDefaulted },
    ],
    total: b.totalScore,
  };
}

export interface ReqComplexityEvidenceInput {
  req: Requisition;
  /** The number the table shows (its complexityByReq value, or the 1 it falls back to). */
  shown: number;
  /** Whether the metrics run scored this req for a recruiter on the board (else the table shows 1). */
  scored: boolean;
  hmFriction: HiringManagerFriction[];
  config: DashboardConfig;
}

/** The drawer request: no candidate rows, the calculation in the summary. */
export function reqComplexityEvidence({ req, shown, scored, hmFriction, config }: ReqComplexityEvidenceInput): EvidenceRequest {
  const label = `${reqDisplayId(req)} · ${req.req_title}`;
  const explanation = explainReqComplexity(req, hmFriction, config);
  const matches = Math.abs(explanation.total - shown) < 1e-9;
  return {
    title: `Complexity · ${reqDisplayId(req)}`,
    subtitle: 'Recruiter performance',
    description: `How the complexity score for ${label} is calculated: four weights multiplied together. A weight with nothing set is 1.00.`,
    sections: [],
    summary: scored
      ? <ComplexityBreakdownSummary explanation={explanation} shown={shown} matches={matches} />
      : (
        <p data-complexity-unscored="" className="text-sm text-foreground">
          The metrics run did not score this req for a recruiter on the board, so the table counts it at the default {formatComplexity(shown)}.
        </p>
      ),
    note: 'The level, market and niche weights are set in this workspace\'s configuration (no editor in Settings yet). The hiring-manager weight compares this manager\'s median decision wait with the median across hiring managers, held between 0.80 and 1.30.',
  };
}

function ComplexityBreakdownSummary({ explanation, shown, matches }: { explanation: ReqComplexityExplanation; shown: number; matches: boolean }) {
  // The weights print at two decimals but multiply unrounded. When the
  // printed weights would not give the printed total (a measured
  // hiring-manager weight such as 1.234), the line says so rather than
  // showing a sum that does not add up.
  const printed = explanation.factors.reduce((product, f) => product * Number(formatComplexity(f.weight)), 1);
  const exact = formatComplexity(printed) === formatComplexity(shown);
  return (
    <div className="space-y-3" data-complexity-breakdown="">
      <p className="text-sm text-foreground tabular-nums break-words" data-complexity-formula="">
        {explanation.factors.map(f => formatComplexity(f.weight)).join(' × ')} {exact ? '=' : '≈'} <span className="font-semibold">{formatComplexity(shown)}</span>
      </p>
      {!exact && (
        <p className="text-xs text-muted-foreground" data-complexity-rounding="">
          Each weight is shown to two decimals; the score multiplies them unrounded.
        </p>
      )}
      <dl className="divide-y divide-border/50">
        {explanation.factors.map(f => (
          <div key={f.key} className="flex items-start justify-between gap-4 py-2" data-complexity-factor={f.key} data-defaulted={f.defaulted || undefined}>
            <dt className="min-w-0">
              <span className="block text-sm font-medium text-foreground">{f.label}</span>
              <span className="block text-xs text-muted-foreground break-words">{f.source}</span>
            </dt>
            <dd className={`shrink-0 text-sm tabular-nums ${f.defaulted ? 'text-muted-foreground' : 'text-foreground'}`}>{formatComplexity(f.weight)}</dd>
          </div>
        ))}
      </dl>
      {!matches && (
        <p className="text-xs text-muted-foreground">
          The weights on file give {formatComplexity(explanation.total)}; the table shows {formatComplexity(shown)} from the last metrics run, and updates when it runs again.
        </p>
      )}
    </div>
  );
}
