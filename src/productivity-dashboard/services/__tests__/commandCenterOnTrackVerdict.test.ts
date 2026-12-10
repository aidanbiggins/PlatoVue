// Command Center — on_track verdict rules
//
// Tracking rows (Offers, Open Reqs) have target 0 and never drive the
// verdict. Accept rate needs at least 5 offers before it carries a value and
// a status; below that floor it shows with value null and is excluded from
// the verdict. With enough offers it carries n / numerator / denominator.

import { buildCommandCenterFactPack, CommandCenterContext } from '../commandCenterService';
import { CoverageMetrics } from '../../types/resilientImportTypes';
import {
  Requisition,
  RequisitionStatus,
  HeadcountType,
  LocationType,
  LocationRegion,
  Function as JobFunction,
} from '../../types/entities';

// ── Fixtures ────────────────────────────────────────────────────────────

function makeCoverage(): CoverageMetrics {
  return {
    counts: { requisitions: 10, candidates: 20, events: 50, users: 3, snapshots: 1 },
    sampleSizes: { hires: 10, offers: 10, rejections: 5, withdrawals: 3 },
    flags: {
      hasTimestamps: true,
      hasStageEvents: true,
      // Block the sections that are not under test so the pack stays small
      hasRecruiterAssignment: false,
      hasMultipleSnapshots: false,
      hasCapacityHistory: false,
      hasHMAssignment: false,
      hasSourceData: false,
    },
    fieldCoverage: {},
  } as unknown as CoverageMetrics;
}

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-001',
    req_title: 'Software Engineer',
    function: JobFunction.Engineering,
    job_family: 'Backend',
    level: 'L4',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: 100000,
    comp_band_max: 150000,
    opened_at: new Date('2024-01-01'),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'HM-001',
    recruiter_id: 'REC-001',
    business_unit: 'Product',
    headcount_type: HeadcountType.New,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

function openReqs(n: number): Requisition[] {
  return Array.from({ length: n }, (_, i) => makeReq({ req_id: `REQ-${i + 1}` }));
}

interface OverviewOverrides {
  medianTTF?: number | null;
  totalOffers?: number;
  totalOfferAcceptanceRate?: number | null;
  outcomeIds?: { offerIds: string[]; acceptedOfferIds: string[]; declinedOfferIds: string[] };
}

/**
 * The offer ids metricsEngine keeps beside the rate: `extended` offers out,
 * of which `accepted` were accepted and `declined` declined; the rest are
 * pending or closed and not in the rate.
 */
function offerIds(extended: number, accepted: number, declined: number) {
  const ids = Array.from({ length: extended }, (_, i) => `offer-${i + 1}`);
  return {
    offerIds: ids,
    acceptedOfferIds: ids.slice(0, accepted),
    declinedOfferIds: ids.slice(accepted, accepted + declined),
  };
}

function makeCtx(overview: OverviewOverrides, requisitions: Requisition[] = []): CommandCenterContext {
  return {
    requisitions,
    candidates: [],
    events: [],
    users: [],
    overview: {
      medianTTF: null,
      totalOffers: 0,
      totalOfferAcceptanceRate: null,
      totalHires: 0,
      totalRequisitions: requisitions.length,
      totalCandidates: 0,
      activePipeline: 0,
      ...overview,
    } as any,
    hmFriction: [],
    actions: [],
    preMortems: [],
    filters: { dateRange: { start: null, end: null }, useWeighted: false, normalizeByLoad: false } as any,
    config: {
      version: '1.0',
      lastUpdated: new Date(),
      lastUpdatedBy: 'test',
      stageMapping: {},
      thresholds: { stalledDays: 14, zombieDays: 30 },
    } as any,
    coverage: makeCoverage(),
  };
}

const onTrack = (ctx: CommandCenterContext) => buildCommandCenterFactPack(ctx).on_track;
const kpi = (ctx: CommandCenterContext, id: string) => onTrack(ctx).kpis.find((k) => k.id === id);

// ── Tests ───────────────────────────────────────────────────────────────

