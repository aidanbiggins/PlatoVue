/**
 * Velocity Copilot Service
 * Builds VelocityFactPack and handles AI/deterministic insight generation
 */

import {
  VelocityFactPack,
  AICopilotInsight,
  AICopilotResponse,
  DeterministicSummary,
  DraftMessage,
  CitationValidationResult,
} from '../types/velocityCopilotTypes';
import { scrubForAI } from './aiPiiGateway';
import { MIN_DENOM_FOR_PASS_RATE } from './velocityThresholds';
import {
  VelocityMetrics,
  Requisition,
  Candidate,
  Event,
  MetricFilters,
  CandidateDisposition,
  RequisitionStatus,
} from '../types';
import { ReqHealthStatus, DEFAULT_HYGIENE_SETTINGS } from '../types/dataHygieneTypes';
import { assessAllReqHealth } from './reqHealthService';
import { reqMatchesMetricFilters } from './metricsEngine';
import { QUALITY_TARGETS, acceptRatePoints } from '../components/common/qualityHelpContent';
import { AiProviderConfig, AiMessage, AI_WRITING_GUIDELINES } from '../types/aiTypes';
import { sendAiRequest } from './aiService';
import { isEffectiveHire } from './enrichment/selectors';
import { normalizeStage } from './stageNormalization';
import { calendarDays } from '../../shared/calendarDays';
import type { StageMappingConfig } from '../types/config';
import {
  MIN_OFFERS_FOR_DECAY,
  MIN_HIRES_FOR_FAST_VS_SLOW,
  MIN_REQS_FOR_REQ_DECAY,
  detectStageTimingCapability
} from './velocityThresholds';

// ===== FACT PACK BUILDER =====

/**
 * Build a VelocityFactPack from velocity metrics and raw data
 * This is the single source of truth for AI and deterministic insights
 *
 * IMPORTANT: This function NEVER includes PII (names, emails, phones)
 */
