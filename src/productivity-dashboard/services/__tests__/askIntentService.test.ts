// Unit tests for Ask Intent Service
// Tests intent matching, keyword scoring, and all 10 intent handlers

import {
  matchIntent,
  handleDeterministicQuery,
  generateHelpResponse,
  ALL_HANDLERS,
  whatsOnFireHandler,
  topRisksHandler,
  topActionsHandler,
  whyTimeToOfferHandler,
  whyHMLatencyHandler,
  stalledReqsHandler,
  forecastGapHandler,
  velocitySummaryHandler,
  sourceMixSummaryHandler,
  capacitySummaryHandler,
  mostProductiveRecruiterHandler,
  hmWithMostOpenReqsHandler,
  bottleneckAnalysisHandler,
} from '../askIntentService';
import { AskFactPack, FactCitation } from '../../types/askTypes';
import { buildAnonymizationMaps, resolveKeyPath } from '../askFactPackService';
import { compareValues } from '../askValidationService';
import { buildOutreachPackSection } from '../askOutreachPack';
import { packForModel, withMemberAccess } from '../askAccess';
import { buildOutreachSummary } from '../outreachService';
import { UserRole, type User } from '../../types/entities';
import type { OutreachSnapshot } from '../../types/outreach';
import type { SourcingActivityRow } from '../juiceboxIntegrationService';

// ─────────────────────────────────────────────────────────────
// Test Fixtures
// ─────────────────────────────────────────────────────────────

function createMinimalFactPack(): AskFactPack {
  return {
    meta: {
      generated_at: new Date().toISOString(),
      org_id: 'org-123',
      org_name: 'Test Org',
      data_window: {
        start_date: '2024-01-01',
        end_date: '2024-03-01',
        days: 60,
      },
      sample_sizes: {
        total_reqs: 50,
        total_candidates: 200,
        total_hires: 20,
        total_offers: 25,
        total_events: 1000,
      },
      capability_flags: {
        has_stage_timing: true,
        has_source_data: true,
        has_hm_data: true,
        has_forecast_data: true,
        has_quality_data: false,
        ai_enabled: false,
      },
      data_health_score: 85,
    },
    control_tower: {
      kpis: {
        median_ttf: { value: 42, unit: 'days', threshold: { green: 45, yellow: 60, red: 90 }, status: 'green', n: 20, trend: null },
        offer_count: { value: 25, unit: 'count', threshold: { green: 10, yellow: 5, red: 0 }, status: 'green', n: 25, trend: null },
        accept_rate: { value: 80, unit: '%', threshold: { green: 80, yellow: 60, red: 40 }, status: 'green', n: 25, trend: null },
        stalled_reqs: { value: 5, unit: 'count', threshold: { green: 0, yellow: 5, red: 10 }, status: 'yellow', n: 50, trend: null },
        hm_latency: { value: 3.2, unit: 'days', threshold: { green: 2, yellow: 3, red: 5 }, status: 'yellow', n: 100, trend: null },
      },
      risk_summary: {
        total_at_risk: 8,
        by_type: {
          zombie: 3,
          stalled: 2,
          pipeline_gap: 2,
          hm_delay: 1,
        },
      },
      action_summary: {
        total_open: 15,
        p0_count: 3,
        p1_count: 7,
        p2_count: 5,
      },
    },
    explain: {
      time_to_offer: {
        metric_name: 'Time to Offer',
        value: 28,
        unit: 'days',
        top_drivers: [
          { factor: 'Interview scheduling', impact: '5 days', evidence_key: 'explain.time_to_offer.breakdown[0]' },
          { factor: 'HM feedback delay', impact: '3 days', evidence_key: 'explain.time_to_offer.breakdown[1]' },
        ],
        exclusions: ['Zombie reqs: 3'],
        confidence: 'high',
        n: 50,
      },
      hm_latency: {
        metric_name: 'HM Latency',
        value: 3.2,
        unit: 'days',
        top_drivers: [
          { factor: 'Remote HMs', impact: '0.5 days', evidence_key: 'explain.hm_latency.breakdown[0]' },
        ],
        exclusions: [],
        confidence: 'medium',
        n: 100,
      },
      accept_rate: {
        metric_name: 'Accept Rate',
        value: 80,
        unit: '%',
        top_drivers: [],
        exclusions: [],
        confidence: 'high',
        n: 25,
      },
      pipeline_health: {
        metric_name: 'Pipeline health',
        value: null,
        unit: '',
        top_drivers: [],
        exclusions: [],
        confidence: 'low',
        n: 0,
      },
      source_effectiveness: {
        metric_name: 'Source Effectiveness',
        value: null,
        unit: '',
        top_drivers: [],
        exclusions: [],
        confidence: 'low',
        n: 0,
      },
    },
    actions: {
      top_p0: [
        {
          action_id: 'a1',
          title: 'Submit feedback for Senior Engineer candidate',
          owner_type: 'HIRING_MANAGER',
          owner_label: 'Manager 1',
          priority: 'P0',
          action_type: 'FEEDBACK_DUE',
          due_in_days: -2,
          req_id: 'REQ-001',
          req_title: 'Senior Engineer',
        },
        {
          action_id: 'a2',
          title: 'Source candidates for Product Manager',
          owner_type: 'RECRUITER',
          owner_label: 'Recruiter 1',
          priority: 'P0',
          action_type: 'SOURCE_CANDIDATES',
          due_in_days: 0,
          req_id: 'REQ-002',
          req_title: 'Product Manager',
        },
      ],
      top_p1: [
        {
          action_id: 'a3',
          title: 'Review stalled req',
          owner_type: 'RECRUITER',
          owner_label: 'Recruiter 2',
          priority: 'P1',
          action_type: 'REVIEW_STALLED_REQ',
          due_in_days: 3,
          req_id: 'REQ-003',
          req_title: 'Data Analyst',
        },
      ],
      by_owner_type: {
        recruiter: 8,
        hiring_manager: 5,
        ta_ops: 2,
      },
    },
    risks: {
      top_risks: [
        {
          risk_id: 'r1',
          req_id: 'REQ-001',
          req_title: 'Senior Engineer',
          risk_type: 'zombie',
          failure_mode: 'No activity for 30+ days',
          days_open: 90,
          candidate_count: 2,
          owner_label: 'Recruiter 1',
          top_driver: 'Stale pipeline',
        },
        {
          risk_id: 'r2',
          req_id: 'REQ-004',
          req_title: 'Designer',
          risk_type: 'pipeline_gap',
          failure_mode: 'Empty pipeline',
          days_open: 45,
          candidate_count: 0,
          owner_label: 'Recruiter 2',
          top_driver: 'No candidates sourced',
        },
      ],
      by_failure_mode: {
        zombie: [],
        stalled: [],
      },
    },
    forecast: {
      expected_hires: 15,
      pipeline_gap: 5,
      confidence: 'medium',
      open_reqs: 20,
      active_candidates: 80,
      probability_weighted_pipeline: 15.5,
    },
    velocity: {
      funnel: [
        { stage: 'APPLIED', candidate_count: 100, conversion_rate: 0.5, avg_days: null, is_bottleneck: false },
        { stage: 'SCREEN', candidate_count: 50, conversion_rate: 0.4, avg_days: null, is_bottleneck: true },
        { stage: 'ONSITE', candidate_count: 20, conversion_rate: 0.75, avg_days: null, is_bottleneck: false },
        { stage: 'OFFER', candidate_count: 15, conversion_rate: 0.8, avg_days: null, is_bottleneck: false },
        { stage: 'HIRED', candidate_count: 12, conversion_rate: null, avg_days: null, is_bottleneck: false },
      ],
      bottleneck_stage: 'SCREEN',
      avg_days_to_offer: 28,
      avg_days_to_hire: 35,
    },
    sources: {
      top_by_volume: [
        { source_name: 'LinkedIn', candidate_count: 80, hire_count: 10, conversion_rate: 0.125, quality_score: null },
        { source_name: 'Referral', candidate_count: 40, hire_count: 8, conversion_rate: 0.2, quality_score: null },
      ],
      top_by_conversion: [
        { source_name: 'Referral', candidate_count: 40, hire_count: 8, conversion_rate: 0.2, quality_score: null },
        { source_name: 'LinkedIn', candidate_count: 80, hire_count: 10, conversion_rate: 0.125, quality_score: null },
      ],
      total_sources: 5,
    },
    capacity: {
      total_recruiters: 5,
      avg_req_load: 10,
      overloaded_count: 1,
      underloaded_count: 1,
    },
    recruiter_performance: {
      available: true,
      top_by_hires: [
        {
          anonymized_id: 'anon_abc123',
          anonymized_label: 'Recruiter 1',
          open_reqs: 5,
          hires_in_period: 8,
          offers_in_period: 10,
          avg_ttf: 35,
          active_candidates: 25,
          productivity_score: 85,
        },
        {
          anonymized_id: 'anon_def456',
          anonymized_label: 'Recruiter 2',
          open_reqs: 4,
          hires_in_period: 6,
          offers_in_period: 8,
          avg_ttf: 40,
          active_candidates: 20,
          productivity_score: 72,
        },
      ],
      top_by_productivity: [
        {
          anonymized_id: 'anon_abc123',
          anonymized_label: 'Recruiter 1',
          open_reqs: 5,
          hires_in_period: 8,
          offers_in_period: 10,
          avg_ttf: 35,
          active_candidates: 25,
          productivity_score: 85,
        },
        {
          anonymized_id: 'anon_def456',
          anonymized_label: 'Recruiter 2',
          open_reqs: 4,
          hires_in_period: 6,
          offers_in_period: 8,
          avg_ttf: 40,
          active_candidates: 20,
          productivity_score: 72,
        },
      ],
      bottom_by_productivity: [
        {
          anonymized_id: 'anon_ghi789',
          anonymized_label: 'Recruiter 3',
          open_reqs: 3,
          hires_in_period: 2,
          offers_in_period: 3,
          avg_ttf: 55,
          active_candidates: 10,
          productivity_score: 45,
        },
      ],
      team_avg_productivity: 67,
      total_recruiters: 5,
      n: 5,
      confidence: 'high',
    },
    hiring_manager_ownership: {
      available: true,
      total_hiring_managers: 5,
      open_reqs_by_hm: [
        {
          anonymized_id: 'anon_hm_abc123',
          hm_label: 'HM 1',
          open_req_count: 8,
          req_ids: ['REQ-001', 'REQ-002', 'REQ-003', 'REQ-004', 'REQ-005', 'REQ-006', 'REQ-007', 'REQ-008'],
          avg_hm_latency: 2.5,
        },
        {
          anonymized_id: 'anon_hm_def456',
          hm_label: 'HM 2',
          open_req_count: 5,
          req_ids: ['REQ-009', 'REQ-010', 'REQ-011', 'REQ-012', 'REQ-013'],
          avg_hm_latency: 3.2,
        },
        {
          anonymized_id: 'anon_hm_ghi789',
          hm_label: 'HM 3',
          open_req_count: 3,
          req_ids: ['REQ-014', 'REQ-015', 'REQ-016'],
          avg_hm_latency: 1.8,
        },
      ],
      n: 5,
      confidence: 'high',
    },
    bottlenecks: {
      available: true,
      top_stages: [
        {
          stage: 'HM_SCREEN',
          display_name: 'HM Interview',
          median_hours: 96,
          sla_hours: 72,
          breach_rate: 0.35,
          bottleneck_score: 1.8,
        },
        {
          stage: 'SCREEN',
          display_name: 'Recruiter Screen',
          median_hours: 48,
          sla_hours: 48,
          breach_rate: 0.15,
          bottleneck_score: 0.9,
        },
        {
          stage: 'ONSITE',
          display_name: 'Onsite Interview',
          median_hours: 120,
          sla_hours: 168,
          breach_rate: 0.08,
          bottleneck_score: 0.5,
        },
      ],
      summary: {
        total_breaches: 25,
        total_breach_hours: 480,
        breaches_by_owner_type: { HM: 18, RECRUITER: 7 },
        worst_stage: 'HM_SCREEN',
        worst_owner_type: 'HM',
      },
      coverage: {
        is_sufficient: true,
        snapshot_count: 15,
        day_span: 30,
        coverage_percent: 85,
      },
      deep_link: '/diagnose/bottlenecks',
    },
    glossary: [
      { term: 'TTF', definition: 'Time to Fill', formula: 'hired_at - opened_at', example: null },
    ],
  } as AskFactPack;
}

