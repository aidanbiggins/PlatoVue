import { calcStepPTRs, calcOverallPTR, FunnelMetricDef } from '../funnelPtrCalc';

/* ── helpers ────────────────────────────────────────────── */
const METRICS: FunnelMetricDef[] = [
  { key: 'applicants', label: 'Applicants', dataKey: 'applicants', color: '#aaa' },
  { key: 'screens',    label: 'Screens',    dataKey: 'screens',    color: '#bbb' },
  { key: 'hmReview',   label: 'HM Screen',  dataKey: 'submissions', color: '#ccc' },
  { key: 'onsites',    label: 'Onsites',    dataKey: 'onsites',    color: '#ddd' },
  { key: 'offers',     label: 'Offers',     dataKey: 'offers',     color: '#eee' },
  { key: 'hires',      label: 'Hires',      dataKey: 'hires',      color: '#fff' },
];

/** Subset helper — pick metrics by key */
const pick = (...keys: string[]) =>
  METRICS.filter(m => keys.includes(m.key));

/* ── calcStepPTRs ──────────────────────────────────────── */
describe('calcStepPTRs', () => {
  it('returns empty array for single metric', () => {
    expect(calcStepPTRs(pick('hires'), { hires: 10 })).toEqual([]);
  });

  it('calculates consecutive PTRs correctly', () => {
    const data = { onsites: 12, offers: 8, hires: 4 };
    const ptrs = calcStepPTRs(pick('onsites', 'offers', 'hires'), data);
    expect(ptrs).toHaveLength(2);
    expect(ptrs[0]).toMatchObject({ from: 'Onsites', to: 'Offers', rate: expect.closeTo(66.67, 0) });
    expect(ptrs[1]).toMatchObject({ from: 'Offers', to: 'Hires', rate: 50 });
  });

  it('returns 0 when both stages are 0', () => {
    const ptrs = calcStepPTRs(pick('screens', 'hmReview'), { screens: 0, submissions: 0 });
    expect(ptrs[0].rate).toBe(0);
  });

  it('returns null when from=0 but to>0', () => {
    const ptrs = calcStepPTRs(pick('screens', 'onsites'), { screens: 0, onsites: 12 });
    expect(ptrs[0].rate).toBeNull();
  });

  it('returns null when to>from (cohort-mismatch from weekly lag, e.g. May 3 with 5 offers / 21 hires)', () => {
    const data = { offers: 5, hires: 21 };
    const ptrs = calcStepPTRs(pick('offers', 'hires'), data);
    expect(ptrs[0].rate).toBeNull();
  });

  it('returns null, never 0, when a count is unknown (no interview records)', () => {
    const ptrs = calcStepPTRs(pick('applicants', 'screens', 'offers'), { applicants: 40, screens: null, offers: 2 });
    expect(ptrs.map(p => p.rate)).toEqual([null, null]);
    expect(calcOverallPTR(pick('screens', 'offers', 'hires'), { screens: null, offers: 2, hires: 1 })!.rate).toBeNull();
  });

  it('reports a real rate when to <= from in the same bucket', () => {
    const data = { offers: 10, hires: 8 };
    const ptrs = calcStepPTRs(pick('offers', 'hires'), data);
    expect(ptrs[0].rate).toBe(80);
  });
});

/* ── calcOverallPTR ────────────────────────────────────── */
describe('calcOverallPTR', () => {
  it('returns null for fewer than 3 stages', () => {
    expect(calcOverallPTR(pick('offers', 'hires'), { offers: 8, hires: 4 })).toBeNull();
  });

  it('standard case: first stage > 0', () => {
    const data = { applicants: 100, screens: 50, hires: 10 };
    const result = calcOverallPTR(pick('applicants', 'screens', 'hires'), data);
    expect(result).toMatchObject({ from: 'Applicants', to: 'Hires', rate: 10 });
  });

  it('always labels from first to last selected stage, even when first is 0', () => {
    const data = { screens: 0, submissions: 0, offers: 20, hires: 10 };
    const selected = pick('screens', 'hmReview', 'offers', 'hires');
    const result = calcOverallPTR(selected, data);
    expect(result).not.toBeNull();
    // Label must be end-to-end: Screens → Hires (not Offers → Hires)
    expect(result!.from).toBe('Screens');
    expect(result!.to).toBe('Hires');
    // Rate is null because 0 denominator with non-zero numerator
    expect(result!.rate).toBeNull();
  });

  it('returns 0% when all stages are 0', () => {
    const data = { screens: 0, submissions: 0, onsites: 0 };
    const result = calcOverallPTR(pick('screens', 'hmReview', 'onsites'), data);
    expect(result).not.toBeNull();
    expect(result!.from).toBe('Screens');
    expect(result!.to).toBe('Onsites');
    expect(result!.rate).toBe(0);
  });

  it('works with full funnel and non-zero Applicants', () => {
    const data = { applicants: 200, screens: 50, submissions: 30, onsites: 12, offers: 8, hires: 4 };
    const result = calcOverallPTR(METRICS, data);
    expect(result).toMatchObject({ from: 'Applicants', to: 'Hires', rate: 2 });
  });

  it('shows null rate when leading stages are 0 but later stages have data', () => {
    const data = { applicants: 0, screens: 0, submissions: 0, onsites: 0, offers: 5, hires: 2 };
    const result = calcOverallPTR(METRICS, data);
    expect(result).not.toBeNull();
    // Label is always first → last
    expect(result!.from).toBe('Applicants');
    expect(result!.to).toBe('Hires');
    // Can't divide by 0 — rate is null
    expect(result!.rate).toBeNull();
  });

  it('returns null when last > first (cohort lag, prevents misleading >100% overall)', () => {
    // Some weeks see fewer applicants come in than hires that close (the hires
    // were applicants from weeks ago). Overall PTR for that bucket is unreliable.
    const data = { applicants: 5, screens: 10, submissions: 8, onsites: 15, offers: 12, hires: 20 };
    const result = calcOverallPTR(METRICS, data);
    expect(result).not.toBeNull();
    expect(result!.rate).toBeNull();
  });
});