export function buildVelocityFactPack(
  metrics: VelocityMetrics,
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  filters: MetricFilters,
  /** Tenant stage mapping, so bottleneck stages are named canonically rather than by raw ATS label. */
  stageMapping?: StageMappingConfig
): VelocityFactPack {
  const now = new Date();
  const { candidateDecay, reqDecay, cohortComparison, insights } = metrics;

  // Detect stage timing capability
  const stageCapability = detectStageTimingCapability(
    events.map(e => ({ event_type: e.event_type, candidate_id: e.candidate_id, from_stage: e.from_stage, to_stage: e.to_stage, event_at: e.event_at })),
    candidates.map(c => ({ current_stage_entered_at: c.current_stage_entered_at }))
  );

  // Calculate data quality based on sample sizes. The offer side is the
  // decay analysis's own sample (decided offers with a time in process).
  const decaySample = candidateDecay.decaySampleSize;
  const dataQuality = calculateDataQuality(decaySample, reqDecay.totalReqs, cohortComparison);

  // Get contributing req IDs (redacted - just IDs)
  const contributingReqs = getContributingReqIds(requisitions, candidates, events, filters, now);

  // Where candidates are waiting right now, and for how long
  const bottleneckStages = calculateBottleneckStages(candidates, stageMapping);

  const factPack: VelocityFactPack = {
    metadata: {
      generated_at: now.toISOString(),
      date_range: {
        start: filters.dateRange?.startDate?.toISOString() || now.toISOString(),
        end: filters.dateRange?.endDate?.toISOString() || now.toISOString()
      },
      data_quality: dataQuality
    },

    sample_sizes: {
      total_offers: candidateDecay.totalOffers,
      total_accepted: candidateDecay.totalAccepted,
      total_decided: candidateDecay.totalAccepted + candidateDecay.totalDeclined,
      total_declined: candidateDecay.totalDeclined,
      total_pending: candidateDecay.totalPending,
      total_closed: candidateDecay.totalClosed,
      decay_offers: decaySample,
      total_reqs: reqDecay.totalReqs,
      total_filled: reqDecay.totalFilled,
      // Hires, not the cohort's requisitions (allHires.count counts reqs).
      total_hires: cohortComparison?.allHires?.hiredCandidateIds?.length ?? 0,
      ttf_hires: reqDecay.ttfCandidateIds?.length ?? 0,
      fast_hires_cohort: cohortComparison?.fastHires?.count ?? 0,
      slow_hires_cohort: cohortComparison?.slowHires?.count ?? 0
    },

    kpis: {
      median_ttf_days: reqDecay.medianDaysToFill,
      // Accepted over decided, null while nothing is decided: the Offers page's rate.
      offer_accept_rate: candidateDecay.overallAcceptanceRate,
      overall_fill_rate: reqDecay.totalReqs > 0
        ? reqDecay.overallFillRate
        : null,
      decay_rate_per_day: candidateDecay.decayRatePerDay,
      req_decay_rate_per_day: reqDecay.decayRatePerDay,
      decay_start_day: candidateDecay.decayStartDay
    },

    stage_timing: {
      capability: stageCapability.capability,
      can_show_duration: stageCapability.canShowStageDuration,
      reason: stageCapability.reason
    },

    candidate_decay: {
      available: decaySample >= MIN_OFFERS_FOR_DECAY,
      gating_reason: decaySample < MIN_OFFERS_FOR_DECAY
        ? `Need ${MIN_OFFERS_FOR_DECAY} decided offers with a known time in process, have ${decaySample}`
        : undefined,
      buckets: candidateDecay.dataPoints.map(dp => ({
        label: dp.bucket,
        count: dp.count,
        rate: dp.rate
      }))
    },

    req_decay: {
      available: reqDecay.totalReqs >= MIN_REQS_FOR_REQ_DECAY,
      gating_reason: reqDecay.totalReqs < MIN_REQS_FOR_REQ_DECAY
        ? `Need ${MIN_REQS_FOR_REQ_DECAY} reqs, have ${reqDecay.totalReqs}`
        : undefined,
      buckets: reqDecay.dataPoints.map(dp => ({
        label: dp.bucket,
        count: dp.count,
        rate: dp.rate
      }))
    },

    cohort_comparison: {
      available: cohortComparison !== null,
      gating_reason: cohortComparison === null
        ? `Need ${MIN_HIRES_FOR_FAST_VS_SLOW} hires for cohort analysis`
        : undefined,
      fast_hires: cohortComparison ? {
        count: cohortComparison.fastHires.count,
        avg_ttf: cohortComparison.fastHires.avgTimeToFill,
        median_ttf: cohortComparison.fastHires.medianTimeToFill,
        referral_percent: cohortComparison.fastHires.referralPercent,
        avg_pipeline_depth: cohortComparison.fastHires.avgPipelineDepth,
        avg_interviews_per_hire: cohortComparison.fastHires.avgInterviewsPerHire
      } : undefined,
      slow_hires: cohortComparison ? {
        count: cohortComparison.slowHires.count,
        avg_ttf: cohortComparison.slowHires.avgTimeToFill,
        median_ttf: cohortComparison.slowHires.medianTimeToFill,
        referral_percent: cohortComparison.slowHires.referralPercent,
        avg_pipeline_depth: cohortComparison.slowHires.avgPipelineDepth,
        avg_interviews_per_hire: cohortComparison.slowHires.avgInterviewsPerHire
      } : undefined,
      factors: cohortComparison?.factors.map(f => ({
        name: f.factor,
        fast_value: String(f.fastHiresValue),
        slow_value: String(f.slowHiresValue),
        delta: String(f.delta),
        impact: f.impactLevel,
        ...(f.fastCoverage ? { fast_coverage: f.fastCoverage } : {}),
        ...(f.slowCoverage ? { slow_coverage: f.slowCoverage } : {}),
      }))
    },

    bottleneck_stages: bottleneckStages,

    contributing_reqs: contributingReqs,

    definitions: {
      median_ttf: 'Median time-to-fill in days for closed requisitions in the selected period',
      offer_accept_rate: 'Offers extended in the selected period that candidates accepted, over those accepted or declined. Pending offers, and applications closed without a decision on the offer, are in neither half.',
      decay_rate: 'Percentage point drop in acceptance/fill rate per day after decay threshold',
      fast_hires: 'The fastest 25% of requisitions with a hire in the period, by time to hire (application to hire, the fastest hire on each req). count is requisitions; avg_ttf and median_ttf are days to hire.',
      slow_hires: 'The slowest 25% of requisitions with a hire in the period, by time to hire (application to hire, the fastest hire on each req). count is requisitions; avg_ttf and median_ttf are days to hire.'
    },

    deterministic_insights: insights.map(i => ({
      title: i.title,
      type: i.type,
      description: i.description,
      sample_size: i.sampleSize ?? 0,
      confidence: i.confidence ?? 'INSUFFICIENT',
      so_what: i.soWhat,
      next_step: i.nextStep
    }))
  };

  return factPack;
}

/**
 * Calculate overall data quality based on sample sizes
 */
function calculateDataQuality(
  totalOffers: number,
  totalReqs: number,
  cohortComparison: VelocityMetrics['cohortComparison']
): 'HIGH' | 'MED' | 'LOW' | 'INSUFFICIENT' {
  const hasOffers = totalOffers >= MIN_OFFERS_FOR_DECAY;
  const hasReqs = totalReqs >= MIN_REQS_FOR_REQ_DECAY;
  const hasCohorts = cohortComparison !== null;

  if (hasOffers && hasReqs && hasCohorts) return 'HIGH';
  if ((hasOffers && hasReqs) || (hasOffers && hasCohorts) || (hasReqs && hasCohorts)) return 'MED';
  if (hasOffers || hasReqs || hasCohorts) return 'LOW';
  return 'INSUFFICIENT';
}

/**
 * Get contributing req IDs (redacted - no titles or PII)
 *
 * Stalled and zombie are reqHealthService's verdicts (assessAllReqHealth),
 * the rule Data health, the Overview, On-Track and Ask read: activity is the
 * latest candidate stage entry or event on the req, and a req with no
 * activity at all is not dated by its open date. The reqs are the open ones
 * the master filters keep (reqMatchesMetricFilters, the Overview's req
 * cohort), and every one is listed: the counts are the lists' lengths.
 */
