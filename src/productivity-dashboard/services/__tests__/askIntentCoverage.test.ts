// Coverage tests for Ask PlatoVue intent handlers and the AI system prompt.
//
// Three failures these tests lock down:
//  1. "What's our offer accept rate?" and "What is our median time to fill?"
//     fell through to the generic help response — two headline KPIs the pack
//     already carried had no handler.
//  2. Handlers printed "0 open actions" / "n=0" from sections that were never
//     computed, asserting a clean queue that was never measured.
//  3. The AI system prompt listed only a fraction of the pack's key paths and
//     told the model there were no per-hiring-manager breakdowns, although
//     hiring_manager_ownership carries them.

import {
  matchIntent,
  ALL_HANDLERS,
  offerAcceptRateHandler,
  timeToFillHandler,
  topActionsHandler,
  whyHMLatencyHandler,
  whyTimeToOfferHandler,
  stalledReqsHandler,
  topRisksHandler,
  velocitySummaryHandler,
  sourceMixSummaryHandler,
  mostProductiveRecruiterHandler,
  lowestPerformingRecruiterHandler,
} from '../askIntentService';
import { resolveKeyPath } from '../askFactPackService';
import { compareValues } from '../askValidationService';
import { AskFactPack, KPIMetric } from '../../types/askTypes';

// ─────────────────────────────────────────────────────────────
// Fixture
// ─────────────────────────────────────────────────────────────

function kpi(partial: Partial<KPIMetric>): KPIMetric {
  return {
    value: 0,
    unit: 'count',
    threshold: { green: 10, yellow: 5, red: 0 },
    status: 'green',
    n: 0,
    trend: null,
    ...partial,
  };
}