// ─────────────────────────────────────────────────────────────
// Intent Matching Tests
// ─────────────────────────────────────────────────────────────

describe('matchIntent', () => {
  describe('pattern matching (Phase 1)', () => {
    it('should match "what\'s on fire"', () => {
      const result = matchIntent("what's on fire", ALL_HANDLERS);
      expect(result?.intent_id).toBe('whats_on_fire');
    });

    it('should match "what is on fire"', () => {
      const result = matchIntent('what is on fire', ALL_HANDLERS);
      expect(result?.intent_id).toBe('whats_on_fire');
    });

    it('should match urgent/critical queries', () => {
      const result = matchIntent('show me urgent issues', ALL_HANDLERS);
      expect(result?.intent_id).toBe('whats_on_fire');
    });

    it('routes "What needs attention this week?" to whats_on_fire', () => {
      expect(matchIntent('What needs attention this week?', ALL_HANDLERS)?.intent_id).toBe('whats_on_fire');
      expect(matchIntent('What needs urgent attention this week?', ALL_HANDLERS)?.intent_id).toBe('whats_on_fire');
    });

    it('should match risk queries', () => {
      const result = matchIntent('show me my risks', ALL_HANDLERS);
      expect(result?.intent_id).toBe('top_risks');
    });

    it('should match action queries', () => {
      const result = matchIntent('what should I do today?', ALL_HANDLERS);
      expect(result?.intent_id).toBe('top_actions');
    });

    it('should match time to offer queries', () => {
      const result = matchIntent('why is time to offer so high?', ALL_HANDLERS);
      expect(result?.intent_id).toBe('why_time_to_offer');
    });

    it('should match HM latency queries', () => {
      const result = matchIntent('why is HM latency high?', ALL_HANDLERS);
      expect(result?.intent_id).toBe('why_hm_latency');
    });

    it('should match stalled req queries', () => {
      const result = matchIntent('show me stalled reqs', ALL_HANDLERS);
      expect(result?.intent_id).toBe('stalled_reqs');
    });

    it('should match forecast queries', () => {
      const result = matchIntent('show me the forecast', ALL_HANDLERS);
      expect(result?.intent_id).toBe('forecast_gap');
    });

    it('should match velocity queries', () => {
      const result = matchIntent('how is velocity?', ALL_HANDLERS);
      expect(result?.intent_id).toBe('velocity_summary');
    });

    it('should match source queries', () => {
      const result = matchIntent('which sources are performing?', ALL_HANDLERS);
      expect(result?.intent_id).toBe('source_mix_summary');
    });

    it('should match capacity queries', () => {
      const result = matchIntent('how is team capacity?', ALL_HANDLERS);
      expect(result?.intent_id).toBe('capacity_summary');
    });

    it('should match bottleneck queries', () => {
      const result = matchIntent('show me bottleneck analysis', ALL_HANDLERS);
      expect(result?.intent_id).toBe('bottleneck_analysis');
    });

    it('should match SLA breach queries', () => {
      const result = matchIntent('show me SLA breaches', ALL_HANDLERS);
      expect(result?.intent_id).toBe('bottleneck_analysis');
    });

    it('should match stage delay queries', () => {
      const result = matchIntent('which stage has the most delay?', ALL_HANDLERS);
      expect(result?.intent_id).toBe('bottleneck_analysis');
    });

    it('should match "most productive recruiter" queries', () => {
      const result = matchIntent('who is the most productive recruiter?', ALL_HANDLERS);
      expect(result?.intent_id).toBe('most_productive_recruiter');
    });

    it('should match "top recruiter" queries', () => {
      const result = matchIntent('show me the top recruiter', ALL_HANDLERS);
      expect(result?.intent_id).toBe('most_productive_recruiter');
    });

    it('should match "best recruiter" queries', () => {
      const result = matchIntent('who is the best recruiter?', ALL_HANDLERS);
      expect(result?.intent_id).toBe('most_productive_recruiter');
    });

    it('should match "recruiter leaderboard" queries', () => {
      const result = matchIntent('show me the recruiter leaderboard', ALL_HANDLERS);
      expect(result?.intent_id).toBe('most_productive_recruiter');
    });

    it('should match "which HM has most reqs" queries', () => {
      const result = matchIntent('which hiring manager has the most reqs?', ALL_HANDLERS);
      expect(result?.intent_id).toBe('hm_with_most_open_reqs');
    });

    it('should match "hm with most open requisitions" queries', () => {
      const result = matchIntent('which manager has the most open requisitions?', ALL_HANDLERS);
      expect(result?.intent_id).toBe('hm_with_most_open_reqs');
    });

    it('should match "show me HM with most reqs" queries', () => {
      const result = matchIntent('hm with most reqs', ALL_HANDLERS);
      expect(result?.intent_id).toBe('hm_with_most_open_reqs');
    });
  });

  describe('keyword matching (Phase 2)', () => {
    it('should fall back to keyword matching when no pattern matches', () => {
      // This query doesn't match exact patterns but has keywords
      const result = matchIntent('tell me about my urgent critical burning things', ALL_HANDLERS);
      expect(result?.intent_id).toBe('whats_on_fire');
    });

    it('should return null for completely unrelated queries', () => {
      const result = matchIntent('what is the weather like?', ALL_HANDLERS);
      expect(result).toBeNull();
    });

    it('should require 40% keyword match threshold', () => {
      // "risk" alone should match (1/5 keywords for top_risks = 20%)
      // But "risks problems" should (2/5 = 40%)
      const result = matchIntent('show all risks and problems', ALL_HANDLERS);
      expect(result?.intent_id).toBe('top_risks');
    });
  });

  describe('case insensitivity', () => {
    it('should match regardless of case', () => {
      expect(matchIntent("WHAT'S ON FIRE", ALL_HANDLERS)?.intent_id).toBe('whats_on_fire');
      expect(matchIntent('Show Me My RISKS', ALL_HANDLERS)?.intent_id).toBe('top_risks');
    });
  });
});