function getContributingReqIds(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  filters: MetricFilters,
  now: Date
): VelocityFactPack['contributing_reqs'] {
  const openInScope = requisitions.filter(r => r.status === RequisitionStatus.Open && reqMatchesMetricFilters(r, filters));
  const assessments = assessAllReqHealth(openInScope, candidates, events, DEFAULT_HYGIENE_SETTINGS, now);
  const idsWith = (status: ReqHealthStatus) => assessments.filter(a => a.status === status).map(a => a.reqId);
  const stalledReqs = idsWith(ReqHealthStatus.STALLED);
  const zombieReqs = idsWith(ReqHealthStatus.ZOMBIE);
  const atRiskCount = idsWith(ReqHealthStatus.AT_RISK).length;

  // Slow fill: closed reqs that took >60 days
  const slowFillReqs = requisitions
    .filter(r => {
      if (r.status !== 'Closed' || !r.opened_at || !r.closed_at) return false;
      const daysToFill = calendarDays(r.closed_at, r.opened_at);
      return daysToFill > 60;
    })
    .slice(0, 10)
    .map(r => r.req_id);

  // Fast fill: closed reqs that took <30 days
  const fastFillReqs = requisitions
    .filter(r => {
      if (r.status !== 'Closed' || !r.opened_at || !r.closed_at) return false;
      const daysToFill = calendarDays(r.closed_at, r.opened_at);
      return daysToFill <= 30;
    })
    .slice(0, 10)
    .map(r => r.req_id);

  return {
    stalled_req_ids: stalledReqs,
    zombie_req_ids: zombieReqs,
    slow_fill_req_ids: slowFillReqs,
    fast_fill_req_ids: fastFillReqs,
    open_req_count: assessments.length,
    zombie_req_count: zombieReqs.length,
    stalled_req_count: stalledReqs.length,
    at_risk_req_count: atRiskCount,
  };
}

/**
 * Where candidates are waiting right now: mean days since stage entry, per
 * stage, over candidates still in process.
 *
 * Only ACTIVE candidates are clocked. A rejected or withdrawn candidate is
 * not waiting in a stage, however long ago they left — measuring them to
 * today produced multi-year stages built entirely from people who left the
 * process years earlier, and the copilot then reported the timing data as
 * unreliable. Their `current_stage_entered_at` is also not a stage entry:
 * in Greenhouse data it often sits months AFTER the rejection date.
 */
function calculateBottleneckStages(
  candidates: Candidate[],
  stageMapping?: StageMappingConfig
): VelocityFactPack['bottleneck_stages'] {
  const stageMap = new Map<string, { totalDays: number; count: number }>();
  const now = new Date();

  for (const c of candidates) {
    if (!c.current_stage || !c.current_stage_entered_at) continue;
    if (c.disposition && c.disposition !== CandidateDisposition.Active) continue;
    if (isEffectiveHire(c)) continue;
    const daysInStage = calendarDays(now, c.current_stage_entered_at);
    if (daysInStage < 0) continue; // a future entry date is a data fault, not a wait
    // Name the stage the way the rest of the app does; an unmapped raw stage
    // keeps its ATS label so it is still visible, not silently dropped.
    const label = (stageMapping && normalizeStage(c.current_stage, stageMapping)) || c.current_stage;
    const existing = stageMap.get(label) || { totalDays: 0, count: 0 };
    stageMap.set(label, { totalDays: existing.totalDays + daysInStage, count: existing.count + 1 });
  }

  // Convert to array and sort by average days (descending)
  const bottlenecks = Array.from(stageMap.entries())
    .map(([stage, data]) => ({
      stage,
      avg_days: Math.round(data.totalDays / data.count),
      count: data.count
    }))
    .filter(b => b.count >= 3)  // Only include stages with enough data
    .sort((a, b) => b.avg_days - a.avg_days)
    .slice(0, 5);  // Top 5 bottlenecks

  return bottlenecks;
}

// ===== EVIDENCE HELPERS =====

/**
 * Map a citation path to its corresponding sample size from the factPack
 */