function makeFactPack(): AskFactPack {
  return {
    meta: {
      generated_at: '2026-09-01T00:00:00.000Z',
      org_id: 'org-1',
      org_name: 'Test Org',
      data_window: { start_date: '2026-06-01', end_date: '2026-08-31', days: 90 },
      sample_sizes: { total_reqs: 50, total_candidates: 400, total_hires: 20, total_offers: 25, total_events: 900 },
      filter_context: {
        recruiter_ids: [], date_range_start: null, date_range_end: null,
        date_range_preset: null, functions: [], business_units: [], regions: [],
      },
      capability_flags: {
        has_stage_timing: true, has_source_data: true, has_hm_data: true,
        has_forecast_data: true, has_quality_data: false, ai_enabled: false,
      },
      data_health_score: 85,
    },
    control_tower: {
      kpis: {
        median_ttf: kpi({ value: 58, unit: 'days', threshold: { green: 45, yellow: 60, red: 90 }, status: 'yellow', n: 20 }),
        offer_count: kpi({ value: 25, n: 25 }),
        accept_rate: kpi({ value: 72, unit: '%', threshold: { green: 80, yellow: 60, red: 40 }, status: 'yellow', n: 25 }),
        stalled_reqs: kpi({ value: 5, threshold: { green: 0, yellow: 5, red: 10 }, status: 'yellow', n: 50 }),
        hm_latency: kpi({ value: 3.2, unit: 'days', threshold: { green: 2, yellow: 3, red: 5 }, status: 'yellow', n: 100 }),
      },
      risk_summary: { total_at_risk: 2, by_type: { zombie: 2, stalled: 1 } },
      action_summary: { total_open: 12, p0_count: 3, p1_count: 5, p2_count: 4 },
    },
    explain: {
      time_to_offer: { metric_name: 'Time to Offer', value: 28, unit: 'days', top_drivers: [], exclusions: [], confidence: 'high', n: 30 },
      hm_latency: { metric_name: 'HM Latency', value: 3.2, unit: 'days', top_drivers: [], exclusions: [], confidence: 'medium', n: 100 },
      accept_rate: { metric_name: 'Accept Rate', value: 72, unit: '%', top_drivers: [], exclusions: [], confidence: 'high', n: 25 },
      pipeline_health: { metric_name: 'Pipeline health', value: 70, unit: '%', top_drivers: [], exclusions: [], confidence: 'medium', n: 50 },
      source_effectiveness: { metric_name: 'Source Effectiveness', value: null, unit: '%', top_drivers: [], exclusions: [], confidence: 'low', n: 0 },
    },
    actions: {
      top_p0: [{ action_id: 'a1', title: 'Chase HM feedback', owner_type: 'HIRING_MANAGER', owner_label: 'Manager 1', priority: 'P0', action_type: 'FEEDBACK', due_in_days: 1, req_id: 'r1', req_title: 'Req 1' }],
      top_p1: [],
      by_owner_type: { recruiter: 4, hiring_manager: 6, ta_ops: 2 },
    },
    risks: {
      top_risks: [
        { risk_id: 'k1', req_id: 'r1', req_title: 'Req 1', risk_type: 'zombie', failure_mode: 'No activity', days_open: 45, candidate_count: 1, owner_label: 'Recruiter 1', top_driver: 'No sourcing' },
        { risk_id: 'k2', req_id: 'r2', req_title: 'Req 2', risk_type: 'stalled', failure_mode: 'Stalled', days_open: 20, candidate_count: 3, owner_label: 'Recruiter 2', top_driver: 'HM silent' },
      ],
      by_failure_mode: {},
    },
    forecast: { expected_hires: 8, pipeline_gap: 4, confidence: 'medium', open_reqs: 12, active_candidates: 90, probability_weighted_pipeline: 7.5 },
    velocity: {
      funnel: [{ stage: 'APPLIED', candidate_count: 200, conversion_rate: 0.2, avg_days: 3, is_bottleneck: false }],
      bottleneck_stage: 'HM_SCREEN',
      avg_days_to_offer: 30,
      avg_days_to_hire: 48,
    },
    sources: {
      top_by_volume: [{ source_name: 'LinkedIn', candidate_count: 120, hire_count: 6, conversion_rate: 0.05 }],
      top_by_conversion: [],
      total_sources: 4,
    },
    capacity: { total_recruiters: 6, avg_req_load: 8, overloaded_count: 1, underloaded_count: 2 },
    recruiter_performance: {
      available: true, top_by_hires: [], top_by_productivity: [], bottom_by_productivity: [],
      team_avg_productivity: 60, total_recruiters: 6, n: 6, confidence: 'medium',
    },
    hiring_manager_ownership: {
      available: true, total_hiring_managers: 5,
      open_reqs_by_hm: [{ anonymized_id: 'h1', hm_label: 'Manager 1', open_req_count: 7, req_ids: ['R-1'], avg_hm_latency: 4.5 }],
      n: 5, confidence: 'high',
    },
    bottlenecks: {
      available: true, top_stages: [], deep_link: '/diagnose/bottlenecks',
      summary: { total_breaches: 0, total_breach_hours: 0, breaches_by_owner_type: {}, worst_stage: null, worst_owner_type: null },
      coverage: { is_sufficient: true, snapshot_count: 30, day_span: 30, coverage_percent: 100 },
    },
    glossary: [{ term: 'TTF', definition: 'Time to fill', formula: null, example: null }],
  } as unknown as AskFactPack;
}

/** Every citation must resolve in the pack and match the value it cites. */
function expectCitationsGrounded(citations: Array<{ key_path: string; value: string | number | null }>, fp: AskFactPack): void {
  citations.forEach(c => {
    const actual = resolveKeyPath(fp, c.key_path);
    expect({ path: c.key_path, resolved: actual !== undefined }).toEqual({ path: c.key_path, resolved: true });
    expect({ path: c.key_path, matches: compareValues(c.value, actual) }).toEqual({ path: c.key_path, matches: true });
  });
}

// ─────────────────────────────────────────────────────────────
// Intent routing for the two new headline questions
// ─────────────────────────────────────────────────────────────

