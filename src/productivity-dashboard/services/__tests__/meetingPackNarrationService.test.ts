/**
 * Meeting Pack Narration Service Tests
 *
 * Tests AI narration generation, JSON parsing, and strict validation
 * (sentence limits, risk count, number verification).
 */

import { RebalanceDecision } from '../../types/rebalanceDecisionTypes';

// CRA resetMocks: true — use explicit factories, re-establish in beforeEach
jest.mock('../aiService', () => ({ sendAiRequest: jest.fn() }));
jest.mock('../aiPiiGateway', () => ({ scrubForAI: jest.fn((x) => x) }));

// ===== FIXTURES =====

function mockAiConfig() {
  return {
    provider: 'openai' as const,
    model: 'gpt-4',
    apiKey: 'test-key-123',
    redactPii: true,
    temperature: 0.3,
    maxTokens: 1024,
    aiEnabled: true,
  };
}

function makeDecision(
  overrides: Partial<RebalanceDecision> = {}
): RebalanceDecision {
  return {
    decision_id: `dec-${Math.random().toString(36).slice(2, 8)}`,
    week_key: '2026-W08',
    recommendation: {
      reqId: 'req-100',
      reqTitle: 'Senior Engineer',
      fromRecruiterId: 'rec-A',
      fromRecruiterName: 'Recruiter Alpha',
      fromUtilization: 1.2,
      toRecruiterId: 'rec-B',
      toRecruiterName: 'Recruiter Beta',
      toUtilization: 0.6,
      rationale: 'Rebalance overloaded recruiter',
      demandImpact: 8,
      rank: 1,
    },
    status: 'ACCEPTED',
    reason: null,
    shown_at: '2026-02-18T10:00:00Z',
    decided_at: '2026-02-18T11:00:00Z',
    projected_utilizations: {
      from_recruiter_util_after: 0.9,
      to_recruiter_util_after: 0.8,
    },
    owner: null,
    due_date: null,
    follow_through_status: null,
    follow_through_note: null,
    ...overrides,
  };
}

function makeDecisionSet(): RebalanceDecision[] {
  return [
    makeDecision({ status: 'ACCEPTED', recommendation: { ...makeDecision().recommendation, demandImpact: 8 } }),
    makeDecision({ status: 'ACCEPTED', recommendation: { ...makeDecision().recommendation, demandImpact: 4 } }),
    makeDecision({ status: 'REJECTED', reason: 'Not feasible now' }),
    makeDecision({ status: 'DEFERRED', reason: 'Wait for backfill' }),
    makeDecision({ status: 'PENDING' }),
  ];
}

const DEFAULT_CONTEXT = {
  teamUtilizationPct: 92,
  totalReqs: 47,
  overloadCount: 6,
  availableCount: 3,
};

function validAiJsonResponse(): string {
  return JSON.stringify({
    summary:
      'This week saw 5 rebalancing decisions with 2 accepted, yielding 12 hours of projected relief. The team remains at 92% utilization with 6 overloaded recruiters.',
    key_risks: [
      'With 6 overloaded recruiters, there is limited capacity to absorb additional requisitions.',
      'The 1 deferred decision delays relief for the affected team members.',
    ],
    recommendation:
      'Prioritize clearing the 1 pending decision and revisiting the deferred move to maximize relief this cycle.',
  });
}

// ===== TEST SUITES =====

