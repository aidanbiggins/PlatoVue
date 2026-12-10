import {
  HM_BOTTLENECK_RULE,
  OUTLOOK_TITLE,
  PRIORITY_SCALE,
  STALLED_SEVERITY_RULE,
  createBottlenecks,
  createPipelineStages,
  isStartsUnrecorded,
  computeStageCoverage,
  funnelStageCount,
  funnelSummaryLine,
  mapOverviewToKPIs,
  stalledRule,
  stalledSeverity,
} from '../commandCenterHelpers';
import { commandCenterHelp } from '../../../help/pageHelp';
import { DEFAULT_CONFIG } from '../../../types/config';
import {
  Candidate,
  CandidateDisposition,
  CanonicalStage,
  Event,
  EventType,
} from '../../../types';

const stageMapping = DEFAULT_CONFIG.stageMapping;

// A mapping with real ATS labels, to prove raw stage names are normalized
// rather than cast.
const atsStageMapping = {
  ...stageMapping,
  mappings: [
    { atsStage: 'Phone Screen', canonicalStage: CanonicalStage.SCREEN, confidence: 1, source: 'manual' as const },
  ],
};

function cand(overrides: Partial<Candidate> & { candidate_id: string }): Candidate {
  return {
    name: null,
    req_id: 'REQ-1',
    source: 'Referral',
    applied_at: new Date('2026-01-01T00:00:00Z'),
    first_contacted_at: null,
    current_stage: CanonicalStage.APPLIED,
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  } as Candidate;
}

let eventSeq = 0;
function evt(
  candidate_id: string,
  event_type: EventType,
  to_stage: CanonicalStage | string | null,
  at = '2026-01-05T00:00:00Z'
): Event {
  eventSeq += 1;
  return {
    event_id: `E-${eventSeq}`,
    candidate_id,
    req_id: 'REQ-1',
    event_type,
    from_stage: null,
    to_stage,
    actor_user_id: 'rec-1',
    event_at: new Date(at),
    metadata_json: null,
  };
}

describe('funnelStageCount', () => {
  it('reads a stage by name, not by the position index 4 used to', () => {
    // Nobody was hired, so Hired collapses and the array runs
    // Applied, Screen, HM Screen, Onsite, Final, Offer. Index 4 is Final.
    const candidates = [
      cand({ candidate_id: 'c1', current_stage: CanonicalStage.APPLIED }),
      cand({ candidate_id: 'c2', current_stage: CanonicalStage.OFFER, offer_extended_at: new Date('2026-02-01T00:00:00Z') }),
    ];
    const stages = createPipelineStages(candidates, stageMapping, []);

    expect(stages[4].name).toBe('Final');
    expect(funnelStageCount(stages, CanonicalStage.APPLIED)).toBe(2);
    expect(funnelStageCount(stages, CanonicalStage.OFFER)).toBe(1);
    // Hired collapsed out of the array entirely — a real 0, not the last row.
    expect(funnelStageCount(stages, CanonicalStage.HIRED)).toBe(0);
  });

  it('returns 0 for every stage of an empty cohort', () => {
    const stages = createPipelineStages([], stageMapping, []);
    expect(stages).toHaveLength(0);
    expect(funnelStageCount(stages, CanonicalStage.APPLIED)).toBe(0);
    expect(funnelStageCount(stages, CanonicalStage.OFFER)).toBe(0);
  });
});

describe('createPipelineStages keeps the people behind each bar', () => {
  it('lists, for every stage, exactly the candidates its count holds', () => {
    // A bar opens these ids in the evidence drawer, so each list must be the
    // count's own: reaching Offer counts at every stage before it too.
    const candidates = [
      cand({ candidate_id: 'applied', current_stage: CanonicalStage.APPLIED }),
      cand({ candidate_id: 'screened', current_stage: CanonicalStage.SCREEN }),
      cand({ candidate_id: 'offered', current_stage: CanonicalStage.OFFER, offer_extended_at: new Date('2026-02-01T00:00:00Z') }),
    ];
    const stages = createPipelineStages(candidates, stageMapping, []);
    for (const stage of stages) expect(stage.candidateIds).toHaveLength(stage.count);
    expect(stages.find(s => s.name === 'Applied')!.candidateIds!.sort()).toEqual(['applied', 'offered', 'screened']);
    expect(stages.find(s => s.name === 'Screen')!.candidateIds!.sort()).toEqual(['offered', 'screened']);
    expect(stages.find(s => s.name === 'Offer')!.candidateIds).toEqual(['offered']);
  });
});