describe('matchIntent routes the headline KPI questions', () => {
  it.each([
    "what's our offer accept rate",
    'what is our offer accept rate?',
    'how many offers were accepted',
    'offer acceptance rate this period',
  ])('routes %s to offer_accept_rate', (q) => {
    expect(matchIntent(q, ALL_HANDLERS)?.intent_id).toBe('offer_accept_rate');
  });

  it.each([
    'what is our median time to fill',
    'how long does it take to fill a role',
    'median time-to-fill',
    'what is our ttf',
  ])('routes %s to time_to_fill', (q) => {
    expect(matchIntent(q, ALL_HANDLERS)?.intent_id).toBe('time_to_fill');
  });

  it('does not steal the hires-in-month intent', () => {
    expect(matchIntent('how many hires did we make in August', ALL_HANDLERS)?.intent_id).toBe('hires_in_month');
    expect(matchIntent('hires this quarter', ALL_HANDLERS)?.intent_id).toBe('hires_in_month');
  });

  it('does not steal the velocity intent', () => {
    expect(matchIntent('show me the funnel conversion', ALL_HANDLERS)?.intent_id).toBe('velocity_summary');
    expect(matchIntent('how fast are we moving', ALL_HANDLERS)?.intent_id).toBe('velocity_summary');
  });
});

// ─────────────────────────────────────────────────────────────
// Offer accept rate handler
// ─────────────────────────────────────────────────────────────

describe('offerAcceptRateHandler', () => {
  it('reports the rate, the sample and the window, all cited', () => {
    const fp = makeFactPack();
    const r = offerAcceptRateHandler.handler(fp);
    expect(r.answer_markdown).toContain('**72%**');
    expect(r.answer_markdown).toContain('the 90 days from Jun 1 – Aug 31, 2026');
    expect(r.answer_markdown).toContain('25 offers with a recorded decision');
    expect(r.citations.map(c => c.key_path)).toEqual(
      expect.arrayContaining(['control_tower.kpis.accept_rate.value', 'control_tower.kpis.accept_rate.n'])
    );
    expectCitationsGrounded(r.citations, fp);
  });

  it('compares to the green threshold when the pack has no target', () => {
    const fp = makeFactPack();
    const r = offerAcceptRateHandler.handler(fp);
    expect(r.answer_markdown).toContain('below the green threshold of 80%');
    expect(r.answer_markdown).toContain('behind plan');
  });

  it('compares to the target when the pack carries one', () => {
    const fp = makeFactPack();
    (fp.control_tower.kpis.accept_rate as KPIMetric & { target?: number }).target = 70;
    const r = offerAcceptRateHandler.handler(fp);
    expect(r.answer_markdown).toContain('above the target of 70%');
    expect(r.answer_markdown).toContain('ahead of plan');
    expectCitationsGrounded(r.citations, fp);
  });

  it('shows no rate, and says why, when the value is null', () => {
    const fp = makeFactPack();
    fp.control_tower.kpis.accept_rate.value = null;
    fp.control_tower.kpis.accept_rate.n = 2;
    const r = offerAcceptRateHandler.handler(fp);
    expect(r.answer_markdown).toContain('Only 2 offers with a recorded decision');
    expect(r.answer_markdown).toContain('no rate is shown');
    expect(r.answer_markdown).not.toMatch(/\*\*0%\*\*/);
    expectCitationsGrounded(r.citations, fp);
  });

  it('says there were no offers when the cohort is empty', () => {
    const fp = makeFactPack();
    fp.control_tower.kpis.accept_rate.value = null;
    fp.control_tower.kpis.accept_rate.n = 0;
    const r = offerAcceptRateHandler.handler(fp);
    expect(r.answer_markdown).toContain('No offers with a recorded decision');
  });
});

// ─────────────────────────────────────────────────────────────
// Time to fill handler
// ─────────────────────────────────────────────────────────────