function getSampleSizeForCitation(citation: string, factPack: VelocityFactPack): number | undefined {
  const decided = factPack.sample_sizes.total_decided ?? 0;
  const decayOffers = factPack.sample_sizes.decay_offers ?? 0;
  const citationToSampleSize: Record<string, number> = {
    // KPI-related citations. Each rate's sample is its own denominator.
    'kpis.median_ttf_days': factPack.sample_sizes.total_filled,
    'kpis.offer_accept_rate': decided,
    'kpis.overall_fill_rate': factPack.sample_sizes.total_reqs,
    'kpis.decay_rate_per_day': decayOffers,
    'kpis.req_decay_rate_per_day': factPack.sample_sizes.total_reqs,
    'kpis.decay_start_day': decayOffers,

    // Sample size direct references
    'sample_sizes.total_offers': factPack.sample_sizes.total_offers,
    'sample_sizes.total_accepted': factPack.sample_sizes.total_accepted,
    'sample_sizes.total_decided': decided,
    'sample_sizes.total_declined': factPack.sample_sizes.total_declined ?? 0,
    'sample_sizes.total_pending': factPack.sample_sizes.total_pending ?? 0,
    'sample_sizes.total_closed': factPack.sample_sizes.total_closed ?? 0,
    'sample_sizes.decay_offers': decayOffers,
    'sample_sizes.total_reqs': factPack.sample_sizes.total_reqs,
    'sample_sizes.total_filled': factPack.sample_sizes.total_filled,
    'sample_sizes.ttf_hires': factPack.sample_sizes.ttf_hires ?? 0,
    'sample_sizes.total_hires': factPack.sample_sizes.total_hires,
    'sample_sizes.fast_hires_cohort': factPack.sample_sizes.fast_hires_cohort,
    'sample_sizes.slow_hires_cohort': factPack.sample_sizes.slow_hires_cohort,

    // Cohort comparison
    'cohort_comparison.fast_hires': factPack.sample_sizes.fast_hires_cohort,
    'cohort_comparison.slow_hires': factPack.sample_sizes.slow_hires_cohort,
    'cohort_comparison.factors': factPack.sample_sizes.fast_hires_cohort + factPack.sample_sizes.slow_hires_cohort,

    // Decay analysis
    'candidate_decay.available': decayOffers,
    'candidate_decay.buckets': decayOffers,
    'req_decay.available': factPack.sample_sizes.total_reqs,
    'req_decay.buckets': factPack.sample_sizes.total_reqs,

    // Contributing reqs
    'contributing_reqs.zombie_req_ids': factPack.contributing_reqs.zombie_req_ids.length,
    'contributing_reqs.stalled_req_ids': factPack.contributing_reqs.stalled_req_ids.length,
    'contributing_reqs.zombie_req_count': factPack.contributing_reqs.zombie_req_count ?? factPack.contributing_reqs.zombie_req_ids.length,
    'contributing_reqs.stalled_req_count': factPack.contributing_reqs.stalled_req_count ?? factPack.contributing_reqs.stalled_req_ids.length,
    'contributing_reqs.open_req_count': factPack.contributing_reqs.open_req_count ?? 0,
    'contributing_reqs.at_risk_req_count': factPack.contributing_reqs.at_risk_req_count ?? 0,
    'contributing_reqs.slow_fill_req_ids': factPack.contributing_reqs.slow_fill_req_ids.length,
    'contributing_reqs.fast_fill_req_ids': factPack.contributing_reqs.fast_fill_req_ids.length,

    // Bottleneck stages
    'bottleneck_stages': factPack.bottleneck_stages?.reduce((sum, b) => sum + b.count, 0) ?? 0,

    // Stage timing
    'stage_timing.capability': factPack.sample_sizes.total_hires,
    'stage_timing.reason': factPack.sample_sizes.total_hires,
  };

  // Direct match
  if (citationToSampleSize[citation] !== undefined) {
    return citationToSampleSize[citation];
  }

  // Partial match for nested paths (e.g., "cohort_comparison.fast_hires.count")
  for (const [key, value] of Object.entries(citationToSampleSize)) {
    if (citation.startsWith(key)) {
      return value;
    }
  }

  return undefined;
}

/**
 * Get contributing items for an AI insight based on its citations and claim
 */
function getContributingItemsForInsight(
  citations: string[],
  claim: string,
  factPack: VelocityFactPack
): Array<{ id: string; title?: string; type: string; value?: string }> {
  const items: Array<{ id: string; title?: string; type: string; value?: string }> = [];

  // Check if insight is about zombie reqs
  if (citations.includes('contributing_reqs.zombie_req_ids') || claim.toLowerCase().includes('zombie')) {
    factPack.contributing_reqs.zombie_req_ids.forEach(reqId => {
      items.push({ id: reqId, type: 'zombie_req', value: '30+ days inactive' });
    });
    return items;
  }

  // Check if insight is about stalled reqs
  if (citations.includes('contributing_reqs.stalled_req_ids') || claim.toLowerCase().includes('stalled')) {
    factPack.contributing_reqs.stalled_req_ids.forEach(reqId => {
      items.push({ id: reqId, type: 'stalled_req', value: '14-30 days inactive' });
    });
    return items;
  }

  // Check if insight is about slow fill reqs
  if (citations.includes('contributing_reqs.slow_fill_req_ids') || claim.toLowerCase().includes('slow')) {
    factPack.contributing_reqs.slow_fill_req_ids.forEach(reqId => {
      items.push({ id: reqId, type: 'slow_fill', value: '>60 days to fill' });
    });
    return items;
  }

  // Check if insight is about fast fill reqs (success patterns)
  if (citations.includes('contributing_reqs.fast_fill_req_ids') || claim.toLowerCase().includes('fast')) {
    factPack.contributing_reqs.fast_fill_req_ids.forEach(reqId => {
      items.push({ id: reqId, type: 'fast_fill', value: '≤30 days to fill' });
    });
    return items;
  }

  // Check if insight is about bottleneck stages
  if (citations.some(c => c.includes('bottleneck')) || claim.toLowerCase().includes('bottleneck')) {
    factPack.bottleneck_stages?.forEach(stage => {
      items.push({
        id: stage.stage,
        type: 'bottleneck_stage',
        value: `${stage.avg_days}d avg waiting (n=${stage.count} in stage)`
      });
    });
    return items;
  }

  // Check if insight is about candidate decay - show bucket breakdown
  if (citations.some(c => c.includes('candidate_decay') || c.includes('decay_start_day') || c.includes('offer_accept'))) {
    factPack.candidate_decay.buckets?.slice(0, 5).forEach(bucket => {
      items.push({
        id: bucket.label,
        type: 'decay_bucket',
        value: `${Math.round(bucket.rate * 100)}% accept (n=${bucket.count})`
      });
    });
    return items;
  }

  // Check if insight is about req decay
  if (citations.some(c => c.includes('req_decay') || c.includes('fill_rate'))) {
    factPack.req_decay.buckets?.slice(0, 5).forEach(bucket => {
      items.push({
        id: bucket.label,
        type: 'fill_bucket',
        value: `${Math.round(bucket.rate * 100)}% fill (n=${bucket.count})`
      });
    });
    return items;
  }

  // Check if insight is about cohort comparison
  if (citations.some(c => c.includes('cohort_comparison'))) {
    if (factPack.cohort_comparison.factors) {
      factPack.cohort_comparison.factors.slice(0, 5).forEach(factor => {
        items.push({
          id: factor.name,
          type: 'cohort_factor',
          value: `Fast: ${factor.fast_value} | Slow: ${factor.slow_value}`
        });
      });
    }
    return items;
  }

  return items;
}

