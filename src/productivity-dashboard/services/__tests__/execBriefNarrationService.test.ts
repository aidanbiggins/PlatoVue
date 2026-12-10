/**
 * Exec Brief Narration Service Tests
 *
 * Tests AI output validation: constraint checks and number verification.
 * Focuses on validateAIOutput (exported).
 */

import { ExecBriefAIInput, ExecBriefAIOutput } from '../../types/execReportTypes';

// CRA resetMocks: true — use explicit factories, re-establish in beforeEach
jest.mock('../aiService', () => ({ sendAiRequest: jest.fn() }));
jest.mock('../aiPiiGateway', () => ({ scrubForAI: jest.fn((x) => x) }));
jest.mock('../execReportService', () => ({
  getValidCitationKeys: jest.fn(() => ['meta.confidence']),
}));
jest.mock('../askFactPackService', () => ({
  redactReqTitle: jest.fn((t) => t),
}));

// ===== FIXTURES =====

function buildAIInput(overrides: Partial<ExecBriefAIInput> = {}): ExecBriefAIInput {
  return {
    fact_pack: buildMinimalFactPack(),
    valid_citation_keys: ['meta.confidence', 'on_track.verdict'],
    constraints: {
      reading_level: '5th_grade',
      max_headline_words: 10,
      max_summary_sentences: 3,
      max_asks: 3,
      max_caveats: 2,
    },
    ...overrides,
  } as ExecBriefAIInput;
}

function buildMinimalFactPack(): any {
  return {
    on_track: {
      verdict: 'At Risk',
      verdict_reason: 'TTF above target',
      kpis: [
        { label: 'TTF', value: 42, unit: ' days', status: 'warning', target: 35 },
        { label: 'Offer Accept', value: 0.85, unit: '%', status: 'healthy', target: 0.9 },
      ],
    },
    attention: {
      p0_count: 3,
      p1_count: 7,
      stale_count: 2,
      items: [
        { priority: 'P0', title: 'Senior Engineer', candidate_count: 4, stale: false },
      ],
    },
    risk: {
      total_at_risk: 12,
      items: [
        { req_title: 'Staff Engineer', failure_mode_label: 'Stalled', days_open: 95 },
      ],
    },
    changes: {
      deltas: [
        { magnitude: '+3' },
        { magnitude: '-2%' },
      ],
    },
    bottleneck: {
      diagnosis: 'HM screen bottleneck',
      recommendation: 'Add more HM interview slots',
    },
    whatif: {},
    meta: {
      computed_at: new Date(),
      confidence: 'HIGH',
      blocked_sections: [],
    },
    export_meta: {
      org_name: 'Test Org',
      org_id: 'test_org',
      data_window: {
        start_date: '2026-01-20',
        end_date: '2026-02-20',
        days: 31,
      },
      sample_sizes: {
        total_reqs: 50,
        total_candidates: 400,
        total_hires: 15,
        total_offers: 20,
      },
      blocked_sections: [],
      limited_sections: [],
      generated_at: '2026-02-20T12:00:00Z',
      format_version: '1.0' as const,
    },
  };
}

function validOutput(): ExecBriefAIOutput {
  return {
    headline: 'Recruiting pipeline at risk from TTF delays',
    executive_summary:
      'Time to fill has risen to 42 days, above the 35 day target. There are 12 at-risk requisitions requiring attention.',
    asks: ['Should we add HM interview slots?'],
    caveats: ['Data covers 31 days only.'],
  };
}

// ===== TEST SUITES =====