describe('timeToFillHandler', () => {
  it('reports the median, the sample and the window, all cited', () => {
    const fp = makeFactPack();
    const r = timeToFillHandler.handler(fp);
    expect(r.answer_markdown).toContain('**58 days** median time to fill');
    expect(r.answer_markdown).toContain('the 90 days from Jun 1 – Aug 31, 2026');
    expect(r.answer_markdown).toContain('20 hires with both an open date and a hire date');
    expect(r.citations.map(c => c.key_path)).toEqual(
      expect.arrayContaining(['control_tower.kpis.median_ttf.value', 'control_tower.kpis.median_ttf.n'])
    );
    expectCitationsGrounded(r.citations, fp);
  });

  it('reads direction off the thresholds: slower than green is behind plan', () => {
    const fp = makeFactPack();
    const r = timeToFillHandler.handler(fp);
    expect(r.answer_markdown).toContain('above the green threshold of 45 days');
    expect(r.answer_markdown).toContain('behind plan');
  });

  it('shows no median, and says why, when the value is null', () => {
    const fp = makeFactPack();
    fp.control_tower.kpis.median_ttf.value = null;
    fp.control_tower.kpis.median_ttf.n = 0;
    const r = timeToFillHandler.handler(fp);
    expect(r.answer_markdown).toContain('No hire in');
    expect(r.answer_markdown).toContain('no median time to fill is shown');
    expect(r.answer_markdown).not.toMatch(/\*\*0 days\*\*/);
    expectCitationsGrounded(r.citations, fp);
  });
});

// ─────────────────────────────────────────────────────────────
// Zero vs. not-loaded
// ─────────────────────────────────────────────────────────────

describe('unavailable sections are not reported as zeros', () => {
  it('topActionsHandler says the queue is not loaded instead of "0 open actions"', () => {
    const fp = makeFactPack();
    fp.control_tower.action_summary = { total_open: 0, p0_count: 0, p1_count: 0, p2_count: 0 };
    fp.actions = { top_p0: [], top_p1: [], by_owner_type: { recruiter: 0, hiring_manager: 0, ta_ops: 0 } };
    const r = topActionsHandler.handler(fp);
    expect(r.answer_markdown).toContain('not loaded in this data snapshot');
    expect(r.answer_markdown).not.toContain('**0 open actions**');
    expect(r.citations).toHaveLength(0);
  });

  it('topActionsHandler honours an explicit available:false flag', () => {
    const fp = makeFactPack();
    (fp.actions as unknown as { available: boolean; unavailable_reason: string }).available = false;
    (fp.actions as unknown as { available: boolean; unavailable_reason: string }).unavailable_reason = 'Action queue requires event data.';
    const r = topActionsHandler.handler(fp);
    expect(r.answer_markdown).toContain('Action queue requires event data.');
    expect(r.answer_markdown).not.toContain('**12 open actions**');
  });

  it('topActionsHandler says a loaded, empty queue has no open actions (a locked scope with nothing open)', () => {
    const fp = makeFactPack();
    fp.control_tower.action_summary = { available: true, total_open: 0, p0_count: 0, p1_count: 0, p2_count: 0 };
    fp.actions = { available: true, top_p0: [], top_p1: [], by_owner_type: { recruiter: 0, hiring_manager: 0, ta_ops: 0 } };
    const r = topActionsHandler.handler(fp);
    expect(r.answer_markdown).toContain('There are no open actions in this scope');
    expect(r.answer_markdown).not.toContain('not loaded');
    expectCitationsGrounded(r.citations, fp);
  });

  it('whyHMLatencyHandler counts zero HM actions from a loaded, empty queue', () => {
    const fp = makeFactPack();
    fp.control_tower.action_summary = { available: true, total_open: 0, p0_count: 0, p1_count: 0, p2_count: 0 };
    fp.actions = { available: true, top_p0: [], top_p1: [], by_owner_type: { recruiter: 0, hiring_manager: 0, ta_ops: 0 } };
    const r = whyHMLatencyHandler.handler(fp);
    expect(r.answer_markdown).toContain('0 actions awaiting HM response');
    expect(r.answer_markdown).not.toContain('cannot count actions');
  });

  it('topActionsHandler still reports a loaded queue', () => {
    const fp = makeFactPack();
    const r = topActionsHandler.handler(fp);
    expect(r.answer_markdown).toContain('**12 open actions**');
    expectCitationsGrounded(r.citations, fp);
  });

  it('whyHMLatencyHandler does not print n=0 as a finding', () => {
    const fp = makeFactPack();
    fp.control_tower.kpis.hm_latency.value = null;
    fp.control_tower.kpis.hm_latency.n = 0;
    (fp.explain.hm_latency as unknown as { available: boolean }).available = false;
    const r = whyHMLatencyHandler.handler(fp);
    expect(r.answer_markdown).not.toContain('n=0');
    expect(r.answer_markdown).toContain('not loaded in this data snapshot');
  });

  it('whyHMLatencyHandler does not count pending HM actions from an unloaded queue', () => {
    const fp = makeFactPack();
    fp.control_tower.action_summary = { total_open: 0, p0_count: 0, p1_count: 0, p2_count: 0 };
    fp.actions = { top_p0: [], top_p1: [], by_owner_type: { recruiter: 0, hiring_manager: 0, ta_ops: 0 } };
    const r = whyHMLatencyHandler.handler(fp);
    expect(r.answer_markdown).toContain('cannot count actions awaiting HM response');
    expect(r.answer_markdown).not.toContain('0 actions awaiting HM response');
  });

  it('whyTimeToOfferHandler says the section is not loaded rather than n=0', () => {
    const fp = makeFactPack();
    fp.explain.time_to_offer.value = null;
    fp.explain.time_to_offer.n = 0;
    (fp.explain.time_to_offer as unknown as { available: boolean }).available = false;
    const r = whyTimeToOfferHandler.handler(fp);
    expect(r.answer_markdown).not.toContain('n=0');
    expect(r.answer_markdown).toContain('not loaded in this data snapshot');
  });

  it('whyTimeToOfferHandler distinguishes an empty cohort from a missing section', () => {
    const fp = makeFactPack();
    fp.explain.time_to_offer.value = null;
    fp.explain.time_to_offer.n = 0;
    const r = whyTimeToOfferHandler.handler(fp);
    expect(r.answer_markdown).toContain('No candidate reached an offer');
    expect(r.answer_markdown).not.toContain('n=0');
  });
});