describe('createPipelineStages: the Offer step is accepted over decided offers', () => {
  const t = (iso: string) => new Date(iso);
  const offered = (id: string, extra: Partial<Candidate> = {}) => cand({
    candidate_id: id, current_stage: CanonicalStage.OFFER, offer_extended_at: t('2026-02-01T00:00:00Z'), ...extra,
  });

  it('counts accepted / (accepted + declined), and names the pending and closed offers beside it', () => {
    const candidates = [
      offered('acc1', { offer_accepted_at: t('2026-02-05T00:00:00Z') }),
      offered('acc2', { current_stage: CanonicalStage.HIRED, disposition: CandidateDisposition.Hired, hired_at: t('2026-02-20T00:00:00Z'), offer_accepted_at: t('2026-02-05T00:00:00Z') }),
      offered('acc3', { current_stage: CanonicalStage.HIRED, disposition: CandidateDisposition.Hired, hired_at: t('2026-02-21T00:00:00Z') }),
      offered('dec1', { offer_declined_at: t('2026-02-06T00:00:00Z') }),
      offered('pend1'),
      offered('pend2'),
      offered('pend3'),
      offered('closed1', { disposition: CandidateDisposition.Rejected, rejected_at: t('2026-02-07T00:00:00Z') }),
      // Parked at an Offer approval step with nothing sent: not an offer.
      cand({ candidate_id: 'approval', current_stage: CanonicalStage.OFFER }),
    ];
    const stages = createPipelineStages(candidates, stageMapping, []);
    const offer = stages.find(s => s.name === 'Offer')!;
    expect(offer).toMatchObject({ acceptedCount: 3, declinedCount: 1, decidedCount: 4, pendingCount: 3, closedCount: 1 });
    // 3 of 4 decided, not 3 hired out of everyone at the step.
    expect(offer.conversionRate).toBe(75);
  });

  it('has no decided offers, and reports 0 only with decidedCount 0 beside it, when everything is still out', () => {
    const stages = createPipelineStages([offered('p1'), offered('p2')], stageMapping, []);
    const offer = stages.find(s => s.name === 'Offer')!;
    expect(offer).toMatchObject({ decidedCount: 0, pendingCount: 2, closedCount: 0 });
  });
});

describe('createPipelineStages stage entry', () => {
  it('counts an entry from any event type, not STAGE_CHANGE alone', () => {
    // Greenhouse-shaped: one STAGE_CHANGE for the application, then the
    // interview / offer events carry the stage they moved the candidate into.
    const candidates = [cand({ candidate_id: 'c1', current_stage: 'Rejected', disposition: CandidateDisposition.Rejected })];
    const events = [
      evt('c1', EventType.STAGE_CHANGE, CanonicalStage.APPLIED),
      evt('c1', EventType.INTERVIEW_COMPLETED, CanonicalStage.ONSITE),
      evt('c1', EventType.OFFER_EXTENDED, CanonicalStage.OFFER),
    ];
    const stages = createPipelineStages(candidates, stageMapping, events);

    expect(funnelStageCount(stages, CanonicalStage.OFFER)).toBe(1);
    const onsite = stages.find(s => s.name === 'Onsite')!;
    const offer = stages.find(s => s.name === 'Offer')!;
    // Both entries were logged by non-STAGE_CHANGE events; the old
    // STAGE_CHANGE-only gate reported explicitCount 0 for each.
    expect(onsite.explicitCount).toBe(1);
    expect(offer.explicitCount).toBe(1);
  });

  it('normalizes a raw ATS current_stage instead of casting it', () => {
    const candidates = [cand({ candidate_id: 'c1', current_stage: 'Phone Screen' })];
    const stages = createPipelineStages(candidates, atsStageMapping, []);
    expect(funnelStageCount(stages, CanonicalStage.SCREEN)).toBe(1);
  });
});