describe('buildOnTrack — tracking rows never drive the verdict', () => {
  it('Offers and Open Reqs carry target 0', () => {
    const ctx = makeCtx({ totalOffers: 3 }, openReqs(12));
    expect(kpi(ctx, 'offers')?.target).toBe(0);
    expect(kpi(ctx, 'pipeline_gap')?.target).toBe(0);
  });

  it('verdict is null when only tracking rows exist, and they carry no status', () => {
    // Nothing has a benchmark: Offers and Open Reqs have no target, and the
    // TTF row has no value. None of them may set a verdict, and none of them
    // may print as passing or failing.
    const ctx = makeCtx({ totalOffers: 0 }, openReqs(12));
    const section = onTrack(ctx);

    expect(section.kpis.map((k) => k.id).sort()).toEqual(['median_ttf', 'offers', 'pipeline_gap']);
    expect(kpi(ctx, 'median_ttf')?.value).toBeNull();
    expect(kpi(ctx, 'median_ttf')?.status).toBe('neutral');
    expect(kpi(ctx, 'offers')?.status).toBe('neutral');
    expect(kpi(ctx, 'pipeline_gap')?.status).toBe('neutral');
    expect(section.verdict).toBeNull();
    expect(section.verdict_reason).toBe('');
  });

  it('an Open Reqs row does not downgrade an otherwise ON_TRACK verdict', () => {
    // Median TTF 30 vs target 45 → green. 12 open reqs → no target, so no
    // status at all: a count nobody set a goal for cannot be failing.
    const ctx = makeCtx({ medianTTF: 30, totalOffers: 0 }, openReqs(12));
    const section = onTrack(ctx);

    expect(kpi(ctx, 'median_ttf')?.status).toBe('green');
    expect(kpi(ctx, 'pipeline_gap')?.status).toBe('neutral');
    expect(kpi(ctx, 'offers')?.status).toBe('neutral');
    expect(section.verdict).toBe('ON_TRACK');
    expect(section.verdict_reason).not.toMatch(/Open Reqs|Offers/);
  });

  it('no Open Reqs row when every req is closed', () => {
    const closed = openReqs(3).map((r) => ({ ...r, closed_at: new Date('2024-06-01'), status: RequisitionStatus.Closed }));
    const ctx = makeCtx({ medianTTF: 30 }, closed);
    expect(kpi(ctx, 'pipeline_gap')).toBeUndefined();
  });
});

describe('buildOnTrack — accept rate sample floor', () => {
  it('with fewer than 5 decided offers the row shows with value null and no status', () => {
    const ctx = makeCtx({ totalOffers: 3, totalOfferAcceptanceRate: 0.33, outcomeIds: offerIds(3, 1, 2) });
    const row = kpi(ctx, 'accept_rate');

    expect(row).toBeDefined();
    expect(row!.value).toBeNull();
    // No value → nothing to grade. It is not a warning, it is unknown.
    expect(row!.status).toBe('neutral');
    expect(row!.target).toBe(80);
    expect(row!.n).toBe(3);
    expect(row!.numerator).toBe(1);
    expect(row!.denominator).toBe(3);
  });

  it('a below-floor accept rate does not drive the verdict', () => {
    // Alone: nothing computable → verdict null
    const alone = onTrack(makeCtx({ totalOffers: 3, totalOfferAcceptanceRate: 0.0, outcomeIds: offerIds(3, 0, 3) }));
    expect(alone.verdict).toBeNull();

    // With a green TTF: the 0% accept rate would be red if it counted, but
    // it is excluded → ON_TRACK
    const withTTF = onTrack(makeCtx({ medianTTF: 30, totalOffers: 3, totalOfferAcceptanceRate: 0.0, outcomeIds: offerIds(3, 0, 3) }));
    expect(withTTF.verdict).toBe('ON_TRACK');
    expect(withTTF.verdict_reason).not.toMatch(/Accept Rate/);
  });

  it('with exactly 5 decided offers the row carries a value, n, numerator and denominator', () => {
    const ctx = makeCtx({ totalOffers: 5, totalOfferAcceptanceRate: 0.8, outcomeIds: offerIds(5, 4, 1) });
    const row = kpi(ctx, 'accept_rate')!;

    expect(row.value).toBe(80);
    expect(row.status).toBe('green');
    expect(row.n).toBe(5);
    expect(row.numerator).toBe(4);
    expect(row.denominator).toBe(5);
  });

  it('with ≥5 decided offers the accept rate drives the verdict', () => {
    // 50% vs target 80 → below 56 → red. Together with green TTF → AT_RISK.
    const ctx = makeCtx({ medianTTF: 30, totalOffers: 10, totalOfferAcceptanceRate: 0.5, outcomeIds: offerIds(10, 5, 5) });
    const section = onTrack(ctx);
    const row = kpi(ctx, 'accept_rate')!;

    expect(row.value).toBe(50);
    expect(row.status).toBe('red');
    expect(row.n).toBe(10);
    expect(row.numerator).toBe(5);
    expect(row.denominator).toBe(10);
    expect(section.verdict).toBe('AT_RISK');
    expect(section.verdict_reason).toMatch(/Accept Rate/);
  });

  it('two red computable KPIs give OFF_TRACK regardless of tracking rows', () => {
    // TTF 90 vs 45 → red; accept 40% vs 80 → red; 2 open reqs → green (ignored)
    const ctx = makeCtx({ medianTTF: 90, totalOffers: 10, totalOfferAcceptanceRate: 0.4, outcomeIds: offerIds(10, 4, 6) }, openReqs(2));
    const section = onTrack(ctx);
    expect(section.verdict).toBe('OFF_TRACK');
    expect(section.verdict_reason).toMatch(/^2 KPIs are off target/);
  });

  it('no accept rate row when the rate is null', () => {
    const ctx = makeCtx({ totalOffers: 10, totalOfferAcceptanceRate: null });
    expect(kpi(ctx, 'accept_rate')).toBeUndefined();
  });
});

