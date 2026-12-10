import { RequisitionStatus, Requisition } from '../../types/entities';
import type { ReqStatusMapping, StatusMappingConfig } from '../../types/config';
import {
  extractAllStatusValues,
  autoSuggestStatusMappings,
  createStatusMappingConfig,
  validateStatusMappingCompleteness,
  normalizeStatus,
  reapplyStatusMappings,
  keywordNormalize,
} from '../statusNormalization';

// ===== HELPERS =====

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'R-001',
    req_title: 'Test Req',
    function: 'Engineering',
    job_family: 'Backend',
    level: 'IC3',
    location_type: 'Remote' as any,
    location_region: 'AMER' as any,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: null,
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'HM-1',
    recruiter_id: 'REC-1',
    business_unit: null,
    headcount_type: 'New' as any,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

// ===== extractAllStatusValues =====

describe('extractAllStatusValues', () => {
  it('returns unique raw_status values sorted alphabetically', () => {
    const reqs = [
      makeReq({ raw_status: 'Closed (Filled)' }),
      makeReq({ raw_status: 'Active' }),
      makeReq({ raw_status: 'Closed (Filled)' }),
      makeReq({ raw_status: 'Frozen' }),
    ];
    expect(extractAllStatusValues(reqs)).toEqual(['Active', 'Closed (Filled)', 'Frozen']);
  });

  it('excludes reqs without raw_status', () => {
    const reqs = [
      makeReq({ raw_status: undefined }),
      makeReq({ raw_status: 'Open' }),
    ];
    expect(extractAllStatusValues(reqs)).toEqual(['Open']);
  });

  it('returns empty array for empty input', () => {
    expect(extractAllStatusValues([])).toEqual([]);
  });
});

// ===== autoSuggestStatusMappings =====

describe('autoSuggestStatusMappings', () => {
  it('maps exact enum matches', () => {
    const result = autoSuggestStatusMappings(['Open', 'Closed', 'OnHold', 'Canceled']);
    expect(result).toEqual([
      { atsStatus: 'Open', canonicalStatus: RequisitionStatus.Open },
      { atsStatus: 'Closed', canonicalStatus: RequisitionStatus.Closed },
      { atsStatus: 'OnHold', canonicalStatus: RequisitionStatus.OnHold },
      { atsStatus: 'Canceled', canonicalStatus: RequisitionStatus.Canceled },
    ]);
  });

  it('maps closed-ish values', () => {
    const result = autoSuggestStatusMappings(['Closed (Filled)', 'Filled', 'Completed', 'Hired']);
    for (const m of result) {
      expect(m.canonicalStatus).toBe(RequisitionStatus.Closed);
    }
  });

  it('maps canceled-ish values before closed-ish (order matters)', () => {
    const result = autoSuggestStatusMappings(['Closed (Not Filled)', 'Cancelled', 'Withdrawn', 'Expired']);
    for (const m of result) {
      expect(m.canonicalStatus).toBe(RequisitionStatus.Canceled);
    }
  });

  it('maps on-hold-ish values', () => {
    const result = autoSuggestStatusMappings(['On Hold', 'Frozen', 'Paused', 'Suspended']);
    for (const m of result) {
      expect(m.canonicalStatus).toBe(RequisitionStatus.OnHold);
    }
  });

  it('maps open-ish values', () => {
    const result = autoSuggestStatusMappings(['Active', 'Recruiting', 'Posted', 'Draft']);
    for (const m of result) {
      expect(m.canonicalStatus).toBe(RequisitionStatus.Open);
    }
  });

  it('defaults truly unknown values to Open', () => {
    const result = autoSuggestStatusMappings(['xyzzy_nonsense']);
    expect(result[0].canonicalStatus).toBe(RequisitionStatus.Open);
  });

  it('returns one mapping per input value', () => {
    const input = ['Open', 'Closed', 'xyzzy'];
    const result = autoSuggestStatusMappings(input);
    expect(result).toHaveLength(3);
  });
});