// ===== AI INSIGHT GENERATION =====

/**
 * Generate AI insights using BYOK provider
 */
export async function generateAIInsights(
  factPack: VelocityFactPack,
  aiConfig: AiProviderConfig
): Promise<AICopilotResponse> {
  const startTime = Date.now();

  const safeFactPack = scrubForAI(factPack);
  const systemPrompt = buildVelocityCopilotSystemPrompt();
  const userPrompt = buildVelocityCopilotUserPrompt(safeFactPack);

  const messages: AiMessage[] = [
    { role: 'user', content: userPrompt }
  ];

  try {
    // Use a minimum of 4096 tokens for velocity copilot since the response is structured JSON
    // that can be verbose. Lower values cause truncation and empty responses.
    const configWithHigherTokens = {
      ...aiConfig,
      maxTokens: Math.max(aiConfig.maxTokens ?? 4096, 4096)
    };

    const response = await sendAiRequest(
      configWithHigherTokens,
      messages,
      {
        systemPrompt,
        taskType: 'velocity_copilot'
      }
    );

    if (response.error) {
      return {
        insights: [],
        model_used: aiConfig.model,
        generated_at: new Date().toISOString(),
        latency_ms: Date.now() - startTime,
        error: response.error.message
      };
    }

    // Parse and validate AI response
    const parsed = parseAIResponse(response.content, factPack);

    // Check for parsing errors or empty results
    if (parsed.validation.error) {
      console.warn('[VelocityCopilot] Parsing error:', parsed.validation.error, 'Response:', response.content?.slice(0, 200));
      return {
        insights: [],
        model_used: aiConfig.model,
        generated_at: new Date().toISOString(),
        latency_ms: response.latency_ms,
        tokens_used: response.usage.total_tokens,
        error: `Failed to parse AI response: ${parsed.validation.error}`
      };
    }

    // If no insights were extracted, surface this as an issue
    if (parsed.insights.length === 0) {
      console.warn('[VelocityCopilot] No insights extracted from response:', response.content?.slice(0, 200));
      return {
        insights: [],
        model_used: aiConfig.model,
        generated_at: new Date().toISOString(),
        latency_ms: response.latency_ms,
        tokens_used: response.usage.total_tokens,
        error: 'AI returned a response but no insights could be extracted'
      };
    }

    return {
      insights: parsed.insights,
      model_used: aiConfig.model,
      generated_at: new Date().toISOString(),
      latency_ms: response.latency_ms,
      tokens_used: response.usage.total_tokens
    };
  } catch (error) {
    console.error('[VelocityCopilot] Exception during AI request:', error);
    return {
      insights: [],
      model_used: aiConfig.model,
      generated_at: new Date().toISOString(),
      latency_ms: Date.now() - startTime,
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}

/**
 * Build system prompt for velocity copilot
 */
function buildVelocityCopilotSystemPrompt(): string {
  return `You are a recruiting analytics copilot. Your job is to analyze velocity metrics and generate actionable insights.
${AI_WRITING_GUIDELINES}
CRITICAL RULES:
1. ONLY use data from the VelocityFactPack provided. Do NOT invent or assume any numbers.
2. Every insight MUST include citations to exact fact paths (e.g., "kpis.median_ttf_days", "sample_sizes.total_offers").
3. If data is missing or unavailable, say "Not available" and cite the missing field.
4. Keep claims to 1 sentence. Keep why_now to 1 sentence.
5. Provide 1-3 actionable recommended steps per insight.
6. Never include candidate names, emails, or any PII.
7. Prioritize severity correctly: P0 for blocking issues, P1 for risks, P2 for optimizations. Zombie reqs (no candidate activity for 30+ days) are P1: they slow execution, they do not block it.

OUTPUT FORMAT (JSON):
{
  "insights": [
    {
      "title": "Short title",
      "severity": "P0|P1|P2",
      "claim": "One sentence describing the finding.",
      "why_now": "One sentence explaining urgency or relevance.",
      "recommended_actions": ["Action 1", "Action 2"],
      "citations": ["kpis.median_ttf_days", "sample_sizes.total_offers"]
    }
  ]
}

Generate 3-7 insights maximum, focusing on the most impactful findings.`;
}

/**
 * Build user prompt with fact pack data
 */
function buildVelocityCopilotUserPrompt(factPack: VelocityFactPack): string {
  return `Analyze this VelocityFactPack and generate insights:

${JSON.stringify(factPack, null, 2)}

Generate insights based ONLY on the data above. Include citations for every claim.`;
}

/**
 * Extract JSON from AI response, handling various formats
 */
function extractJsonFromResponse(content: string): string | null {
  if (!content || typeof content !== 'string') {
    console.warn('[VelocityCopilot] Empty or invalid content:', typeof content);
    return null;
  }

  // Log first 500 chars for debugging
  console.log('[VelocityCopilot] Raw response (first 500 chars):', content.slice(0, 500));

  // Strategy 1: Try parsing the entire content as JSON first
  try {
    JSON.parse(content);
    return content;
  } catch {
    // Not valid JSON, continue to other strategies
  }

  // Strategy 2: Extract from markdown code blocks (```json ... ``` or ``` ... ```)
  const codeBlockMatch = content.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (codeBlockMatch) {
    const extracted = codeBlockMatch[1].trim();
    console.log('[VelocityCopilot] Found code block, extracted:', extracted.slice(0, 200));
    return extracted;
  }

  // Strategy 3: Find JSON object pattern (greedy match from first { to last })
  const jsonMatch = content.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    console.log('[VelocityCopilot] Found JSON pattern:', jsonMatch[0].slice(0, 200));
    return jsonMatch[0];
  }

  // Strategy 4: Try to find an array pattern for insights
  const arrayMatch = content.match(/\[[\s\S]*\]/);
  if (arrayMatch) {
    // Wrap in object with insights key
    console.log('[VelocityCopilot] Found array pattern, wrapping:', arrayMatch[0].slice(0, 200));
    return `{"insights": ${arrayMatch[0]}}`;
  }

  console.warn('[VelocityCopilot] No JSON pattern found in response');
  return null;
}

/**
 * Parse and validate AI response
 */
function parseAIResponse(
  content: string,
  factPack: VelocityFactPack
): { insights: AICopilotInsight[]; validation: CitationValidationResult } {
  try {
    // Try to extract JSON from the response
    const jsonString = extractJsonFromResponse(content);
    if (!jsonString) {
      return {
        insights: [],
        validation: { valid: false, invalid_citations: [], missing_citations: true, error: 'No JSON found in response' }
      };
    }

    let parsed;
    try {
      parsed = JSON.parse(jsonString);
    } catch (parseError) {
      console.error('[VelocityCopilot] JSON parse error:', parseError, 'String:', jsonString.slice(0, 300));
      return {
        insights: [],
        validation: { valid: false, invalid_citations: [], missing_citations: true, error: `Invalid JSON: ${parseError}` }
      };
    }
    const rawInsights = parsed.insights || [];

    // Validate and transform insights
    const validatedInsights: AICopilotInsight[] = [];
    const allInvalidCitations: string[] = [];

    for (let i = 0; i < rawInsights.length; i++) {
      const insight = rawInsights[i];

      // Validate required fields
      if (!insight.title || !insight.severity || !insight.claim || !insight.citations) {
        continue;
      }

      // Validate citations
      const validation = validateCitations(insight.citations, factPack);
      if (!validation.valid) {
        allInvalidCitations.push(...validation.invalid_citations);
      }

      // Get sample size from citations
      let sampleSize: number | undefined;
      for (const citation of insight.citations) {
        const size = getSampleSizeForCitation(citation, factPack);
        if (size !== undefined && (sampleSize === undefined || size > sampleSize)) {
          sampleSize = size;
        }
      }

      // Get contributing items based on insight content
      const contributingItems = getContributingItemsForInsight(
        insight.citations,
        insight.claim,
        factPack
      );

      validatedInsights.push({
        id: `ai_insight_${Date.now()}_${i}`,
        title: insight.title,
        severity: insight.severity,
        claim: insight.claim,
        why_now: insight.why_now || 'Analysis based on current data.',
        recommended_actions: insight.recommended_actions || [],
        citations: insight.citations,
        deep_link_params: {
          insight_type: 'ai_generated',
          metric_key: insight.citations[0] || undefined,
          sample_size: sampleSize,
          contributing_items: contributingItems.length > 0 ? contributingItems : undefined
        }
      });
    }

    return {
      insights: validatedInsights,
      validation: {
        valid: allInvalidCitations.length === 0,
        invalid_citations: allInvalidCitations,
        missing_citations: validatedInsights.some(i => i.citations.length === 0)
      }
    };
  } catch (error) {
    return {
      insights: [],
      validation: {
        valid: false,
        invalid_citations: [],
        missing_citations: true,
        error: error instanceof Error ? error.message : 'Parse error'
      }
    };
  }
}

/**
 * Validate that citations exist in the fact pack
 */
export function validateCitations(
  citations: string[],
  factPack: VelocityFactPack
): CitationValidationResult {
  const invalidCitations: string[] = [];

  for (const citation of citations) {
    // Check if citation path is valid
    if (!isValidCitationPath(citation, factPack)) {
      invalidCitations.push(citation);
    }
  }

  return {
    valid: invalidCitations.length === 0,
    invalid_citations: invalidCitations,
    missing_citations: citations.length === 0
  };
}

/**
 * Check if a citation path exists in the fact pack
 */
function isValidCitationPath(path: string, factPack: VelocityFactPack): boolean {
  const parts = path.split('.');
  let current: unknown = factPack;

  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== 'object') {
      return false;
    }
    current = (current as Record<string, unknown>)[part];
  }

  return current !== undefined;
}