describe('buildOnTrack — the accept rate fraction is over decided offers', () => {
  // A tile drawer: 40 of 40 decided offers accepted, 10 pending or closed
  // and not in the rate. The brief used to print "100% (50/50)".
  it('numerator and denominator are the decided offers, never offers extended', () => {
    const ids = offerIds(50, 40, 0);
    const ctx = makeCtx({ totalOffers: 50, totalOfferAcceptanceRate: 1.0, outcomeIds: ids });
    const row = kpi(ctx, 'accept_rate')!;
    const decided = ids.acceptedOfferIds.length + ids.declinedOfferIds.length;

    expect(row.value).toBe(100);
    expect(row.numerator).toBe(40);
    expect(row.denominator).toBe(40);
    expect(row.n).toBe(40);
    expect(row.numerator!).toBeLessThanOrEqual(decided);
    expect(row.denominator).toBe(decided);
    expect(row.denominator!).toBeLessThan(50);
  });

  it('applies the sample floor to decided offers, not to offers extended', () => {
    // 20 offers out, only 3 decided: the rate is unknown, however many are pending.
    const ctx = makeCtx({ totalOffers: 20, totalOfferAcceptanceRate: 1.0, outcomeIds: offerIds(20, 3, 0) });
    const row = kpi(ctx, 'accept_rate')!;
    expect(row.value).toBeNull();
    expect(row.status).toBe('neutral');
    expect(row.n).toBe(3);
  });

  it('prints no fraction when the pack carries no offer ids, instead of inventing one', () => {
    const ctx = makeCtx({ totalOffers: 10, totalOfferAcceptanceRate: 0.7 });
    const row = kpi(ctx, 'accept_rate')!;
    expect(row.value).toBe(70);
    expect(row.n).toBe(10);
    expect(row.numerator).toBeUndefined();
    expect(row.denominator).toBeUndefined();
  });
});

describe('buildOnTrack — open reqs and the TTF target follow the page', () => {
  it('counts open reqs by the page rule (isOpenReq), so on-hold reqs are not open', () => {
    const reqs = [
      ...openReqs(3),
      makeReq({ req_id: 'HOLD-1', status: RequisitionStatus.OnHold }),
      makeReq({ req_id: 'CANCELED-1', status: RequisitionStatus.Canceled }),
    ];
    const ctx = makeCtx({ medianTTF: 30 }, reqs);
    const row = kpi(ctx, 'pipeline_gap')!;
    expect(row.label).toBe('Open reqs');
    expect(row.value).toBe(3);
  });

  it('grades TTF against the configured target, not a hard-coded 45', () => {
    const ctx = makeCtx({ medianTTF: 50 });
    const withTarget = { ...ctx, config: { ...ctx.config, pipelineBenchmarks: { targetTotalTTF: 60 } } as any };
    expect(kpi(ctx, 'median_ttf')!.target).toBe(45);
    expect(kpi(ctx, 'median_ttf')!.status).toBe('amber');
    expect(kpi(withTarget, 'median_ttf')!.target).toBe(60);
    expect(kpi(withTarget, 'median_ttf')!.status).toBe('green');
    expect(onTrack(withTarget).verdict_reason).toContain('60-day target');
  });
});