// ===== createStatusMappingConfig =====

describe('createStatusMappingConfig', () => {
  it('identifies unmapped values', () => {
    const mappings: ReqStatusMapping[] = [
      { atsStatus: 'Open', canonicalStatus: RequisitionStatus.Open },
    ];
    const config = createStatusMappingConfig(mappings, ['Open', 'Weird Status']);
    expect(config.unmappedValues).toEqual(['Weird Status']);
    expect(config.isComplete).toBe(false);
  });

  it('marks complete when all values mapped', () => {
    const mappings: ReqStatusMapping[] = [
      { atsStatus: 'Open', canonicalStatus: RequisitionStatus.Open },
      { atsStatus: 'Closed', canonicalStatus: RequisitionStatus.Closed },
    ];
    const config = createStatusMappingConfig(mappings, ['Open', 'Closed']);
    expect(config.unmappedValues).toEqual([]);
    expect(config.isComplete).toBe(true);
  });
});

// ===== validateStatusMappingCompleteness =====

describe('validateStatusMappingCompleteness', () => {
  it('reports incomplete when values are unmapped', () => {
    const mappings: ReqStatusMapping[] = [
      { atsStatus: 'Open', canonicalStatus: RequisitionStatus.Open },
    ];
    const result = validateStatusMappingCompleteness(mappings, ['Open', 'Closed', 'Weird']);
    expect(result.isComplete).toBe(false);
    expect(result.unmappedCount).toBe(2);
  });

  it('reports complete when all mapped', () => {
    const mappings: ReqStatusMapping[] = [
      { atsStatus: 'Open', canonicalStatus: RequisitionStatus.Open },
      { atsStatus: 'Closed', canonicalStatus: RequisitionStatus.Closed },
    ];
    const result = validateStatusMappingCompleteness(mappings, ['Open', 'Closed']);
    expect(result.isComplete).toBe(true);
    expect(result.unmappedCount).toBe(0);
  });
});

// ===== normalizeStatus =====

describe('normalizeStatus', () => {
  it('returns Open for null/undefined/empty', () => {
    expect(normalizeStatus(null)).toBe(RequisitionStatus.Open);
    expect(normalizeStatus(undefined)).toBe(RequisitionStatus.Open);
    expect(normalizeStatus('')).toBe(RequisitionStatus.Open);
    expect(normalizeStatus('  ')).toBe(RequisitionStatus.Open);
  });

  it('uses config mapping when available (case insensitive)', () => {
    const config: StatusMappingConfig = {
      mappings: [
        { atsStatus: 'Weird Status', canonicalStatus: RequisitionStatus.Canceled },
      ],
      unmappedValues: [],
      isComplete: true,
    };
    expect(normalizeStatus('weird status', config)).toBe(RequisitionStatus.Canceled);
    expect(normalizeStatus('WEIRD STATUS', config)).toBe(RequisitionStatus.Canceled);
  });

  it('falls back to keyword heuristic when not in config', () => {
    const config: StatusMappingConfig = {
      mappings: [],
      unmappedValues: ['Frozen'],
      isComplete: false,
    };
    expect(normalizeStatus('Frozen', config)).toBe(RequisitionStatus.OnHold);
  });

  it('falls back to keyword heuristic when config is undefined', () => {
    expect(normalizeStatus('Frozen')).toBe(RequisitionStatus.OnHold);
  });

  it('config takes priority over keyword heuristic', () => {
    const config: StatusMappingConfig = {
      mappings: [
        { atsStatus: 'Frozen', canonicalStatus: RequisitionStatus.Canceled },
      ],
      unmappedValues: [],
      isComplete: true,
    };
    // keyword would say OnHold, but config overrides
    expect(normalizeStatus('Frozen', config)).toBe(RequisitionStatus.Canceled);
  });
});

// ===== reapplyStatusMappings =====