describe('count questions reach their count', () => {
  const factPack = createMinimalFactPack();

  it('counts offers when asked how many, with or without a verb, but not offers waiting or turned down', () => {
    for (const q of ['How many offers?', 'How many offers did we make?', 'Number of offers extended', 'total offers this quarter']) {
      expect([q, matchIntent(q, ALL_HANDLERS)?.intent_id]).toEqual([q, 'offer_accept_rate']);
      const r = handleDeterministicQuery(q, factPack);
      expect(r.answer_markdown).toContain('## Offers extended');
      expect(r.citations[0]).toEqual(expect.objectContaining({ key_path: 'control_tower.kpis.offer_count.value', value: 25 }));
    }
    // Other counts: the extended count must not headline them.
    for (const q of ['How many offers are still waiting on a decision?', 'How many offers did candidates turn down?', 'How many offers were accepted?', 'How many offers did we lose?']) {
      expect(handleDeterministicQuery(q, factPack).answer_markdown).not.toContain('## Offers extended');
    }
  });

  it('counts open reqs when asked how many', () => {
    for (const q of ['How many open reqs?', 'How many open reqs do we have?', 'number of open roles']) {
      expect([q, matchIntent(q, ALL_HANDLERS)?.intent_id]).toEqual([q, 'forecast_gap']);
      expect(handleDeterministicQuery(q, factPack).answer_markdown).toContain('## Open reqs');
    }
  });
});

// ─────────────────────────────────────────────────────────────
// Handler Tests
// ─────────────────────────────────────────────────────────────