describe('MeetingPackNarrationService', () => {
  let sendAiRequest: jest.Mock;

  beforeEach(() => {
    sendAiRequest = require('../aiService').sendAiRequest;
  });

  // -----------------------------------------------
  // generateMeetingPackNarration
  // -----------------------------------------------
  describe('generateMeetingPackNarration', () => {
    it('returns validated narration when AI returns valid JSON', async () => {
      const { generateMeetingPackNarration } = require('../meetingPackNarrationService');

      sendAiRequest.mockResolvedValue({ content: validAiJsonResponse() });

      const result = await generateMeetingPackNarration(
        makeDecisionSet(),
        '2026-W08',
        DEFAULT_CONTEXT,
        mockAiConfig()
      );

      expect(result).not.toBeNull();
      expect(result!.validated).toBe(true);
      expect(result!.generated_by).toBe('openai');
      expect(typeof result!.summary).toBe('string');
      expect(Array.isArray(result!.key_risks)).toBe(true);
      expect(result!.key_risks.length).toBeLessThanOrEqual(2);
      expect(typeof result!.recommendation).toBe('string');
    });

    it('returns null when AI returns empty content', async () => {
      const { generateMeetingPackNarration } = require('../meetingPackNarrationService');

      sendAiRequest.mockResolvedValue({ content: '' });

      const result = await generateMeetingPackNarration(
        makeDecisionSet(),
        '2026-W08',
        DEFAULT_CONTEXT,
        mockAiConfig()
      );

      expect(result).toBeNull();
    });

    it('returns null when AI returns unparseable JSON', async () => {
      const { generateMeetingPackNarration } = require('../meetingPackNarrationService');

      sendAiRequest.mockResolvedValue({
        content: 'Here is my analysis: [not valid json at all',
      });

      const result = await generateMeetingPackNarration(
        makeDecisionSet(),
        '2026-W08',
        DEFAULT_CONTEXT,
        mockAiConfig()
      );

      expect(result).toBeNull();
    });

    it('returns null when validation fails (too many sentences)', async () => {
      const { generateMeetingPackNarration } = require('../meetingPackNarrationService');

      // Summary has 5 sentences — exceeds max of 3
      const badResponse = JSON.stringify({
        summary:
          'First sentence about the decisions. Second sentence about the team. Third sentence about risk. Fourth sentence about trends. Fifth sentence about outlook.',
        key_risks: ['Risk A.'],
        recommendation: 'One recommendation sentence.',
      });

      sendAiRequest.mockResolvedValue({ content: badResponse });

      const result = await generateMeetingPackNarration(
        makeDecisionSet(),
        '2026-W08',
        DEFAULT_CONTEXT,
        mockAiConfig()
      );

      expect(result).toBeNull();
    });

    it('falls back when AI uses invented numbers', async () => {
      const { generateMeetingPackNarration } = require('../meetingPackNarrationService');
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation();

      // 999 does not appear in any input data — logged as advisory, not blocked
      const badResponse = JSON.stringify({
        summary: 'The team processed 999 rebalance decisions this week.',
        key_risks: ['Too many decisions.'],
        recommendation: 'Review the backlog.',
      });

      sendAiRequest.mockResolvedValue({ content: badResponse });

      const result = await generateMeetingPackNarration(
        makeDecisionSet(),
        '2026-W08',
        DEFAULT_CONTEXT,
        mockAiConfig()
      );

      // Invented numbers fail validation; the caller falls back to the deterministic pack.
      expect(result === null || result.validated === false).toBe(true);
      expect(warnSpy).toHaveBeenCalledWith(
        '[MeetingPackNarration] Unverified numbers:',
        expect.arrayContaining([expect.stringContaining('999')])
      );

      warnSpy.mockRestore();
    });
  });

  // -----------------------------------------------
  // validate (exported)
  // -----------------------------------------------
  describe('validate', () => {
    // The validate function takes (output, input) where:
    //   output = { summary, key_risks, recommendation }
    //   input  = NarrationInput (with decisions_summary, team_context, constraints)

    function buildInput(overrides: Record<string, any> = {}) {
      return {
        decisions_summary: {
          total: 5,
          accepted: 2,
          rejected: 1,
          deferred: 1,
          pending: 1,
          projected_relief_hrs: 12,
        },
        team_context: {
          team_utilization_pct: 92,
          total_reqs: 47,
          overload_count: 6,
          available_count: 3,
        },
        constraints: {
          max_summary_sentences: 3,
          max_risks: 2,
          max_recommendation_sentences: 1,
        },
        ...overrides,
      };
    }

    it('passes for valid output within constraints', () => {
      const { validate } = require('../meetingPackNarrationService');

      const output = {
        summary:
          'This week the team processed 5 decisions with 2 accepted. Projected relief is 12 hours per week.',
        key_risks: [
          'There are 6 overloaded recruiters with limited slack capacity.',
        ],
        recommendation:
          'Focus on clearing the 1 pending decision to unlock additional relief.',
      };

      const errors = validate(output, buildInput());
      expect(errors).toHaveLength(0);
    });

    it('rejects summary exceeding max sentences', () => {
      const { validate } = require('../meetingPackNarrationService');

      const output = {
        summary:
          'First about decisions. Second about impact. Third about trends. Fourth is too many.',
        key_risks: ['Risk.'],
        recommendation: 'One sentence.',
      };

      const errors = validate(output, buildInput());
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.some((e: string) => e.includes('Summary exceeds'))).toBe(true);
    });

    it('rejects too many risks', () => {
      const { validate } = require('../meetingPackNarrationService');

      const output = {
        summary: 'The team processed 5 decisions.',
        key_risks: ['Risk 1.', 'Risk 2.', 'Risk 3.'],
        recommendation: 'One recommendation.',
      };

      const errors = validate(output, buildInput());
      expect(errors.length).toBeGreaterThan(0);
      expect(errors.some((e: string) => e.includes('Too many risks'))).toBe(true);
    });

    it('rejects recommendation exceeding 1 sentence', () => {
      const { validate } = require('../meetingPackNarrationService');

      const output = {
        summary: 'The team made 5 decisions.',
        key_risks: ['Risk.'],
        recommendation:
          'First recommendation sentence. Second recommendation sentence.',
      };

      const errors = validate(output, buildInput());
      expect(errors.length).toBeGreaterThan(0);
      expect(
        errors.some((e: string) => e.includes('Recommendation exceeds'))
      ).toBe(true);
    });

    it('returns an error for invented numbers', () => {
      const { validate } = require('../meetingPackNarrationService');
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation();

      // 999 is not in the input data — advisory only, not a hard error
      const output = {
        summary: 'The team had 999 critical incidents this week.',
        key_risks: ['Risk.'],
        recommendation: 'Investigate immediately.',
      };

      const errors = validate(output, buildInput());
      expect(errors.some((e: string) => e.includes('999'))).toBe(true);
      expect(warnSpy).toHaveBeenCalledWith(
        '[MeetingPackNarration] Unverified numbers:',
        expect.arrayContaining([expect.stringContaining('999')])
      );

      warnSpy.mockRestore();
    });

    it('allows small common numbers (0-5)', () => {
      const { validate } = require('../meetingPackNarrationService');

      // Numbers 0-5 are always valid per collectValidNumbers
      const output = {
        summary:
          'Of the 5 decisions, 2 were accepted and 1 deferred.',
        key_risks: ['3 recruiters need attention.'],
        recommendation: 'Review all 1 pending decision.',
      };

      const errors = validate(output, buildInput());
      // All numbers (5, 2, 1, 3, 1) are either in input data or <= 5
      expect(errors).toHaveLength(0);
    });

    it('should not reject year and week numbers from week key references', () => {
      const { validate } = require('../meetingPackNarrationService');

      // AI references "2026-W08" — extractNumbers naively picks up 2026, 8, 2
      // Only 2 is in valid numbers (total=2 in input). 2026 and 8 are date artifacts.
      const output = {
        summary:
          'In 2026-W08, there are 2 rebalance decisions pending review.',
        key_risks: ['Capacity constraints remain unresolved.'],
        recommendation: 'Approve the 2 pending moves to relieve overload.',
      };

      const input = buildInput({
        decisions_summary: {
          total: 2,
          accepted: 0,
          rejected: 0,
          deferred: 0,
          pending: 2,
          projected_relief_hrs: 0,
        },
      });

      const errors = validate(output, input);
      expect(errors).toHaveLength(0);
    });

    it('should not reject standalone year numbers in AI prose', () => {
      const { validate } = require('../meetingPackNarrationService');

      // AI writes "As of 2026, the team..." — 2026 is a year, not a metric
      const output = {
        summary:
          'As of 2026, the team has processed 5 rebalancing decisions with 2 accepted.',
        key_risks: ['Overloaded recruiters may burn out.'],
        recommendation: 'Clear the 1 pending decision promptly.',
      };

      const errors = validate(output, buildInput());
      expect(errors).toHaveLength(0);
    });

    it('should not reject month-day numbers from date references', () => {
      const { validate } = require('../meetingPackNarrationService');

      // AI writes "As of February 20, 2026" — 20 and 2026 are date parts
      const output = {
        summary:
          'As of February 20, 2026, the team processed 5 decisions.',
        key_risks: ['Limited slack capacity.'],
        recommendation: 'Review the 1 pending decision.',
      };

      const errors = validate(output, buildInput());
      expect(errors).toHaveLength(0);
    });
  });
});