describe('reapplyStatusMappings', () => {
  it('re-normalizes reqs using new config', () => {
    const reqs = [
      makeReq({ req_id: 'R-1', raw_status: 'Weird', status: RequisitionStatus.Open }),
      makeReq({ req_id: 'R-2', raw_status: 'Frozen', status: RequisitionStatus.Open }),
    ];
    const config: StatusMappingConfig = {
      mappings: [
        { atsStatus: 'Weird', canonicalStatus: RequisitionStatus.Canceled },
        { atsStatus: 'Frozen', canonicalStatus: RequisitionStatus.OnHold },
      ],
      unmappedValues: [],
      isComplete: true,
    };
    const result = reapplyStatusMappings(reqs, config);
    expect(result[0].status).toBe(RequisitionStatus.Canceled);
    expect(result[1].status).toBe(RequisitionStatus.OnHold);
  });

  it('preserves reqs without raw_status', () => {
    const reqs = [
      makeReq({ req_id: 'R-1', raw_status: undefined, status: RequisitionStatus.Closed }),
    ];
    const config: StatusMappingConfig = {
      mappings: [],
      unmappedValues: [],
      isComplete: true,
    };
    const result = reapplyStatusMappings(reqs, config);
    expect(result[0].status).toBe(RequisitionStatus.Closed);
  });

  it('returns new array (immutable)', () => {
    const reqs = [makeReq({ raw_status: 'Open' })];
    const config: StatusMappingConfig = {
      mappings: [{ atsStatus: 'Open', canonicalStatus: RequisitionStatus.Open }],
      unmappedValues: [],
      isComplete: true,
    };
    const result = reapplyStatusMappings(reqs, config);
    expect(result).not.toBe(reqs);
    expect(result[0]).not.toBe(reqs[0]);
  });
});

// ===== keywordNormalize =====

describe('keywordNormalize', () => {
  const cases: [string, RequisitionStatus][] = [
    // Exact enum matches
    ['Open', RequisitionStatus.Open],
    ['Closed', RequisitionStatus.Closed],
    ['OnHold', RequisitionStatus.OnHold],
    ['Canceled', RequisitionStatus.Canceled],

    // Canceled-ish (must be checked before closed)
    ['Closed (Not Filled)', RequisitionStatus.Canceled],
    ['Not Approved', RequisitionStatus.Canceled],
    ['Cancelled', RequisitionStatus.Canceled],
    ['Withdrawn', RequisitionStatus.Canceled],
    ['Expired', RequisitionStatus.Canceled],
    ['Rejected', RequisitionStatus.Canceled],

    // Closed-ish
    ['Closed (Filled)', RequisitionStatus.Closed],
    ['Filled', RequisitionStatus.Closed],
    ['Completed', RequisitionStatus.Closed],
    ['Hired', RequisitionStatus.Closed],

    // OnHold-ish
    ['On Hold', RequisitionStatus.OnHold],
    ['Frozen', RequisitionStatus.OnHold],
    ['Paused', RequisitionStatus.OnHold],
    ['Suspended', RequisitionStatus.OnHold],

    // Open-ish
    ['Active', RequisitionStatus.Open],
    ['Recruiting', RequisitionStatus.Open],
    ['Published', RequisitionStatus.Open],
    ['Posted', RequisitionStatus.Open],
    ['Draft', RequisitionStatus.Open],
    ['In Progress', RequisitionStatus.Open],

    // Empty → Open
    ['', RequisitionStatus.Open],
    ['  ', RequisitionStatus.Open],
  ];

  it.each(cases)('"%s" → %s', (input, expected) => {
    expect(keywordNormalize(input)).toBe(expected);
  });

  it('defaults truly unknown to Open with console.warn', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation();
    expect(keywordNormalize('xyzzy_nonsense_123')).toBe(RequisitionStatus.Open);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('xyzzy_nonsense_123')
    );
    warnSpy.mockRestore();
  });
});