describe('Intent Handlers', () => {
  const factPack = createMinimalFactPack();

  describe('whatsOnFireHandler', () => {
    it('should return markdown with P0 actions', () => {
      const response = whatsOnFireHandler.handler(factPack);

      expect(response.answer_markdown).toContain('What\'s on fire');
      expect(response.answer_markdown).toContain('Critical Actions');
      expect(response.citations.length).toBeGreaterThan(0);
    });

    it('should cite P0 actions correctly', () => {
      const response = whatsOnFireHandler.handler(factPack);

      expect(response.citations.some(c => c.key_path.includes('actions.top_p0'))).toBe(true);
    });

    it('names each action source by title, owner and req, so two of one owner\'s actions can be told apart', () => {
      const twin = { ...factPack.actions.top_p0[0], action_id: 'a1b', req_id: 'REQ-009', req_title: 'Staff Engineer' };
      const response = whatsOnFireHandler.handler({
        ...factPack,
        actions: { ...factPack.actions, top_p0: [factPack.actions.top_p0[0], twin] },
      });
      const labels = response.citations.filter(c => c.key_path.startsWith('actions.top_p0')).map(c => c.label);
      expect(labels).toEqual([
        'Submit feedback for Senior Engineer candidate · Manager 1 · Senior Engineer',
        'Submit feedback for Senior Engineer candidate · Manager 1 · Staff Engineer',
      ]);
      expect(new Set(labels).size).toBe(labels.length);
    });

    it('counts two actions that still read the same, rather than printing one line twice', () => {
      const twin = { ...factPack.actions.top_p0[0], action_id: 'a1c' };
      const response = whatsOnFireHandler.handler({
        ...factPack,
        actions: { ...factPack.actions, top_p0: [factPack.actions.top_p0[0], twin, factPack.actions.top_p0[1]] },
      });
      const labels = response.citations.filter(c => c.key_path.startsWith('actions.top_p0')).map(c => c.label);
      expect(labels).toEqual([
        'Submit feedback for Senior Engineer candidate · Manager 1 · Senior Engineer · 1 of 2',
        'Submit feedback for Senior Engineer candidate · Manager 1 · Senior Engineer · 2 of 2',
        'Source candidates for Product Manager · Recruiter 1 · Product Manager',
      ]);
    });

    it('should include zombie and stalled counts', () => {
      const response = whatsOnFireHandler.handler(factPack);

      expect(response.answer_markdown).toContain('zombie');
      expect(response.answer_markdown).toContain('stalled');
    });

    it('should include deep links', () => {
      const response = whatsOnFireHandler.handler(factPack);

      expect(response.deep_links.length).toBeGreaterThan(0);
      expect(response.deep_links.some(d => d.tab === 'control-tower')).toBe(true);
    });

    // No P0 action, no zombie or stalled req.
    const quietFactPack = {
      ...factPack,
      actions: { ...factPack.actions, top_p0: [] },
      control_tower: {
        ...factPack.control_tower,
        risk_summary: { total_at_risk: 0, by_type: {} },
        kpis: {
          ...factPack.control_tower.kpis,
          stalled_reqs: { ...factPack.control_tower.kpis.stalled_reqs, value: 0 },
        },
      },
    };

    it('should handle empty P0 actions gracefully', () => {
      // "Good news" only when no stage stay ran past its SLA either.
      const response = whatsOnFireHandler.handler({
        ...quietFactPack,
        bottlenecks: { ...factPack.bottlenecks, summary: { ...factPack.bottlenecks.summary, total_breaches: 0 } },
      });
      expect(response.answer_markdown).toContain('Good news');
    });

    it('names SLA breaches and the worst stage rather than "Good news"', () => {
      const response = whatsOnFireHandler.handler(quietFactPack);
      expect(response.answer_markdown).not.toContain('Good news');
      expect(response.answer_markdown).toContain('25 times a candidate waited in a stage past its SLA [1]');
      // A pack without per-stage counts names the page's first-ranked stage, as such.
      expect(response.answer_markdown).toContain('Ranked first on the Bottlenecks page: HM Interview, median wait 96h [2] against a 72h SLA');
      expect(response.citations).toEqual([
        expect.objectContaining({ ref: '[1]', key_path: 'bottlenecks.summary.total_breaches', value: 25 }),
        expect.objectContaining({ ref: '[2]', key_path: 'bottlenecks.top_stages[0].median_hours', value: 96 }),
      ]);
      expect(response.deep_links.some(d => d.tab === 'bottlenecks')).toBe(true);
    });

    // The pack's count over every stage (summary.most_breached_stage).
    const counted = (most: { stage: string; display_name: string; breach_count: number; sla_hours: number }) => ({
      ...factPack.bottlenecks,
      summary: { ...factPack.bottlenecks.summary, most_breached_stage: most },
    });

    it('names the stage with the most waits past SLA when the pack counts them per stage', () => {
      const response = whatsOnFireHandler.handler({
        ...quietFactPack,
        bottlenecks: counted({ stage: 'SCREEN', display_name: 'Recruiter Screen', breach_count: 15, sla_hours: 48 }),
      });
      expect(response.answer_markdown).toContain('Most waits past SLA: Recruiter Screen, 15 [2] past its 48h SLA (median wait 48h)');
      expect(response.citations[1]).toEqual(expect.objectContaining({ key_path: 'bottlenecks.summary.most_breached_stage.breach_count', value: 15 }));
    });

    it('names the most-breached stage even when it is not one of the five ranked stages', () => {
      const response = whatsOnFireHandler.handler({
        ...quietFactPack,
        bottlenecks: counted({ stage: 'OFFER', display_name: 'Offer Stage', breach_count: 18, sla_hours: 72 }),
      });
      expect(response.answer_markdown).toContain('Most waits past SLA: Offer Stage, 18 [2] past its 72h SLA\n');
    });

    it('gives no all-clear while stage times are still being measured', () => {
      const response = whatsOnFireHandler.handler({
        ...quietFactPack,
        bottlenecks: { ...factPack.bottlenecks, available: false, pending: true, summary: { ...factPack.bottlenecks.summary, total_breaches: 0 } },
      });
      expect(response.answer_markdown).not.toContain('Good news');
      expect(response.answer_markdown).toContain('Stage times are still being measured');
    });

    it('says nothing about SLAs when the bottleneck section is not available', () => {
      const response = whatsOnFireHandler.handler({
        ...quietFactPack,
        bottlenecks: { ...factPack.bottlenecks, available: false },
      });
      expect(response.answer_markdown).toContain('Good news');
      expect(response.answer_markdown).not.toContain('SLA');
    });

    // The phone's Today list (owner decision 2026-12-21: one "needs attention" list).
    const attention = {
      available: true,
      open_roles: 6,
      count: 4,
      top: [
        { req_id: 'r2', req_title: 'Data Engineer', signals: [{ id: 'no-movement', title: 'No recorded stage movement', count: 5 }, { id: 'stage-aging:Onsite', title: 'Onsite: longer than the historical comparison', count: 2 }], business_days_without_movement: 12, waiting: 3 },
        { req_id: 'r1', req_title: 'Account Executive', signals: [{ id: 'stage-aging:Review', title: 'Review: longer than the historical comparison', count: 1 }], business_days_without_movement: 3, waiting: 0 },
        { req_id: 'r9', req_title: 'Designer', signals: [{ id: 'no-movement', title: 'No recorded stage movement', count: 0 }], business_days_without_movement: 20, waiting: 0 },
      ],
    };
    const noBreaches = { ...factPack.bottlenecks, summary: { ...factPack.bottlenecks.summary, total_breaches: 0 } };

    it('leads with the roles needing attention, in the list\'s order, each with its top finding and count', () => {
      const response = whatsOnFireHandler.handler({ ...factPack, attention_roles: attention });
      const md = response.answer_markdown;
      expect(md.startsWith('## What needs attention\n\n### Roles needing attention\n\n4 [1] of 6 open roles [2] need attention by the open-role rules.')).toBe(true);
      expect(md).toContain('1. **Data Engineer** - No recorded stage movement, 5 applications [3]\n2. **Account Executive** - Review: longer than the historical comparison, 1 application [4]\n3. **Designer** - No recorded stage movement, 0 applications [5]\n\nThe rest are on Open Req Status.');
      // The actions, the req-health counts and the SLA line follow, unchanged.
      expect(md.indexOf('Roles needing attention')).toBeLessThan(md.indexOf('Critical Actions'));
      expect(md).toContain('zombie');
      expect(md).toContain('SLA');
      expect(response.citations.slice(0, 5).map(c => [c.ref, c.key_path, c.value])).toEqual([
        ['[1]', 'attention_roles.count', 4],
        ['[2]', 'attention_roles.open_roles', 6],
        ['[3]', 'attention_roles.top[0].signals[0].count', 5],
        ['[4]', 'attention_roles.top[1].signals[0].count', 1],
        ['[5]', 'attention_roles.top[2].signals[0].count', 0],
      ]);
      const pack = { ...factPack, attention_roles: attention };
      for (const c of response.citations.slice(0, 5)) expect(resolveKeyPath(pack, c.key_path)).toBe(c.value);
      expect(response.deep_links[0]).toEqual(expect.objectContaining({ label: 'View roles needing attention', tab: 'open-req-status', params: expect.objectContaining({ view: 'attention' }) }));
    });

    it('answers "what should I focus on" with the same roles', () => {
      expect(matchIntent('What should I focus on?', ALL_HANDLERS)?.intent_id).toBe('whats_on_fire');
      expect(matchIntent('Where should we focus this week?', ALL_HANDLERS)?.intent_id).toBe('whats_on_fire');
      const response = handleDeterministicQuery('What should I focus on?', { ...factPack, attention_roles: attention });
      expect(response.answer_markdown).toContain('1. **Data Engineer**');
    });

    it('gives the all-clear with the roles\' own empty line when no role needs attention', () => {
      const response = whatsOnFireHandler.handler({ ...quietFactPack, bottlenecks: noBreaches, attention_roles: { ...attention, count: 0, top: [] } });
      expect(response.answer_markdown).toContain('Good news');
      expect(response.answer_markdown).toContain('No open role needs attention by the open-role rules.');
    });

    it('gives no all-clear while the roles are still being worked out', () => {
      const response = whatsOnFireHandler.handler({ ...quietFactPack, bottlenecks: noBreaches, attention_roles: { available: false, pending: true, open_roles: 0, count: 0, top: [] } });
      expect(response.answer_markdown).not.toContain('Good news');
      expect(response.answer_markdown).toContain('Roles needing attention are still being worked out.');
    });

    it('lists no role for a member who cannot open Open Req Status', () => {
      const pack = { ...factPack, attention_roles: attention, meta: { ...factPack.meta, access: { closed_sections: ['attention_roles'], closed_intents: [] } } };
      const response = whatsOnFireHandler.handler(pack);
      expect(response.answer_markdown).not.toContain('Data Engineer');
      expect(response.citations.some(c => c.key_path.startsWith('attention_roles'))).toBe(false);
    });

    it('closes the section by the Open Req Status page', () => {
      const member = { pages: ['group:command-center'], lockedFilters: null, hideOfferPay: false };
      const pack = withMemberAccess({ ...factPack, attention_roles: attention }, member);
      expect(pack.meta.access?.closed_sections).toContain('attention_roles');
      expect(packForModel(pack).attention_roles).toBeUndefined();
    });
  });

  describe('topRisksHandler', () => {
    it('should return risk summary', () => {
      const response = topRisksHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Top Risks');
      expect(response.answer_markdown).toContain('8 requisitions at risk');
    });

    it('should list top risks', () => {
      const response = topRisksHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Senior Engineer');
      expect(response.answer_markdown).toContain('Designer');
    });

    it('should include risk breakdown by type', () => {
      const response = topRisksHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Risk Breakdown');
    });
  });

  describe('topActionsHandler', () => {
    it('should return action summary', () => {
      const response = topActionsHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Top Actions');
      expect(response.answer_markdown).toContain('15 open actions');
    });

    it('should show P0 and P1 actions', () => {
      const response = topActionsHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Critical (P0)');
      expect(response.answer_markdown).toContain('High Priority (P1)');
    });

    it('should show actions by owner type', () => {
      const response = topActionsHandler.handler(factPack);

      expect(response.answer_markdown).toContain('By Owner');
      expect(response.answer_markdown).toContain('Recruiter: 8');
      expect(response.answer_markdown).toContain('Hiring Manager: 5');
    });
  });

  describe('whyTimeToOfferHandler', () => {
    it('should explain time to offer metric', () => {
      const response = whyTimeToOfferHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Time to Offer');
      expect(response.answer_markdown).toContain('28');
    });

    it('should list top drivers', () => {
      const response = whyTimeToOfferHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Top Drivers');
      expect(response.answer_markdown).toContain('Interview scheduling');
    });

    it('should identify bottleneck stage', () => {
      const response = whyTimeToOfferHandler.handler(factPack);

      expect(response.answer_markdown).toContain('SCREEN');
      expect(response.answer_markdown).toContain('bottleneck');
    });

    it('exposes structured confidence from explain section (W4.3)', () => {
      // Regression: previously only embedded as prose in answer_markdown.
      const response = whyTimeToOfferHandler.handler(factPack);
      expect(response.confidence).toBe(factPack.explain?.time_to_offer?.confidence);
      expect(['high', 'medium', 'low']).toContain(response.confidence);
    });
  });

  describe('whyHMLatencyHandler', () => {
    it('should explain HM latency', () => {
      const response = whyHMLatencyHandler.handler(factPack);

      expect(response.answer_markdown).toContain('HM Latency');
      expect(response.answer_markdown).toContain('3.2');
    });

    it('should show pending HM actions', () => {
      const response = whyHMLatencyHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Pending HM Actions');
      expect(response.answer_markdown).toContain('5 actions');
    });

    it('should include threshold guidance', () => {
      const response = whyHMLatencyHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Target Thresholds');
      expect(response.answer_markdown).toContain('Green');
    });
  });

  describe('stalledReqsHandler', () => {
    it('should summarize stalled and zombie reqs', () => {
      const response = stalledReqsHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Stalled Requisitions');
      expect(response.answer_markdown).toContain('5'); // stalled
      expect(response.answer_markdown).toContain('3'); // zombie
    });

    it('should include recommended actions', () => {
      const response = stalledReqsHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Recommended Actions');
    });
  });

  describe('forecastGapHandler', () => {
    it('should show forecast summary', () => {
      const response = forecastGapHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Hiring Forecast');
      expect(response.answer_markdown).toContain('Expected Hires');
      expect(response.answer_markdown).toContain('15');
    });

    it('should show pipeline gap', () => {
      const response = forecastGapHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Pipeline Gap');
      expect(response.answer_markdown).toContain('5');
    });

    it('should include recommendations when gap exists', () => {
      const response = forecastGapHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Gap Analysis');
      expect(response.answer_markdown).toContain('5 hires short');
    });

    it('exposes structured confidence from forecast section (W4.3)', () => {
      // Regression: previously only embedded as prose in answer_markdown.
      const response = forecastGapHandler.handler(factPack);
      expect(response.confidence).toBe(factPack.forecast?.confidence);
      expect(['high', 'medium', 'low']).toContain(response.confidence);
    });
  });

  describe('velocitySummaryHandler', () => {
    it('should show velocity metrics', () => {
      const response = velocitySummaryHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Velocity Summary');
      expect(response.answer_markdown).toContain('35 days');
    });

    it('should show funnel stages', () => {
      const response = velocitySummaryHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Funnel');
      expect(response.answer_markdown).toContain('APPLIED');
      expect(response.answer_markdown).toContain('SCREEN');
    });

    it('should highlight bottleneck', () => {
      const response = velocitySummaryHandler.handler(factPack);

      expect(response.answer_markdown).toContain('SCREEN');
    });
  });

  describe('sourceMixSummaryHandler', () => {
    it('should show source breakdown', () => {
      const response = sourceMixSummaryHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Source Mix Summary');
      expect(response.answer_markdown).toContain('LinkedIn');
      expect(response.answer_markdown).toContain('Referral');
    });

    it('should show both volume and conversion rankings', () => {
      const response = sourceMixSummaryHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Top Sources by Volume');
      expect(response.answer_markdown).toContain('Top Sources by Conversion');
    });
  });

  describe('capacitySummaryHandler', () => {
    it('should show capacity overview', () => {
      const response = capacitySummaryHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Capacity Summary');
      expect(response.answer_markdown).toContain('5'); // total recruiters
      expect(response.answer_markdown).toContain('10'); // avg load
    });

    it('should show load distribution', () => {
      const response = capacitySummaryHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Load Distribution');
      expect(response.answer_markdown).toContain('Overloaded');
      expect(response.answer_markdown).toContain('Underloaded');
    });
  });

  describe('mostProductiveRecruiterHandler', () => {
    it('should return recruiter leaderboard with citations', () => {
      const response = mostProductiveRecruiterHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Recruiter 1');
      expect(response.answer_markdown).toContain('85'); // productivity score
      expect(response.citations.length).toBeGreaterThan(0);
    });

    it('should cite recruiter_performance key paths', () => {
      const response = mostProductiveRecruiterHandler.handler(factPack);

      expect(response.citations.some(c => c.key_path.includes('recruiter_performance'))).toBe(true);
    });

    it('should include deep links', () => {
      const response = mostProductiveRecruiterHandler.handler(factPack);

      expect(response.deep_links.length).toBeGreaterThan(0);
    });

    it('should handle unavailable recruiter data gracefully', () => {
      const unavailableFactPack = {
        ...factPack,
        recruiter_performance: {
          available: false,
          unavailable_reason: 'No recruiter data in dataset',
          top_by_hires: [],
          top_by_productivity: [],
          bottom_by_productivity: [],
          team_avg_productivity: null,
          total_recruiters: 0,
          n: 0,
          confidence: 'low' as const,
        },
      };

      const response = mostProductiveRecruiterHandler.handler(unavailableFactPack);

      expect(response.answer_markdown).toContain('Data not available');
    });

    it('should show team average productivity', () => {
      const response = mostProductiveRecruiterHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Team average productivity');
      expect(response.answer_markdown).toContain('67'); // team avg
    });

    it('should include suggested questions', () => {
      const response = mostProductiveRecruiterHandler.handler(factPack);

      expect(response.suggested_questions).toBeDefined();
      expect(response.suggested_questions!.length).toBeGreaterThan(0);
    });
  });

  describe('hmWithMostOpenReqsHandler', () => {
    it('should return HM leaderboard with citations', () => {
      const response = hmWithMostOpenReqsHandler.handler(factPack);

      expect(response.answer_markdown).toContain('HM 1');
      expect(response.answer_markdown).toContain('8'); // open req count
      expect(response.citations.length).toBeGreaterThan(0);
    });

    it('should cite hiring_manager_ownership key paths', () => {
      const response = hmWithMostOpenReqsHandler.handler(factPack);

      expect(response.citations.some(c => c.key_path.includes('hiring_manager_ownership'))).toBe(true);
    });

    it('should include deep links', () => {
      const response = hmWithMostOpenReqsHandler.handler(factPack);

      expect(response.deep_links.length).toBeGreaterThan(0);
    });

    it('should handle unavailable HM data gracefully', () => {
      const unavailableFactPack = {
        ...factPack,
        hiring_manager_ownership: {
          available: false,
          unavailable_reason: 'No HM data in dataset',
          total_hiring_managers: 0,
          open_reqs_by_hm: [],
          n: 0,
          confidence: 'low' as const,
        },
      };

      const response = hmWithMostOpenReqsHandler.handler(unavailableFactPack);

      expect(response.answer_markdown).toContain('Data not available');
    });

    it('should show total hiring manager count', () => {
      const response = hmWithMostOpenReqsHandler.handler(factPack);

      expect(response.answer_markdown).toContain('5'); // total HMs
    });

    it('should include suggested questions', () => {
      const response = hmWithMostOpenReqsHandler.handler(factPack);

      expect(response.suggested_questions).toBeDefined();
      expect(response.suggested_questions!.length).toBeGreaterThan(0);
    });

    it('should show HM latency if available', () => {
      const response = hmWithMostOpenReqsHandler.handler(factPack);

      // HM 1 has avg_hm_latency of 2.5
      expect(response.answer_markdown).toContain('2.5');
    });
  });

  describe('bottleneckAnalysisHandler', () => {
    it('should return bottleneck summary with citations', () => {
      const response = bottleneckAnalysisHandler.handler(factPack);

      expect(response.answer_markdown).toContain('Bottleneck');
      expect(response.answer_markdown).toContain('HM Interview');
      expect(response.citations.length).toBeGreaterThan(0);
    });

    it('should cite bottlenecks key paths', () => {
      const response = bottleneckAnalysisHandler.handler(factPack);

      expect(response.citations.some(c => c.key_path.includes('bottlenecks'))).toBe(true);
    });

    it('names the stage with the most waits past SLA, by its count, beside the lowest pass-through', () => {
      const bottlenecks = {
        ...factPack.bottlenecks,
        summary: { ...factPack.bottlenecks.summary, most_breached_stage: { stage: 'SCREEN', display_name: 'Recruiter Screen', breach_count: 15, sla_hours: 48 } },
      };
      const response = bottleneckAnalysisHandler.handler({ ...factPack, bottlenecks });
      expect(response.answer_markdown).toContain('**By SLA breaches:** Recruiter Screen has the most waits past SLA, 15 [1] past its 48h SLA (15% of its waits; median wait 48h)');
      expect(response.answer_markdown).toContain('**By pass-through:** Recruiter Screen moves on the smallest share of the candidates who reach it, 40% [2]');
      expect(response.citations[0]).toEqual(expect.objectContaining({ key_path: 'bottlenecks.summary.most_breached_stage.breach_count', value: 15 }));
    });

    it('names a most-breached stage outside the five ranked ones by its count and SLA alone', () => {
      const bottlenecks = {
        ...factPack.bottlenecks,
        summary: { ...factPack.bottlenecks.summary, most_breached_stage: { stage: 'OFFER', display_name: 'Offer Stage', breach_count: 18, sla_hours: 72 } },
      };
      const response = bottleneckAnalysisHandler.handler({ ...factPack, bottlenecks });
      expect(response.answer_markdown).toContain('**By SLA breaches:** Offer Stage has the most waits past SLA, 18 [1] past its 72h SLA\n');
    });

    it('without per-stage counts, names the Bottlenecks page\'s first stage on its own basis', () => {
      const response = bottleneckAnalysisHandler.handler(factPack);

      // SLA: the Bottlenecks page's first stage. Pass-through: velocity.bottleneck_stage.
      expect(response.answer_markdown).toContain('**Against its SLA:** HM Interview, where 35% [1] of waits ran past its 72h SLA (median wait 96h)');
      expect(response.answer_markdown).toContain('**By pass-through:** Recruiter Screen moves on the smallest share of the candidates who reach it, 40% [2]');
      // The fractions themselves are cited: a rounded percent against a fraction fails the resolver's check.
      expect(response.citations.slice(0, 3)).toEqual([
        expect.objectContaining({ ref: '[1]', key_path: 'bottlenecks.top_stages[0].breach_rate', value: 0.35 }),
        expect.objectContaining({ ref: '[2]', key_path: 'velocity.funnel[1].conversion_rate', value: 0.4 }),
        expect.objectContaining({ ref: '[3]', key_path: 'bottlenecks.summary.total_breaches', value: 25 }),
      ]);
    });

    it('should include deep links to bottlenecks page', () => {
      const response = bottleneckAnalysisHandler.handler(factPack);

      expect(response.deep_links.length).toBeGreaterThan(0);
      expect(response.deep_links.some(d => d.tab === 'bottlenecks')).toBe(true);
    });

    describe('when bottleneck data is unavailable, the advice follows what stood in the way', () => {
      const unavailable = (
        reason: string,
        coverage: { is_sufficient: boolean; snapshot_count: number; day_span: number; coverage_percent: number },
      ) => bottleneckAnalysisHandler.handler({
        ...factPack,
        bottlenecks: {
          available: false,
          unavailable_reason: reason,
          top_stages: [],
          summary: {
            total_breaches: 0,
            total_breach_hours: 0,
            breaches_by_owner_type: {},
            worst_stage: null,
            worst_owner_type: null,
          },
          coverage,
          deep_link: '/diagnose/bottlenecks' as const,
        },
      });

      it('too few snapshots: snapshot advice', () => {
        const response = unavailable('Not enough stage history to time stays: Average gap between snapshots is 6 days, should be <3', {
          is_sufficient: false, snapshot_count: 4, day_span: 24, coverage_percent: 17,
        });
        expect(response.answer_markdown).toContain('don\'t have enough snapshot data');
        expect(response.answer_markdown).toContain('- Snapshots: 4');
        expect(response.answer_markdown).toContain('Import data snapshots more frequently');
        expect(response.citations[0].key_path).toBe('bottlenecks.coverage.is_sufficient');
        // The pass-through reading needs no stage timing, so it is still named.
        // Named as the SLA table names it, not by its raw key.
        expect(response.answer_markdown).toContain('**By pass-through:** Recruiter Screen moves on the smallest share of the candidates who reach it, 40% [2]');
      });

      it('an ATS workspace short of stage-entry events: stage history advice, never snapshots', () => {
        const response = unavailable('Not enough stage history to time stays: Only 40% of active candidates have an entry event for their current stage, should be >50%', {
          is_sufficient: false, snapshot_count: 0, day_span: 88, coverage_percent: 40,
        });
        expect(response.answer_markdown).toContain('don\'t have enough stage history');
        expect(response.answer_markdown).toContain('Active candidates with a stage-entry event: 40%');
        expect(response.answer_markdown).toContain('Import stage history from your ATS, or widen the date range.');
        expect(response.answer_markdown).not.toMatch(/snapshot/i);
        expect(response.deep_links.length).toBeGreaterThan(0);
      });

      it('coverage passed but no stay was timed: says so, no import advice', () => {
        const response = unavailable('No stay in this date range could be timed.', {
          is_sufficient: true, snapshot_count: 0, day_span: 60, coverage_percent: 80,
        });
        expect(response.answer_markdown).toContain('can\'t time any stage stays in this date range');
        expect(response.answer_markdown).toContain('Widen the date range or clear a filter.');
        expect(response.answer_markdown).not.toMatch(/snapshot|Import/i);
      });
    });

    it('should show breach counts and owner attribution', () => {
      const response = bottleneckAnalysisHandler.handler(factPack);

      expect(response.answer_markdown).toContain('25'); // total breaches
      expect(response.answer_markdown).toContain('HM'); // worst owner type
    });

    it('should include suggested questions', () => {
      const response = bottleneckAnalysisHandler.handler(factPack);

      expect(response.suggested_questions).toBeDefined();
      expect(response.suggested_questions!.length).toBeGreaterThan(0);
    });
  });
});