// ===== DETERMINISTIC SUMMARY =====

/**
 * Generate deterministic summary without AI (fallback)
 */
export function generateDeterministicSummary(
  factPack: VelocityFactPack
): DeterministicSummary {
  const insights: AICopilotInsight[] = [];
  // Ids are one per kind and stable: the summary re-runs on every Greenhouse
  // sync, and a new id would remount (and reset) the card on screen.

  // Insight 1: Median TTF, under the same gate as the page's tile and over the
  // same population it names (hires dated in range), so the two never disagree.
  if (factPack.kpis.median_ttf_days !== null && factPack.sample_sizes.total_filled >= MIN_DENOM_FOR_PASS_RATE) {
    const ttfHires = factPack.sample_sizes.ttf_hires ?? 0;
    const severity = factPack.kpis.median_ttf_days > 60 ? 'P1' : 'P2';
    insights.push({
      id: 'det_ttf',
      title: 'Time to fill',
      severity,
      claim: `Median time to fill is ${factPack.kpis.median_ttf_days} days, from req open to hire, across ${ttfHires} ${ttfHires === 1 ? 'hire' : 'hires'} in range.`,
      why_now: factPack.kpis.median_ttf_days > 45
        ? 'This exceeds the typical 45-day target.'
        : 'This is within acceptable range.',
      recommended_actions: factPack.kpis.median_ttf_days > 45
        ? ['Review stalled reqs for bottlenecks', 'Engage HMs on oldest open reqs']
        : ['Maintain current processes', 'Document what works well'],
      citations: ['kpis.median_ttf_days', 'sample_sizes.ttf_hires'],
      deep_link_params: { metric_key: 'kpis.median_ttf_days', sample_size: ttfHires }
    });
  }

  // Insight 2: Offer acceptance, the Offers page's rate (accepted over
  // decided), judged against the Quality targets every other accept rate is
  // graded on: P1 under the healthy line. Pending and closed-without-a-decision
  // offers are named but in neither half of the rate, so a rate under the
  // line always has declines behind it.
  const decided = factPack.sample_sizes.total_decided ?? 0;
  if (factPack.kpis.offer_accept_rate !== null && decided >= MIN_DENOM_FOR_PASS_RATE) {
    // Graded on the raw rate, as Quality grades it; printed so a rate under
    // the line never reads as on it (79.6% is "79%", not "80%").
    const rate = acceptRatePoints(factPack.kpis.offer_accept_rate);
    const healthyPts = Math.round(QUALITY_TARGETS.acceptHealthy * 100);
    const accepted = factPack.sample_sizes.total_accepted;
    const declined = factPack.sample_sizes.total_declined ?? 0;
    const pending = factPack.sample_sizes.total_pending ?? 0;
    const closed = factPack.sample_sizes.total_closed ?? 0;
    const belowTarget = factPack.kpis.offer_accept_rate < QUALITY_TARGETS.acceptHealthy;
    const outside = [
      pending > 0 ? `${pending} still pending` : null,
      closed > 0 ? `${closed} closed without a decision` : null,
    ].filter(Boolean).join(' and ');
    insights.push({
      id: 'det_accept',
      title: 'Offers accepted',
      severity: belowTarget ? 'P1' : 'P2',
      claim: `${rate}% of decided offers extended in range were accepted (${accepted} of ${decided}), against the ${healthyPts}% target${outside ? `; ${outside} are not in the rate` : ''}.`,
      why_now: belowTarget
        ? `${declined} of ${decided} decided offers were declined: recruiting effort lost at the last step.`
        : `At or above the ${healthyPts}% target.`,
      recommended_actions: belowTarget
        ? ['Review declined offer reasons', 'Speed up offer-to-start timeline', 'Benchmark compensation']
        : ['Continue strong candidate engagement', 'Document successful practices'],
      citations: ['kpis.offer_accept_rate', 'sample_sizes.total_decided'],
      deep_link_params: { metric_key: 'kpis.offer_accept_rate', sample_size: decided }
    });
  }

  // Insight 3: Decay analysis if available
  if (factPack.candidate_decay.available && factPack.kpis.decay_start_day !== null) {
    insights.push({
      id: 'det_decay',
      title: 'Candidate interest decay',
      severity: 'P1',
      // Day 0 means the first bucket is already below the peak: "after day 0"
      // and "within 0 days" read as a bug, so that case is said in words.
      claim: factPack.kpis.decay_start_day === 0
        ? 'Offer acceptance is below its peak from the first days in process.'
        : `Candidate interest begins declining after day ${factPack.kpis.decay_start_day} in process.`,
      why_now: 'Candidates in process too long are less likely to accept offers.',
      recommended_actions: [
        factPack.kpis.decay_start_day === 0
          ? 'Extend offers as early in the process as you can'
          : `Target offers within ${factPack.kpis.decay_start_day} days`,
        'Prioritize candidates furthest along in process',
        'Remove unnecessary interview stages'
      ],
      citations: ['kpis.decay_start_day', 'candidate_decay.available'],
      deep_link_params: { metric_key: 'kpis.decay_start_day', sample_size: factPack.sample_sizes.decay_offers ?? 0 }
    });
  }

  // Insight 4: Cohort comparison if available
  if (factPack.cohort_comparison.available && factPack.cohort_comparison.fast_hires && factPack.cohort_comparison.slow_hires) {
    const ttfGap = Math.round(
      factPack.cohort_comparison.slow_hires.avg_ttf - factPack.cohort_comparison.fast_hires.avg_ttf
    );
    const cohortSampleSize = factPack.cohort_comparison.fast_hires.count + factPack.cohort_comparison.slow_hires.count;
    insights.push({
      id: 'det_cohort',
      title: 'Fast vs slow hire gap',
      severity: 'P2',
      claim: `${ttfGap} day gap in time to hire between the fastest 25% of reqs (${Math.round(factPack.cohort_comparison.fast_hires.avg_ttf)}d from application to hire) and the slowest 25% (${Math.round(factPack.cohort_comparison.slow_hires.avg_ttf)}d).`,
      why_now: 'Understanding fast hire patterns can improve overall velocity.',
      recommended_actions: [
        'Review factors table for high-impact differences',
        'Replicate fast hire practices',
        'Investigate slow hire bottlenecks'
      ],
      citations: ['cohort_comparison.fast_hires', 'cohort_comparison.slow_hires'],
      deep_link_params: { metric_key: 'cohort_comparison.factors', sample_size: cohortSampleSize }
    });
  }

  // Insight 5: Zombie reqs if any. The count is reqHealthService's, over the
  // open reqs in the master filters, and the list behind it is complete.
  const zombieCount = factPack.contributing_reqs.zombie_req_count ?? factPack.contributing_reqs.zombie_req_ids.length;
  if (zombieCount > 0) {
    const openCount = factPack.contributing_reqs.open_req_count;
    insights.push({
      id: 'det_zombie',
      title: 'Zombie requisitions',
      severity: 'P1',
      claim: `${zombieCount} ${zombieCount === 1 ? 'open req has' : 'open reqs have'} had no candidate activity for ${DEFAULT_HYGIENE_SETTINGS.zombieThresholdDays}+ days${openCount ? ` (of ${openCount} open)` : ''}.`,
      why_now: 'Zombie reqs waste resources and distort metrics.',
      recommended_actions: [
        'Review each zombie req for viability',
        'Close or reassign stale reqs',
        'Engage HMs on priority'
      ],
      citations: ['contributing_reqs.zombie_req_ids'],
      deep_link_params: {
        insight_type: 'zombie_reqs',
        filter: { req_ids: factPack.contributing_reqs.zombie_req_ids },
        sample_size: zombieCount
      }
    });
  }

  // Insight 6: Stage timing unavailable
  if (!factPack.stage_timing.can_show_duration) {
    insights.push({
      id: 'det_stage',
      title: 'Stage timing not available',
      severity: 'P2',
      claim: `Stage duration analysis is unavailable: ${factPack.stage_timing.reason}`,
      why_now: 'Stage-level bottleneck detection requires snapshot data.',
      recommended_actions: [
        'Import daily ATS snapshots to unlock stage timing',
        'Enable stage change event tracking'
      ],
      citations: ['stage_timing.capability', 'stage_timing.reason'],
      deep_link_params: { metric_key: 'stage_timing' }
    });
  }

  // Limit to 7 insights max
  return {
    insights: insights.slice(0, 7),
    generated_at: new Date().toISOString()
  };
}