describe('computeStageCoverage', () => {
  it('splits each stage into recorded entries and forward-filled inferences', () => {
    // Reached Onsite, but only the application was ever logged: Screen and
    // Onsite are inferred, Applied is recorded.
    const candidates = [cand({ candidate_id: 'c1', current_stage: CanonicalStage.ONSITE })];
    const events = [evt('c1', EventType.STAGE_CHANGE, CanonicalStage.APPLIED)];

    const rows = computeStageCoverage(candidates, events, stageMapping);
    const byStage = new Map(rows.map(r => [r.stage, r]));

    expect(byStage.get(CanonicalStage.APPLIED)).toMatchObject({ explicit: 1, inferred: 0, reached: 1, coveragePct: 100 });
    expect(byStage.get(CanonicalStage.SCREEN)).toMatchObject({ explicit: 0, inferred: 1, reached: 1, coveragePct: 0 });
    expect(byStage.get(CanonicalStage.ONSITE)).toMatchObject({ explicit: 0, inferred: 1, reached: 1, coveragePct: 0 });
    // Forward fill covers every stage below the max, HM Screen included.
    expect(byStage.get(CanonicalStage.HM_SCREEN)).toMatchObject({ explicit: 0, inferred: 1, reached: 1 });
    // Stages above the max are not reported at all.
    expect(byStage.has(CanonicalStage.OFFER)).toBe(false);
  });

  it('credits an entry logged by a non-STAGE_CHANGE event as recorded', () => {
    const candidates = [cand({ candidate_id: 'c1', current_stage: CanonicalStage.ONSITE })];
    const events = [
      evt('c1', EventType.STAGE_CHANGE, CanonicalStage.APPLIED),
      evt('c1', EventType.SCREEN_COMPLETED, CanonicalStage.SCREEN),
      evt('c1', EventType.INTERVIEW_COMPLETED, CanonicalStage.ONSITE),
    ];
    const rows = computeStageCoverage(candidates, events, stageMapping);
    const byStage = new Map(rows.map(r => [r.stage, r]));

    expect(byStage.get(CanonicalStage.SCREEN)).toMatchObject({ explicit: 1, inferred: 0 });
    expect(byStage.get(CanonicalStage.ONSITE)).toMatchObject({ explicit: 1, inferred: 0 });
    // Only HM Screen, which no event ever recorded, stays inferred.
    expect(byStage.get(CanonicalStage.HM_SCREEN)).toMatchObject({ explicit: 0, inferred: 1 });
  });

  it('keeps recorded ⊆ reached for every stage', () => {
    const candidates = [
      cand({ candidate_id: 'c1', current_stage: CanonicalStage.SCREEN }),
      cand({ candidate_id: 'c2', current_stage: CanonicalStage.OFFER, offer_extended_at: new Date('2026-02-01T00:00:00Z') }),
      cand({ candidate_id: 'c3', current_stage: CanonicalStage.APPLIED }),
    ];
    const events = [
      evt('c1', EventType.STAGE_CHANGE, CanonicalStage.APPLIED),
      evt('c1', EventType.SCREEN_COMPLETED, CanonicalStage.SCREEN),
      evt('c2', EventType.OFFER_EXTENDED, CanonicalStage.OFFER),
      // An event for a candidate outside the cohort must not inflate anything.
      evt('c-not-in-cohort', EventType.STAGE_CHANGE, CanonicalStage.ONSITE),
    ];
    const rows = computeStageCoverage(candidates, events, stageMapping);

    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.explicit).toBeLessThanOrEqual(r.reached);
      expect(r.explicit + r.inferred).toBe(r.reached);
      expect(r.reached).toBeLessThanOrEqual(candidates.length);
    }
  });

  it('returns no rows for an empty cohort rather than zero-valued rows', () => {
    expect(computeStageCoverage([], [], stageMapping)).toEqual([]);
  });
});

describe('stalledRule — one string for Overview and the Command Center', () => {
  it('states the band from the settings the count uses', () => {
    expect(stalledRule()).toBe('14–29 days; 30+ is a zombie');
    expect(stalledRule({ stalledThresholdDays: 10, zombieThresholdDays: 30 })).toBe('10–29 days; 30+ is a zombie');
  });

  it('is what the Stalled tile and the stalled bottleneck say', () => {
    const tiles = mapOverviewToKPIs({ totalHires: 0, totalOffers: 0, medianTTF: null, totalOfferAcceptanceRate: null } as any, 10, [], 0, 3);
    expect(tiles.find(t => t.id === 'stalled')?.helpText).toContain(stalledRule());
    const stalled = createBottlenecks(null, [], 3, 0).find(b => b.id === 'stalled-reqs');
    expect(stalled?.metric).toBe(`No candidate activity for ${stalledRule()}`);
  });
});