// ─────────────────────────────────────────────────────────────
// Deterministic Query Handler Tests
// ─────────────────────────────────────────────────────────────

describe('handleDeterministicQuery', () => {
  const factPack = createMinimalFactPack();

  it('should route to correct handler', () => {
    const response = handleDeterministicQuery("what's on fire?", factPack);
    expect(response.answer_markdown).toContain('What\'s on fire');
  });

  it('should return help response for unmatched queries', () => {
    const response = handleDeterministicQuery('random unrelated question', factPack);
    expect(response.answer_markdown).toContain('## Questions I can answer without AI');
    expect(response.answer_markdown).toContain("I can't answer that one without AI. Here are the questions I can answer from your data now.");
    expect(response.deep_links.map(l => l.label)).toContain('Add a key');
  });

  it('keeps the plain guide for a bare help request', () => {
    const response = handleDeterministicQuery('help', factPack);
    expect(response.answer_markdown).toContain('Ask PlatoVue');
    expect(response.answer_markdown).toContain('Try asking');
    expect(response.deep_links.map(l => l.label)).not.toContain('Add a key');
  });

  it('should always include suggested questions', () => {
    const response = handleDeterministicQuery('show me risks', factPack);
    expect(response.suggested_questions).toBeDefined();
    expect(response.suggested_questions!.length).toBeGreaterThan(0);
  });

  it('should always include deep links', () => {
    const response = handleDeterministicQuery('what should I do?', factPack);
    expect(response.deep_links).toBeDefined();
    expect(response.deep_links.length).toBeGreaterThan(0);
  });
});