// ===== DRAFT MESSAGE =====

/**
 * Generate a draft message for an action owner using AI
 */
export async function generateDraftMessage(
  insight: AICopilotInsight,
  recipientRole: 'Hiring Manager' | 'Recruiter' | 'TA Ops',
  channel: 'slack' | 'email',
  aiConfig: AiProviderConfig
): Promise<DraftMessage> {
  const systemPrompt = `You are drafting a professional ${channel} message to a ${recipientRole}.
${AI_WRITING_GUIDELINES}
Keep it brief, actionable, and friendly. Do NOT include any candidate names or PII.
Focus on the action needed, not the analysis.`;

  const userPrompt = `Draft a ${channel} message about this insight:

Title: ${insight.title}
Issue: ${insight.claim}
Urgency: ${insight.why_now}
Suggested Actions: ${insight.recommended_actions.join(', ')}

Keep it under 100 words for Slack, 150 for email.`;

  try {
    // Defensive scrub — the insight object was cleaned earlier but the
    // concatenated string prompt could still surface emails/phones
    // embedded in claim/why_now/recommended_actions free-form text.
    const response = await sendAiRequest(
      aiConfig,
      [{ role: 'user', content: scrubForAI(userPrompt) }],
      { systemPrompt, taskType: 'velocity_copilot_draft' }
    );

    return {
      channel,
      recipient_role: recipientRole,
      subject: channel === 'email' ? `Action needed: ${insight.title}` : undefined,
      body: response.error || !response.content ? `[Draft generation failed] ${insight.claim}` : response.content,
      insight_context: `${insight.title}: ${insight.claim}`
    };
  } catch (error) {
    return {
      channel,
      recipient_role: recipientRole,
      subject: channel === 'email' ? `Action needed: ${insight.title}` : undefined,
      body: `[Draft generation failed] ${insight.claim}`,
      insight_context: `${insight.title}: ${insight.claim}`
    };
  }
}

/**
 * Generate a deterministic draft message (no AI)
 */
export function generateDeterministicDraftMessage(
  insight: AICopilotInsight,
  recipientRole: 'Hiring Manager' | 'Recruiter' | 'TA Ops',
  channel: 'slack' | 'email'
): DraftMessage {
  const actions = insight.recommended_actions.slice(0, 2).join(' and ');

  const body = channel === 'slack'
    ? `Hi! Quick note on ${insight.title.toLowerCase()}: ${insight.claim} Could you ${actions}? Thanks!`
    : `Hi,\n\nI wanted to flag something for your attention regarding ${insight.title.toLowerCase()}.\n\n${insight.claim} ${insight.why_now}\n\nSuggested next steps:\n${insight.recommended_actions.map(a => `• ${a}`).join('\n')}\n\nLet me know if you have questions.\n\nThanks!`;

  return {
    channel,
    recipient_role: recipientRole,
    subject: channel === 'email' ? `Action needed: ${insight.title}` : undefined,
    body,
    insight_context: `${insight.title}: ${insight.claim}`
  };
}