describe('stalledSeverity — one band for the tile, the Bottlenecks row and the strip', () => {
  it('is the Health tile band: more than 5 critical, more than 2 a warning, 1–2 normal', () => {
    expect(stalledSeverity(0)).toBe('good');
    expect(stalledSeverity(2)).toBe('good');
    expect(stalledSeverity(3)).toBe('warn');
    expect(stalledSeverity(5)).toBe('warn');
    expect(stalledSeverity(6)).toBe('bad');
  });

  it('the Bottlenecks row and the Stalled tile agree at every count', () => {
    for (const count of [1, 2, 3, 5, 6, 12]) {
      const tile = mapOverviewToKPIs({ totalHires: 0, totalOffers: 0, medianTTF: null, totalOfferAcceptanceRate: null } as any, 20, [], 0, count)
        .find(t => t.id === 'stalled')!;
      const row = createBottlenecks(null, [], count, 0).find(b => b.id === 'stalled-reqs');
      if (tile.status === 'good') {
        // 1–2 stalled reqs is normal churn on both: no row, no amber tile.
        expect(row).toBeUndefined();
      } else {
        expect(row?.severity).toBe(tile.status);
      }
    }
  });

  it('five stalled reqs is a warning everywhere, never a critical bottleneck beside an amber tile', () => {
    expect(createBottlenecks(null, [], 5, 0).find(b => b.id === 'stalled-reqs')?.severity).toBe('warn');
    expect(mapOverviewToKPIs({ totalHires: 0, totalOffers: 0, medianTTF: null, totalOfferAcceptanceRate: null } as any, 20, [], 0, 5)
      .find(t => t.id === 'stalled')?.status).toBe('warn');
  });
});

describe('mapOverviewToKPIs — prior-period pills, as the Overview tiles show them', () => {
  const overview = {
    totalHires: 10, totalOffers: 12, medianTTF: 50, totalOfferAcceptanceRate: 0.72,
    priorPeriod: { hires: 8, weightedHires: 8, offers: 9, acceptRate: 0.78, medianTTF: 42, avgProductivity: null, label: 'prior 90d' },
  } as any;

  it('carries the prior value, its label and the direction on TTF, offers and accept rate', () => {
    const tiles = mapOverviewToKPIs(overview, 20, [], 0, 0);
    const ttf = tiles.find(t => t.id === 'ttf')!;
    expect(ttf.priorValue).toBe('42d');
    expect(ttf.priorLabel).toBe('prior 90d');
    expect(ttf.trend).toBe('up');
    expect(ttf.lowerIsBetter).toBe(true);
    const offers = tiles.find(t => t.id === 'offers')!;
    expect(offers.priorValue).toBe(9);
    expect(offers.trend).toBe('up');
    const accept = tiles.find(t => t.id === 'accept-rate')!;
    expect(accept.priorValue).toBe('78%');
    expect(accept.trend).toBe('down');
  });

  it('stalled reqs has no prior, and nothing has one when the overview carries no prior period', () => {
    expect(mapOverviewToKPIs(overview, 20, [], 0, 4).find(t => t.id === 'stalled')!.priorValue).toBeUndefined();
    const none = mapOverviewToKPIs({ ...overview, priorPeriod: undefined }, 20, [], 0, 0);
    expect(none.every(t => t.priorValue === undefined)).toBe(true);
  });

  it('shows no prior for a rate or median the prior period could not measure', () => {
    const tiles = mapOverviewToKPIs({ ...overview, priorPeriod: { ...overview.priorPeriod, acceptRate: null, medianTTF: null } }, 20, [], 0, 0);
    expect(tiles.find(t => t.id === 'ttf')!.priorValue).toBeUndefined();
    expect(tiles.find(t => t.id === 'accept-rate')!.priorValue).toBeUndefined();
    expect(tiles.find(t => t.id === 'offers')!.priorValue).toBe(9);
  });
});