// ─────────────────────────────────────────────────────────────
// Help Response Tests
// ─────────────────────────────────────────────────────────────

describe('generateHelpResponse', () => {
  const factPack = createMinimalFactPack();

  it('should list all available intents', () => {
    const response = generateHelpResponse(factPack);

    expect(response.answer_markdown).toContain('What\'s on fire');
    expect(response.answer_markdown).toContain('risks');
    expect(response.answer_markdown).toContain('actions');
    expect(response.answer_markdown).toContain('time to offer');
    expect(response.answer_markdown).toContain('HM latency');
    expect(response.answer_markdown).toContain('Stalled');
    expect(response.answer_markdown).toContain('Forecast');
    expect(response.answer_markdown).toContain('Velocity');
    expect(response.answer_markdown).toContain('Sources');
    expect(response.answer_markdown).toContain('Capacity');
    expect(response.answer_markdown).toContain('Bottlenecks');
  });

  it('should include suggested questions', () => {
    const response = generateHelpResponse(factPack);
    expect(response.suggested_questions?.length).toBeGreaterThan(0);
  });

  it('should link to control tower', () => {
    const response = generateHelpResponse(factPack);
    expect(response.deep_links.some(d => d.tab === 'control-tower')).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────
// Response Structure Tests
// ─────────────────────────────────────────────────────────────

describe('Response Structure', () => {
  const factPack = createMinimalFactPack();

  it('should always include required fields', () => {
    ALL_HANDLERS.forEach(handler => {
      const response = handler.handler(factPack);

      expect(response).toHaveProperty('answer_markdown');
      expect(response).toHaveProperty('citations');
      expect(response).toHaveProperty('deep_links');
      expect(typeof response.answer_markdown).toBe('string');
      expect(Array.isArray(response.citations)).toBe(true);
      expect(Array.isArray(response.deep_links)).toBe(true);
    });
  });

  it('should have valid citation structure', () => {
    ALL_HANDLERS.forEach(handler => {
      const response = handler.handler(factPack);

      response.citations.forEach(citation => {
        expect(citation).toHaveProperty('ref');
        expect(citation).toHaveProperty('key_path');
        expect(citation).toHaveProperty('label');
        expect(citation.ref).toMatch(/^\[\d+\]$/);
      });
    });
  });

  it('should have valid deep link structure', () => {
    ALL_HANDLERS.forEach(handler => {
      const response = handler.handler(factPack);

      response.deep_links.forEach(link => {
        expect(link).toHaveProperty('label');
        expect(link).toHaveProperty('tab');
        expect(link).toHaveProperty('params');
      });
    });
  });
});

// ─────────────────────────────────────────────────────────────
// Outreach (Juicebox)
// ─────────────────────────────────────────────────────────────

describe('outreachSummaryHandler', () => {
  const NOW = new Date('2026-09-30T15:00:00Z');
  const SYNCED_AT = '2026-09-30T13:00:00Z';
  const row = (o: Partial<SourcingActivityRow>): SourcingActivityRow => ({
    week_start: '2026-09-21', recruiter_key: 'jb-bob', recruiter_email: 'bob@company.test', recruiter_name: 'Bob', enrolled_by: 'recruiter',
    contacted: 0, replied: 0, interested: 0, scheduling: 0, meetings_booked: 0, not_interested: 0, no_reply: 0, still_running: 0, bounced: 0,
    searches: 0, profiles_viewed: 0, exported: 0, synced_at: SYNCED_AT, ...o,
  });
  const snap = (o: Partial<OutreachSnapshot> = {}): OutreachSnapshot => ({
    orgId: 'org-1', available: true,
    connection: { connected: true, status: 'connected', last_synced_at: SYNCED_AT, last_sync_started_at: null },
    connectionError: null, rows: [], weeks: [], rowsError: null, checkedAt: 0, loadedAt: 0, rowsSyncedAt: SYNCED_AT, ...o,
  });
  const ledger = (...weeks: string[]) => weeks.map(week_start => ({ week_start, synced_at: SYNCED_AT, truncated: false }));
  const users: User[] = [
    { user_id: 'u-amy', name: 'Amy', role: UserRole.Recruiter, team: null, manager_user_id: null, email: 'amy@company.test' },
    { user_id: 'u-bob', name: 'Bob', role: UserRole.Recruiter, team: null, manager_user_id: null, email: 'bob@company.test' },
  ];
  // Four weeks read, the week before those four too, so a comparison stands.
  const ROWS = [
    row({ week_start: '2026-08-31', contacted: 100 }),
    row({ week_start: '2026-09-07', contacted: 110, replied: 10 }),
    row({ week_start: '2026-09-14', contacted: 120, replied: 12, interested: 4 }),
    row({ week_start: '2026-09-21', contacted: 90, replied: 5, interested: 2, still_running: 40 }),
    row({ week_start: '2026-09-21', enrolled_by: 'agent_auto', contacted: 300, replied: 3, still_running: 250 }),
    row({ week_start: '2026-09-21', recruiter_key: 'jb-amy', recruiter_email: 'amy@company.test', recruiter_name: 'Amy', contacted: 60, replied: 9, interested: 3 }),
    row({ week_start: '2026-09-21', recruiter_key: 'jb-x', recruiter_email: 'x@elsewhere.test', recruiter_name: 'Somebody Else', contacted: 15 }),
    row({ week_start: '2026-09-28', contacted: 30, still_running: 30 }),
  ];

  /** The workspace pack with the outreach section a snapshot makes, over the last two complete weeks. */
  function packWith(snapshot: OutreachSnapshot): AskFactPack {
    const fp = createMinimalFactPack();
    const summary = buildOutreachSummary({ snapshot, window: { kind: 'recent', count: 2 }, filters: null, users, now: NOW });
    fp.outreach = buildOutreachPackSection(summary, buildAnonymizationMaps(users, []));
    return fp;
  }
  const READY = snap({ rows: ROWS, weeks: ledger('2026-08-31', '2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28') });

  const expectGrounded = (citations: FactCitation[], fp: AskFactPack) => citations.forEach(c => {
    const actual = resolveKeyPath(fp, c.key_path);
    expect({ path: c.key_path, resolved: actual !== undefined }).toEqual({ path: c.key_path, resolved: true });
    expect({ path: c.key_path, matches: compareValues(c.value, actual) }).toEqual({ path: c.key_path, matches: true });
  });

  it.each([
    'top recruiter by outreach',
    'How is our Juicebox outreach doing?',
    'who is reaching out?',
    'how many people did agents put into outreach with no one approving?',
    'How much are agents doing on their own?',
    'what is our reply rate?',
    'how many positive replies did we get',
    'how many people are still in sequences',
  ])('routes %s to outreach_summary', (q) => {
    expect(matchIntent(q, ALL_HANDLERS)?.intent_id).toBe('outreach_summary');
  });

  it.each([
    ['how is my source mix performing?', 'source_mix_summary'],
    ['which sources are performing?', 'source_mix_summary'],
    ['who is the most productive recruiter?', 'most_productive_recruiter'],
    ['show me the top recruiter', 'most_productive_recruiter'],
    ['show me date sequence issues', 'top_risks'],
  ])('leaves %s where it was', (q, intent) => {
    expect(matchIntent(q, ALL_HANDLERS)?.intent_id).toBe(intent);
  });

  // "Date sequences" are timestamps in order (Data Health), never outreach.
  it.each([
    'Which reqs have date sequences out of order?',
    'How many invalid date sequences?',
    'Which reqs have date-sequences out of order?',
    'quick question:\nwhich dates are out of order in these sequences?',
  ])('does not route %s to outreach_summary', (q) => {
    expect(matchIntent(q, ALL_HANDLERS)?.intent_id).not.toBe('outreach_summary');
  });

  it.each([
    'who is still in sequences?',
    'how are our email sequences doing?',
    'how many juicebox sequences are running?',
    'quick question:\nhow many people are in active sequences?',
  ])('routes %s (sequences in the outreach sense) to outreach_summary', (q) => {
    expect(matchIntent(q, ALL_HANDLERS)?.intent_id).toBe('outreach_summary');
  });

  it('leads with the last complete week, cited, and every citation resolves to a pack key', () => {
    const fp = packWith(READY);
    const r = handleDeterministicQuery('How is our Juicebox outreach doing?', fp);
    expect(r.answer_markdown).toContain('Week of Sep 21 (UTC): **465** put into outreach [1]');
    expect(r.citations[0]).toMatchObject({ key_path: 'outreach.last_complete_week.contacted', value: 465 });
    // Two weeks read, and the two before them read too: the comparison stands.
    expect(r.answer_markdown).toContain('up 179% on the 2 weeks before (210 [');
    expect(r.answer_markdown).toMatch(/15 put into outreach \[\d+\] by 1 Juicebox user PlatoVue cannot match/);
    expect(r.deep_links[0]).toMatchObject({ tab: 'sourcers', params: expect.objectContaining({ view: 'outreach' }) });
    expectGrounded(r.citations, fp);
  });

  it('leads with the split when the question names agents', () => {
    const fp = packWith(READY);
    const r = handleDeterministicQuery('How much are agents doing on their own?', fp);
    const lead = r.answer_markdown.split('\n').filter(Boolean)[1];
    expect(lead).toContain('Agents put **300** people into outreach with no one approving');
    expect(r.answer_markdown).toContain('- By a person:');
    expect(r.answer_markdown).toContain('- By an agent, approved:');
    expectGrounded(r.citations, fp);
  });

  it('leads with the people, each with the agent work beside their total', () => {
    const fp = packWith(READY);
    const r = handleDeterministicQuery('top recruiter by outreach', fp);
    const lead = r.answer_markdown.split('\n').filter(Boolean)[1];
    expect(lead).toContain(`**${fp.outreach!.people[0].anonymized_label}** put the most people into outreach: 510`);
    expect(r.answer_markdown).toContain('| Person | Put into outreach | By agents, no one approving | Replied so far |');
    expect(r.answer_markdown).not.toContain('Bob');
    expectGrounded(r.citations, fp);
  });

  it('says "the most" only among people PlatoVue can match when a Juicebox user it cannot match put in more', () => {
    // An outside user put 700 into outreach in one week: more than Bob's 510.
    const fp = packWith(snap({ ...READY, rows: [...ROWS, row({ recruiter_key: 'jb-agency', recruiter_email: 'lee@agency.test', recruiter_name: 'Lee Agency', contacted: 700 })] }));
    expect(fp.outreach!.not_matched!.most_by_one_user).toBe(700);
    const r = handleDeterministicQuery('top recruiter by outreach', fp);
    const lead = r.answer_markdown.split('\n').filter(Boolean)[1];
    const label = fp.outreach!.people[0].anonymized_label;
    expect(lead).toBe(`In the weeks of Sep 14 – Sep 21 (UTC), **${label}** put the most among people PlatoVue can match (510 [1]); a Juicebox user PlatoVue cannot match put more (700 [2]).`);
    expect(r.answer_markdown).not.toContain('put the most people into outreach');
    expect(r.citations[1]).toMatchObject({ key_path: 'outreach.not_matched.most_by_one_user', value: 700 });
    // A number only: no name, email or Juicebox key of the outside user.
    for (const leak of ['Lee', 'agency.test', 'jb-agency']) expect(JSON.stringify(fp.outreach)).not.toContain(leak);
    expectGrounded(r.citations, fp);
  });

  it('keeps "the most" when the top PlatoVue person puts in at least as many as any user it cannot match', () => {
    const fp = packWith(snap({ ...READY, rows: [...ROWS, row({ recruiter_key: 'jb-agency', recruiter_email: 'lee@agency.test', recruiter_name: 'Lee Agency', contacted: 495 })] }));
    // 15 + 495 from the two outside users in the same week; the largest one alone is 495.
    expect(fp.outreach!.not_matched).toMatchObject({ people: 2, contacted: 510, most_by_one_user: 495 });
    const r = handleDeterministicQuery('top recruiter by outreach', fp);
    expect(r.answer_markdown.split('\n').filter(Boolean)[1]).toContain('put the most people into outreach: 510');
    expectGrounded(r.citations, fp);
  });

  it('shows no comparison when a compared week was never read', () => {
    // Sep 7 was never read (no ledger row, no rows): the weeks before are not all known.
    const fp = packWith(snap({ rows: ROWS.filter(r => r.week_start !== '2026-09-07'), weeks: ledger('2026-08-31', '2026-09-14', '2026-09-21', '2026-09-28') }));
    const r = handleDeterministicQuery('How is our Juicebox outreach doing?', fp);
    expect(r.answer_markdown).not.toMatch(/weeks before/);
    expectGrounded(r.citations, fp);
  });

  it('answers "not connected" with its reason and a way to Settings, and no number', () => {
    const fp = packWith(snap({ connection: { connected: false } }));
    const r = handleDeterministicQuery('How is our Juicebox outreach doing?', fp);
    expect(r.answer_markdown).toContain(fp.outreach!.unavailable_reason!);
    expect(r.answer_markdown).not.toMatch(/\d/);
    expect(r.citations).toEqual([]);
    expect(r.deep_links[0]).toMatchObject({ tab: 'juicebox-integration' });
  });

  it('says the connection needs a sign-in before the weeks it read, with a way to Settings', () => {
    const fp = packWith(snap({ ...READY, connection: { connected: true, status: 'reauth_required', last_synced_at: SYNCED_AT } }));
    const r = handleDeterministicQuery('How is our Juicebox outreach doing?', fp);
    expect(r.answer_markdown.split('\n').filter(Boolean)[1]).toContain('Juicebox needs a fresh sign-in.');
    expect(r.deep_links.map(d => d.tab)).toEqual(['sourcers', 'juicebox-integration']);
    expectGrounded(r.citations, fp);
  });

  it('answers a pack with no outreach section without inventing one', () => {
    const r = handleDeterministicQuery('how is our outreach', createMinimalFactPack());
    expect(r.answer_markdown).not.toMatch(/\d/);
    expect(r.citations).toEqual([]);
  });

  it('offers the outreach question in help only while outreach is ready', () => {
    expect(generateHelpResponse(packWith(READY)).answer_markdown).toContain('How is our Juicebox outreach doing?');
    expect(generateHelpResponse(packWith(snap({ connection: { connected: false } }))).answer_markdown).not.toContain('Juicebox');
    expect(generateHelpResponse(createMinimalFactPack()).answer_markdown).not.toContain('Juicebox');
  });
});

describe('member access (askAccess)', () => {
  const onlyRecruiter = { pages: ['diagnose:recruiter', 'tab:ask-platovue'], lockedFilters: null, hideOfferPay: false };

  it('closes the topics and sections of pages the member cannot open, and leaves full access alone', () => {
    const pack = createMinimalFactPack();
    expect(withMemberAccess(pack, null)).toBe(pack);
    expect(withMemberAccess(pack, { pages: null, lockedFilters: null, hideOfferPay: true })).toBe(pack);
    const limited = withMemberAccess(pack, onlyRecruiter);
    expect(limited.meta.access?.closed_intents).toEqual(expect.arrayContaining(['offer_accept_rate', 'whats_on_fire', 'capacity_summary']));
    expect(limited.meta.access?.closed_intents).not.toContain('most_productive_recruiter');
    expect(limited.meta.access?.closed_sections).toEqual(expect.arrayContaining(['control_tower', 'risks', 'capacity']));
    expect(limited.meta.access?.closed_sections).not.toContain('recruiter_performance');
  });

  it('a closed topic says where it lives and gives no numbers; an open one answers', () => {
    const limited = withMemberAccess(createMinimalFactPack(), onlyRecruiter);
    const closed = handleDeterministicQuery("What's on fire right now?", limited);
    expect(closed.answer_markdown).toContain('Command Center page, which an admin in your organization has not given you');
    expect(closed.citations).toEqual([]);
    const offers = handleDeterministicQuery('What is our offer accept rate?', limited);
    expect(offers.answer_markdown).toContain('Offers page');
    const open = handleDeterministicQuery('Who is the most productive recruiter?', limited);
    expect(open.answer_markdown).not.toContain('Not on your pages');
  });

  it('the model and an export get no closed section', () => {
    const forModel = packForModel(withMemberAccess(createMinimalFactPack(), onlyRecruiter)) as unknown as Record<string, unknown>;
    expect(forModel.control_tower).toBeUndefined();
    expect(forModel.risks).toBeUndefined();
    expect(forModel.recruiter_performance).toBeDefined();
    expect(forModel.meta).toBeDefined();
  });
});
