// Velocity Analysis Types
// For analyzing factors that contribute to fast, successful hires

// ===== DECAY ANALYSIS =====

export interface DecayDataPoint {
  bucket: string;           // e.g., "0-14 days", "15-30 days"
  minDays: number;
  maxDays: number;
  count: number;            // sample size
  rate: number;             // acceptance rate or fill rate (0-1)
  cumulativeRate: number;   // cumulative rate up to this bucket
  /**
   * Candidate decay: the decided offers in this bucket (`count`, accepted or
   * declined — the accept rate's own denominator), and the accepted ones
   * among them.
   */
  candidateIds?: string[];
  acceptedCandidateIds?: string[];
  /** Req decay: the requisitions in this bucket (`count`), and the filled ones among them. */
  reqIds?: string[];
  filledReqIds?: string[];
}

/**
 * Offers extended in the window on the candidates the master filters keep —
 * the Offers page's population — each settled by offerOutcomeOf.
 */
export interface CandidateDecayAnalysis {
  dataPoints: DecayDataPoint[];
  medianDaysToDecision: number | null;
  /** accepted / (accepted + declined), the Offers page's accept rate. null while nothing is decided. */
  overallAcceptanceRate: number | null;
  totalOffers: number;
  totalAccepted: number;
  /** The candidate said no, or has a withdrawal date on or after the offer (offerOutcomeOf). */
  totalDeclined: number;
  /** Still waiting on the candidate: in neither half of the rate. */
  totalPending: number;
  /** The application closed with the offer out and no dated decision: in neither half of the rate. */
  totalClosed: number;
  /**
   * Decided offers with a measurable time in process (an application or
   * first-contact date on or before the offer): the sample the buckets, the
   * decay rate and the decay start are taken over.
   */
  decaySampleSize: number;
  // Decay rate: how much acceptance drops per day after a threshold
  decayRatePerDay: number | null;
  decayStartDay: number | null;  // day at which decay becomes significant
  /** The rows behind `totalOffers` and each outcome count. */
  offerCandidateIds: string[];
  acceptedCandidateIds: string[];
  declinedCandidateIds: string[];
  pendingCandidateIds: string[];
  closedCandidateIds: string[];
}

export interface ReqDecayAnalysis {
  dataPoints: DecayDataPoint[];
  medianDaysToFill: number | null;
  overallFillRate: number;
  totalReqs: number;
  totalFilled: number;
  // Decay rate: how much fill probability drops per day
  decayRatePerDay: number | null;
  decayStartDay: number | null;
  /** The rows behind `totalReqs` and `totalFilled`. */
  reqIds: string[];
  filledReqIds: string[];
  /** The hires behind `medianDaysToFill`: hired in the window, on a req with an open date. */
  ttfCandidateIds: string[];
  /** Every hire dated in the window on a req in scope; those not in `ttfCandidateIds` had no open date on or before the hire. */
  ttfHiresInRange?: number;
}

// ===== SUCCESS FACTOR ANALYSIS =====

export interface SuccessFactorComparison {
  factor: string;
  fastHiresValue: number | string;
  slowHiresValue: number | string;
  delta: number | string;
  unit: string;
  impactLevel: 'high' | 'medium' | 'low';
  /** How much of each cohort the value was measured on, when that is not all of it (e.g. "15 of 27 hires with interview records"). */
  fastCoverage?: string;
  slowCoverage?: string;
}

export interface CohortComparison {
  fastHires: HireCohortStats;
  slowHires: HireCohortStats;
  allHires: HireCohortStats;
  factors: SuccessFactorComparison[];
}

export interface HireCohortStats {
  /** Requisitions in the cohort (not hires: `hiredCandidateIds` holds those). */
  count: number;
  /** The requisitions in the cohort (`count`), and the hires on them inside the window. */
  reqIds: string[];
  hiredCandidateIds: string[];
  /**
   * Mean / median days from application to hire (time to hire, fillClock's
   * timeToHireDays), taken per req from its fastest hire. The field names
   * predate the relabel; the values are not time to fill.
   */
  avgTimeToFill: number;
  medianTimeToFill: number;
  /** Mean hours from interview to HM feedback. null when no pair was observed — never 0. */
  avgHMLatency: number | null;
  referralPercent: number;
  avgPipelineDepth: number;
  /**
   * Held interviews (the calendar's rule: completed, or booked with a
   * scorecard filed against it) per hire, over the hires that have at least
   * one interview record. null when none has one — never 0.
   */
  avgInterviewsPerHire: number | null;
  /** The hires `avgInterviewsPerHire` was taken over: those with at least one interview record. */
  hiresWithInterviewRecords: number;
  avgSubmittalsPerHire: number;
}

// ===== VELOCITY METRICS (Combined) =====

export interface VelocityMetrics {
  candidateDecay: CandidateDecayAnalysis;
  reqDecay: ReqDecayAnalysis;
  cohortComparison: CohortComparison | null;
  /**
   * The hires the fast-vs-slow gate counts: hired in the window on an
   * in-scope req, with an application date. `cohortComparison` is null while
   * this is under MIN_HIRES_FOR_FAST_VS_SLOW. Hires, never the cohorts'
   * requisitions.
   */
  cohortSampleHires: number;
  // Key insights derived from the data
  insights: VelocityInsight[];
}

export interface VelocityInsight {
  type: 'warning' | 'success' | 'info';
  title: string;
  description: string;
  metric?: string;
  action?: string;
  /** Evidence string showing metric + value for transparency */
  evidence?: string;
  /** Sample size this insight is based on */
  sampleSize?: number;
  /** Optional link target for drilling down */
  linkTarget?: { tab: string; filter?: Record<string, unknown> };
  /** So what - why this matters (1 sentence) */
  soWhat?: string;
  /** Next step - recommended action (1 sentence) */
  nextStep?: string;
  /** Confidence level for this insight */
  confidence?: 'HIGH' | 'MED' | 'LOW' | 'INSUFFICIENT';
  /** Top contributing items for evidence drilldown */
  contributingItems?: Array<{
    id: string;
    title?: string;
    value?: string | number;
    type: string;  // e.g., 'req', 'candidate', 'zombie_req', 'decay_bucket', 'cohort_factor', etc.
  }>;
  /** Cohort filters used to generate this insight */
  cohortFilters?: Record<string, unknown>;
}

// ===== RECRUITER-SPECIFIC VELOCITY =====

export interface RecruiterVelocityProfile {
  recruiterId: string;
  recruiterName: string;
  avgTimeToFill: number;
  medianTimeToFill: number;
  fillRate: number;
  referralRate: number;
  hmPartnershipScores: HMPartnershipScore[];
  velocityTrend: 'improving' | 'stable' | 'declining';
}

export interface HMPartnershipScore {
  hmId: string;
  hmName: string;
  calibrationRate: number;  // % of submittals that reach offer
  avgFeedbackLatency: number;
  reqsTogether: number;
  avgTimeToFill: number;
}