// ─────────────────────────────────────────────────────────────
// One answer, one cohort
// ─────────────────────────────────────────────────────────────

describe('counts and the lists under them agree', () => {
  it('stalledReqsHandler labels the summary counts and the listed reqs separately', () => {
    const fp = makeFactPack();
    const r = stalledReqsHandler.handler(fp);
    expect(r.answer_markdown).toContain('### Summary (all requisitions)');
    expect(r.answer_markdown).toContain('**Zombie (30+ days):** 2');
    // Two reqs are listed; the answer says so instead of leaving the reader to
    // reconcile "2 zombies" against a one-item list.
    expect(r.answer_markdown).toContain('Showing 2 of 2 stalled, zombie or pipeline-gap reqs in the top-risks list (1 of them zombie)');
    expectCitationsGrounded(r.citations, fp);
  });

  it('stalledReqsHandler does not print a zombie count the pack never reported', () => {
    const fp = makeFactPack();
    delete fp.control_tower.risk_summary.by_type.zombie;
    const r = stalledReqsHandler.handler(fp);
    expect(r.answer_markdown).toContain('**Zombie (30+ days):** not reported in this snapshot');
    expect(r.answer_markdown).not.toContain('**Zombie (30+ days):** 0');
  });

  it('topRisksHandler leads with the sum of the breakdown when the pack total disagrees', () => {
    const fp = makeFactPack(); // total_at_risk 2, by_type sums to 3
    const r = topRisksHandler.handler(fp);
    expect(r.answer_markdown).toContain('**3 requisitions at risk**');
    expect(r.answer_markdown).not.toContain('**2 requisitions at risk**');
    expect(r.citations.map(c => c.key_path)).toEqual(
      expect.arrayContaining(['control_tower.risk_summary.by_type.zombie', 'control_tower.risk_summary.by_type.stalled'])
    );
    expectCitationsGrounded(r.citations, fp);
  });

  it('topRisksHandler cites the pack total once the parts agree with it', () => {
    const fp = makeFactPack();
    fp.control_tower.risk_summary.total_at_risk = 3;
    const r = topRisksHandler.handler(fp);
    expect(r.answer_markdown).toContain('**3 requisitions at risk**');
    expect(r.citations[0].key_path).toBe('control_tower.risk_summary.total_at_risk');
  });
});

// ─────────────────────────────────────────────────────────────
// Citations point at leaves, so the validator can check them
// ─────────────────────────────────────────────────────────────