describe('funnelSummaryLine — the folded funnel carries its numbers', () => {
  const stage = (name: string, count: number) => ({ name, count, explicitCount: count, avgDays: 0, conversionRate: 0 });

  it('prints first stage → last stage and the card\'s overall conversion', () => {
    expect(funnelSummaryLine([stage('Applied', 533), stage('Screen', 200), stage('Hired', 69)])).toBe('533 applied → 69 hired · 13%');
  });

  it('keeps a decimal under 1%, as the card does', () => {
    expect(funnelSummaryLine([stage('Applied', 10000), stage('Hired', 40)])).toBe('10,000 applied → 40 hired · 0.4%');
  });

  it('is null for an empty cohort, so the caller falls back to the caption', () => {
    expect(funnelSummaryLine([])).toBeNull();
    expect(funnelSummaryLine([stage('Applied', 0), stage('Hired', 0)])).toBe('0 applied');
  });
});

describe('commandCenterHelp', () => {
  const lines = (ttf: number) => {
    const help = commandCenterHelp(ttf) as { whatYouSee: string; whatToLookFor: string[] };
    return { help, look: help.whatToLookFor.join('\n') };
  };

  it("states the org's configured time-to-fill target, not a fixed 45", () => {
    const { help } = lines(60);
    const ttfLine = help.whatToLookFor.find(line => line.startsWith('Median time to fill')) ?? '';
    expect(ttfLine).toContain('Target 60 days or less');
    expect(ttfLine).not.toContain('45 days');
  });

  it('carries the priority scale, the bottleneck and stalled rules, and the funnel cohort', () => {
    const { look } = lines(45);
    expect(look).toContain(PRIORITY_SCALE);
    expect(look).toContain(HM_BOTTLENECK_RULE);
    expect(look).toContain(STALLED_SEVERITY_RULE);
    expect(look).toContain('Pipeline funnel: candidates who applied in the range');
  });

  it('names the Outlook the way the section header and the phone fold do', () => {
    expect(OUTLOOK_TITLE).toBe('Outlook');
    expect(lines(45).help.whatYouSee).toContain(`the ${OUTLOOK_TITLE} (`);
  });
});

describe('isStartsUnrecorded', () => {
  it('folds to the notice when no start date is recorded and nothing is loading', () => {
    expect(isStartsUnrecorded({ recordsStartDates: false }, false, 'ready')).toBe(true);
  });

  it('keeps the full panel when a start date exists', () => {
    expect(isStartsUnrecorded({ recordsStartDates: true }, false, 'ready')).toBe(false);
  });

  it('keeps the full panel while hires are computing or the history is loading', () => {
    expect(isStartsUnrecorded({ recordsStartDates: false }, true, 'ready')).toBe(false);
    expect(isStartsUnrecorded({ recordsStartDates: false }, false, 'loading')).toBe(false);
  });
});

describe('Offer accept rate: one rounding and one set of bands for the tile, its prior and the Offer stage row', () => {
  const overviewAt = (rate: number, prior: number | null = null) => ({
    totalHires: 10, totalOffers: 12, totalWeightedHires: 10, totalOfferAcceptanceRate: rate, medianTTF: 35, stalledReqCount: 0,
    medianHMDecisionLatency: 48, dataDateRange: null, recruiterSummaries: [],
    priorPeriod: prior === null ? undefined : { hires: 1, offers: 1, acceptRate: prior, medianTTF: null, weightedHires: 1, avgProductivity: null, label: 'prior qtr' },
  }) as unknown as Parameters<typeof mapOverviewToKPIs>[0];

  it('shows a prior just under the healthy line as under it, as the Overview does (79.6% reads 79%, not 80%)', () => {
    const accept = mapOverviewToKPIs(overviewAt(0.85, 0.796), 20, [], 50, 2).find(k => k.id === 'accept-rate');
    expect(accept?.priorValue).toBe('79%');
  });

  it('grades the tile and the Offer stage row alike: amber from 60% to under 80%, red under 60%, no row from 80%', () => {
    for (const [rate, tile, row] of [[0.85, 'good', undefined], [0.75, 'warn', 'warn'], [0.55, 'bad', 'bad']] as const) {
      const accept = mapOverviewToKPIs(overviewAt(rate), 20, [], 50, 2).find(k => k.id === 'accept-rate');
      expect(accept?.status).toBe(tile);
      const offerRow = createBottlenecks(overviewAt(rate), [], 0, 0).find(b => b.id === 'accept-rate-low');
      expect(offerRow?.severity).toBe(row);
    }
  });
});