describe('ExecBriefNarrationService', () => {
  // -----------------------------------------------
  // validateAIOutput (exported)
  // -----------------------------------------------
  describe('validateAIOutput', () => {
    it('passes for valid output within constraints', () => {
      const { validateAIOutput } = require('../execBriefNarrationService');

      const result = validateAIOutput(validOutput(), buildAIInput());
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('rejects headline exceeding max words', () => {
      const { validateAIOutput } = require('../execBriefNarrationService');

      const output = {
        ...validOutput(),
        headline: 'This is a very long headline that exceeds the ten word maximum limit by a lot',
      };

      const result = validateAIOutput(output, buildAIInput());
      expect(result.valid).toBe(false);
      expect(result.errors.some((e: string) => e.includes('Headline exceeds'))).toBe(true);
    });

    it('rejects summary exceeding max sentences', () => {
      const { validateAIOutput } = require('../execBriefNarrationService');

      const output = {
        ...validOutput(),
        executive_summary:
          'First sentence. Second sentence. Third sentence. Fourth sentence is too many.',
      };

      const result = validateAIOutput(output, buildAIInput());
      expect(result.valid).toBe(false);
      expect(result.errors.some((e: string) => e.includes('Summary exceeds'))).toBe(true);
    });

    it('rejects output with invented numbers', () => {
      const { validateAIOutput } = require('../execBriefNarrationService');
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation();

      const output = {
        ...validOutput(),
        executive_summary: 'There are 999 critical issues requiring immediate action.',
      };

      const result = validateAIOutput(output, buildAIInput());
      // Number issues are advisory — should not block validation
      expect(result.valid).toBe(false);
      expect(result.errors.some(e => e.includes('999'))).toBe(true);
      expect(warnSpy).toHaveBeenCalledWith(
        '[ExecBriefNarration] Unverified numbers:',
        expect.arrayContaining([expect.stringContaining('999')])
      );

      warnSpy.mockRestore();
    });

    it('should not reject date components from data window references', () => {
      const { validateAIOutput } = require('../execBriefNarrationService');

      // AI writes "As of February 20, 2026" — 20 and 2026 are date components, not metrics
      const output = {
        ...validOutput(),
        headline: 'Recruiting at risk as of February 2026',
        executive_summary:
          'As of February 20, 2026, recruiting is at risk with 12 at-risk requisitions.',
      };

      const result = validateAIOutput(output, buildAIInput());
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should not reject ISO date format references', () => {
      const { validateAIOutput } = require('../execBriefNarrationService');

      // AI references the data window dates: "2026-01-20 to 2026-02-20"
      const output = {
        ...validOutput(),
        executive_summary:
          'For the period 2026-01-20 to 2026-02-20, there are 12 at-risk reqs.',
      };

      const result = validateAIOutput(output, buildAIInput());
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should not reject year references in headline', () => {
      const { validateAIOutput } = require('../execBriefNarrationService');

      const output = {
        ...validOutput(),
        headline: 'Q1 2026 recruiting pipeline at risk',
      };

      const result = validateAIOutput(output, buildAIInput());
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should not reject AI-computed KPI gap (value minus target)', () => {
      const { validateAIOutput } = require('../execBriefNarrationService');

      // Accept rate 72% vs 80% target → AI says "8 percentage points below"
      const pack = buildMinimalFactPack();
      pack.on_track.kpis = [
        { label: 'Accept Rate', value: 0.72, unit: '%', status: 'warning', target: 0.80 },
        { label: 'Open Reqs', value: 42, unit: ' reqs', status: 'red', target: 0 },
      ];

      const output = {
        ...validOutput(),
        executive_summary:
          'Accept rate is 72%, which is 8 percentage points below the 80% target.',
      };

      const input = buildAIInput({ fact_pack: pack });
      const result = validateAIOutput(output, input);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should not reject by_failure_mode count values', () => {
      const { validateAIOutput } = require('../execBriefNarrationService');

      const pack = buildMinimalFactPack();
      pack.risk.by_failure_mode = { Stalled: 8, 'Pipeline Thin': 4 };

      const output = {
        ...validOutput(),
        executive_summary:
          'There are 8 stalled requisitions and 12 total at-risk reqs.',
      };

      const input = buildAIInput({ fact_pack: pack });
      const result = validateAIOutput(output, input);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should not reject p0+p1 total attention count', () => {
      const { validateAIOutput } = require('../execBriefNarrationService');

      // p0=3 + p1=7 = 10 total actions
      const output = {
        ...validOutput(),
        executive_summary:
          'There are 10 action items requiring attention, with 12 at-risk requisitions.',
      };

      const result = validateAIOutput(output, buildAIInput());
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should not count dotted citation paths as sentence breaks', () => {
      const { validateAIOutput } = require('../execBriefNarrationService');

      // AI embeds citation keys like (on_track.verdict_reason) —
      // the dots in dotted paths are NOT sentence breaks
      const output = {
        ...validOutput(),
        executive_summary:
          'Recruiting is at risk due to accept rate and open reqs (on_track.verdict_reason). Median TTF is 42 days and there are 12 at-risk requisitions (on_track.kpis.median_ttf, risk.total_at_risk).',
      };

      const result = validateAIOutput(output, buildAIInput());
      // Should be 2 sentences, not 6+
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('should not reject KPI numerator and denominator values', () => {
      const { validateAIOutput } = require('../execBriefNarrationService');

      const pack = buildMinimalFactPack();
      pack.on_track.kpis = [
        { label: 'Accept Rate', value: 0.72, unit: '%', status: 'warning', target: 0.80, numerator: 69, denominator: 96 },
      ];

      const output = {
        ...validOutput(),
        executive_summary:
          'Of 96 offers extended, 69 were accepted for a 72% accept rate.',
      };

      const input = buildAIInput({ fact_pack: pack });
      const result = validateAIOutput(output, input);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });
  });
});

describe('the prompt\'s own timeframes are not inventions', () => {
  it('lets "within 30 days" and "<7 days" through, and still rejects an invented count', () => {
    const { validateAIOutput } = require('../execBriefNarrationService');
    const obeying = { ...validOutput(), executive_summary: 'Decide within 30 days. The P0 items need an answer in the next 7 days. TTF is 42 days.' };
    expect(validateAIOutput(obeying, buildAIInput()).valid).toBe(true);
    const inventing = { ...validOutput(), executive_summary: 'There are 30 open reqs. TTF is 42 days.' };
    const result = validateAIOutput(inventing, buildAIInput());
    expect(result.valid).toBe(false);
    expect(result.unverifiedNumbers).toEqual([30]);
  });
});

describe('generateExecBriefNarration says why the deterministic brief stands', () => {
  // CRA resets every mock before each test; the module factories above lose
  // their implementations, so they are re-established here.
  beforeEach(() => {
    (require('../execReportService').getValidCitationKeys as jest.Mock).mockReturnValue(['meta.confidence']);
    (require('../aiPiiGateway').scrubForAI as jest.Mock).mockImplementation((x: unknown) => x);
    (require('../askFactPackService').redactReqTitle as jest.Mock).mockImplementation((t: string) => t);
  });
  const ai = () => require('../aiService').sendAiRequest as jest.Mock;
  const config = { provider: 'openai', apiKey: 'k', model: 'gpt-5' } as any;
  const reply = (content: string, extra: Record<string, unknown> = {}) => ({ request_id: 'r', provider: 'openai', model: 'gpt-5', content, usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }, latency_ms: 1, finish_reason: 'stop', ...extra });

  it('names a provider error, not a validation failure', async () => {
    ai().mockResolvedValue(reply('', { finish_reason: 'error', error: { code: 'invalid_api_key', message: 'Incorrect API key provided', retryable: false } }));
    const { generateExecBriefNarration } = require('../execBriefNarrationService');
    const result = await generateExecBriefNarration(buildMinimalFactPack(), config);
    expect(result.narration).toBeNull();
    expect(result.reason).toBe('The model call failed: Incorrect API key provided');
  });

  it('names an empty reply, and a reply cut off by the token limit', async () => {
    const { generateExecBriefNarration } = require('../execBriefNarrationService');
    ai().mockResolvedValueOnce(reply(''));
    expect((await generateExecBriefNarration(buildMinimalFactPack(), config)).reason).toBe('The model returned no text');
    ai().mockResolvedValueOnce(reply('', { finish_reason: 'max_tokens' }));
    expect((await generateExecBriefNarration(buildMinimalFactPack(), config)).reason).toMatch(/ran out of room/);
  });

  it('names a reply that is not the expected JSON', async () => {
    ai().mockResolvedValue(reply('Here is your brief: recruiting is fine.'));
    const { generateExecBriefNarration } = require('../execBriefNarrationService');
    expect((await generateExecBriefNarration(buildMinimalFactPack(), config)).reason).toBe('The reply was not the JSON the brief expects');
  });

  it('names the numbers a rejected draft invented', async () => {
    ai().mockResolvedValue(reply(JSON.stringify({ headline: 'Pipeline steady', executive_summary: 'There are 30 open reqs and 12 at-risk reqs.', asks: [], caveats: [] })));
    const { generateExecBriefNarration } = require('../execBriefNarrationService');
    expect((await generateExecBriefNarration(buildMinimalFactPack(), config)).reason).toBe('Draft rejected: the draft used numbers the data does not hold (30)');
  });

  it('returns the narration when the draft checks out', async () => {
    ai().mockResolvedValue(reply(JSON.stringify(validOutput())));
    const { generateExecBriefNarration } = require('../execBriefNarrationService');
    const result = await generateExecBriefNarration(buildMinimalFactPack(), config);
    expect(result.reason).toBeNull();
    expect(result.narration).toMatchObject({ validated: true, generated_by: 'openai', headline: validOutput().headline });
  });
});