describe('handler citations resolve to a checkable value', () => {
  it('velocitySummaryHandler cites the funnel leaf, not the funnel row', () => {
    const fp = makeFactPack();
    const r = velocitySummaryHandler.handler(fp);

    // Before: key_path was velocity.funnel[0] - an object with neither .value
    // nor .hires - so the cited 200 could not be matched and the validator
    // failed the answer with VALUE_MISMATCH, dropping AI mode to AI-off.
    expect(r.citations.map(c => c.key_path)).toContain('velocity.funnel[0].candidate_count');
    expectCitationsGrounded(r.citations, fp);
  });

  it('sourceMixSummaryHandler cites the source count leaf', () => {
    const fp = makeFactPack();
    const r = sourceMixSummaryHandler.handler(fp);

    expect(r.citations.map(c => c.key_path)).toContain('sources.top_by_volume[0].candidate_count');
    expectCitationsGrounded(r.citations, fp);
  });

  it('every handler citation in the pack resolves and matches', () => {
    const fp = makeFactPack();
    ALL_HANDLERS.forEach(h => {
      const r = h.handler(fp);
      expectCitationsGrounded(r.citations, fp);
    });
  });
});

// ─────────────────────────────────────────────────────────────
// The window a handler describes is the window the pack carries
// ─────────────────────────────────────────────────────────────

describe('data window phrasing', () => {
  it('names the pack window instead of calling every range "the last 90 days"', () => {
    const fp = makeFactPack();
    fp.meta.data_window = { start_date: '2025-01-01', end_date: '2025-03-31', days: 89 };

    const r = timeToFillHandler.handler(fp);
    expect(r.answer_markdown).toContain('the 89 days from Jan 1 – Mar 31, 2025');
    expect(r.answer_markdown).not.toContain('the last 90 days');
    expect(offerAcceptRateHandler.handler(fp).answer_markdown)
      .toContain('the 89 days from Jan 1 – Mar 31, 2025');
  });
});

// ─────────────────────────────────────────────────────────────
// An unscored recruiter is never printed as the literal "null"
// ─────────────────────────────────────────────────────────────
//
// buildRecruiterPerformance used to filter both leaderboards to
// `productivity_score !== null`. It now ranks every recruiter with activity,
// and a recruiter whose only activity is an open req has no score
// (`rawScore > 0 ? rawScore : null`). Both handlers interpolated that field
// straight into the answer, so the user read
// "leads the team with a productivity score of **null**".

describe('recruiter productivity answers with an unscored recruiter', () => {
  function unscored(label: string) {
    return {
      anonymized_id: `id-${label}`,
      anonymized_label: label,
      open_reqs: 4,
      hires_in_period: 0,
      offers_in_period: 0,
      avg_ttf: null,
      active_candidates: 12,
      productivity_score: null,
    };
  }

  it('does not print "null" as the top performer score', () => {
    const fp = makeFactPack();
    fp.recruiter_performance.top_by_productivity = [unscored('Recruiter 3')];

    const r = mostProductiveRecruiterHandler.handler(fp);
    expect(r.answer_markdown).not.toMatch(/\bnull\b/);
    expect(r.answer_markdown).toContain('Recruiter 3');
    expectCitationsGrounded(r.citations, fp);
  });

  it('does not print "null" as the lowest performer score', () => {
    const fp = makeFactPack();
    fp.recruiter_performance.bottom_by_productivity = [unscored('Recruiter 6')];

    const r = lowestPerformingRecruiterHandler.handler(fp);
    expect(r.answer_markdown).not.toMatch(/\bnull\b/);
    expect(r.answer_markdown).toContain('Recruiter 6');
    expectCitationsGrounded(r.citations, fp);
  });

  it('still prints the score when the recruiter has one', () => {
    const fp = makeFactPack();
    fp.recruiter_performance.top_by_productivity = [
      { ...unscored('Recruiter 1'), hires_in_period: 3, productivity_score: 30 },
    ];

    const r = mostProductiveRecruiterHandler.handler(fp);
    expect(r.answer_markdown).toContain('productivity score of **30**');
  });
});
