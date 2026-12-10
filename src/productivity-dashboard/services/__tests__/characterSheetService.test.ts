import { buildCharacterSheets, d20Scores, expectationsFor, type Case } from '../characterSheetService';
import { calculateOutcomeMetrics } from '../metricsEngine';
import { CandidateDisposition } from '../../types/entities';
import type { RecruiterSummary, StageConversion } from '../../types/metrics';
import { CanonicalStage, type Candidate, type Requisition } from '../../types/entities';

const DAY = 86_400_000;
const range = { start: new Date('2026-07-01T00:00:00Z'), end: new Date('2026-09-30T00:00:00Z') };
const asOf = new Date('2026-09-30T00:00:00Z');

/** A req of a given function (the comparison group). */
const req = (id: string, fn: string, extra: Partial<Requisition> = {}) => ({
  req_id: id, function: fn, level: 'P2', hiring_manager_id: `hm-${fn}`, recruiter_id: 'nobody',
  opened_at: new Date('2026-06-01T00:00:00Z'), closed_at: null, ...extra,
}) as unknown as Requisition;

const cand = (id: string, reqId: string, extra: Partial<Candidate> = {}) => ({ candidate_id: id, req_id: reqId, ...extra }) as unknown as Candidate;

interface Spec {
  /** Screened candidates: [candidate id, passed to HM screen]. */
  screened?: Array<[string, boolean]>;
  accepted?: string[]; declined?: string[];
  open?: string[]; stalled?: string[];
  hires?: string[]; ttf?: string[];
  /** Screens held: candidate ids, one screen each. */
  held?: string[];
}

function conv(screened: Array<[string, boolean]>, at = new Date('2026-08-01T00:00:00Z'), passAt = new Date('2026-08-05T00:00:00Z')): StageConversion {
  return {
    fromStage: CanonicalStage.SCREEN, toStage: CanonicalStage.HM_SCREEN,
    entered: screened.length, converted: screened.filter(([, p]) => p).length,
    rate: screened.length ? screened.filter(([, p]) => p).length / screened.length : null,
    enteredRefs: screened.map(([id]) => ({ candidateId: id, at })),
    convertedRefs: screened.filter(([, p]) => p).map(([id]) => ({ candidateId: id, at: passAt })),
  };
}

function summary(id: string, o: Spec = {}): RecruiterSummary {
  return {
    recruiterId: id, recruiterName: `Recruiter ${id}`, team: null,
    outcomes: { hires: 0, offersExtended: 0, offersAccepted: 0, offerAcceptanceRate: null, timeToFillMedian: null, timeToFillSample: 0, timeToFillExcluded: 0, timeToFillStartedAfterApplied: 0, timeToHireMedian: null, timeToHireSample: 0,
      ids: { hireIds: o.hires ?? [], offerIds: [...(o.accepted ?? []), ...(o.declined ?? [])], acceptedOfferIds: o.accepted ?? [], declinedOfferIds: o.declined ?? [], timeToFillMeasuredIds: o.ttf ?? [], timeToFillExcludedIds: [] } },
    executionVolume: { outreachSent: null, screensCompleted: (o.held ?? []).length, submittalsToHM: 0, interviewLoopsScheduled: 0, followUpVelocityMedian: null,
      screenYield: { screens: (o.held ?? []).length, missedScreens: (o.held ?? []).map((cid, i) => ({ candidateId: cid, at: new Date('2026-08-10T00:00:00Z'), eventId: `${id}-screen-${i}` })), matured: 0, advanced: 0, pending: 0, advanceRate: null, maturityDays: null, medianScreenMinutes: null, hoursPerAdvance: null } },
    funnelConversion: { screenToHmScreen: conv(o.screened ?? []), hmScreenToOnsite: conv([]), onsiteToOffer: conv([]), offerToHired: conv([]) },
    aging: { openReqCount: (o.open ?? []).length, openReqIds: o.open ?? [], agingBuckets: [], stalledReqs: { count: (o.stalled ?? []).length, threshold: 14, reqIds: o.stalled ?? [] } },
  } as unknown as RecruiterSummary;
}

/** n screened candidates, the first `pass` of them passing. */
const screens = (prefix: string, n: number, pass: number): Array<[string, boolean]> =>
  Array.from({ length: n }, (_, i) => [`${prefix}${i}`, i < pass]);

function build(summaries: RecruiterSummary[], reqs: Requisition[], cands: Candidate[], board: RecruiterSummary[] = summaries, screensRecorded?: boolean) {
  return buildCharacterSheets({
    summaries, board, requisitions: reqs, candidateById: new Map(cands.map(c => [c.candidate_id, c])),
    complexityByReq: new Map(), range, asOf, screensRecorded,
  });
}

/** Candidates for screen specs, each on the given req. */
const onReq = (reqId: string, list: Array<[string, boolean]>) => list.map(([id]) => cand(id, reqId));

describe('d20Scores', () => {
  it('spreads two or more values from 1 to 20, ties sharing their place, and nothing when all are level', () => {
    expect(d20Scores([5, 10, 15])).toEqual([1, 11, 20]);
    expect(d20Scores([3, 3, 9])).toEqual([6, 6, 20]);
    expect(d20Scores([7])).toBeNull();
    expect(d20Scores([4, 4, 4])).toBeNull();
  });
});

describe('expectationsFor', () => {
  it('counts a record once however many rows show it, and never from the recruiter it is for', () => {
    const k = (s: string): Case['keys'] => [`f:${s}`, `fl:${s}`, `flh:${s}`];
    const byRid = new Map<string, Case[]>([
      ['r1', [{ id: 'x', y: 1, keys: k('a') }]],
      ['r2', [{ id: 'x', y: 1, keys: k('a') }, { id: 'z', y: 0, keys: k('b') }]],
      ['r3', [{ id: 'w', y: 1, keys: k('c') }]],
    ]);
    // r3's group has no one else in it, so it reads the others' overall rate: x and z once each.
    expect(expectationsFor(byRid).get('r3')).toEqual([0.5]);
    // A lone recruiter has no one to be compared with.
    expect(expectationsFor(new Map([['solo', [{ id: 'a', y: 1, keys: k('a') }]]])).get('solo')).toBeNull();
  });
});

describe('buildCharacterSheets', () => {
  // Engineering is hard (peers pass 4 in 20 at the HM screen); Operations is easy (peers pass 16 in 20).
  const reqs = [req('eng', 'Engineering'), req('ops', 'Operations')];
  const peers = [
    summary('engPeer', { screened: screens('ep', 20, 4) }),
    summary('opsPeer', { screened: screens('op', 20, 16) }),
  ];
  const peerCands = [...onReq('eng', screens('ep', 20, 4)), ...onReq('ops', screens('op', 20, 16))];

  it('scores a recruiter against what others got on the same kind of req, not on the raw rate', () => {
    // Hard-req recruiter passes 50% where peers get 20%; easy-req recruiter passes 70% where peers get 80%.
    const hard = summary('hard', { screened: screens('h', 20, 10) });
    const easy = summary('easy', { screened: screens('e', 20, 14) });
    const cands = [...peerCands, ...onReq('eng', screens('h', 20, 10)), ...onReq('ops', screens('e', 20, 14))];
    const sheets = build([hard, easy], reqs, cands, [...peers, hard, easy]);
    const by = Object.fromEntries(sheets.map(s => [s.recruiterId, s.stats.INT]));
    expect(by.easy.actual).toBeGreaterThan(by.hard.actual as number);
    expect(by.hard.expected).toBeLessThan(0.35);
    expect(by.easy.expected).toBeGreaterThan(0.65);
    expect(by.hard.score).toBe(20);
    expect(by.easy.score).toBe(1);
  });

  it('never lets a recruiter set their own expectation', () => {
    const star = summary('star', { screened: screens('s', 10, 10) });
    const weak = summary('weak', { screened: screens('w', 10, 0) });
    const cands = [...onReq('eng', screens('s', 10, 10)), ...onReq('eng', screens('w', 10, 0))];
    const [s, w] = build([star, weak], [reqs[0]], cands);
    // Each is measured only against the other.
    expect(s.stats.INT).toMatchObject({ actual: 1, expected: 0 });
    expect(w.stats.INT).toMatchObject({ actual: 0, expected: 1 });
  });

  it('reads the expectation from the whole board, so narrowing the view does not move it', () => {
    const hard = summary('hard', { screened: screens('h', 20, 10) });
    const cands = [...peerCands, ...onReq('eng', screens('h', 20, 10))];
    const alone = build([hard], reqs, cands, [...peers, hard])[0].stats.INT;
    const all = build([...peers, hard], reqs, cands).find(s => s.recruiterId === 'hard')!.stats.INT;
    expect(alone.expected).toBeCloseTo(all.expected as number, 10);
    // Shown alone there is no one in view to rank against.
    expect(alone).toMatchObject({ score: null, unscored: 'No one in view to compare with' });
  });

  it('leaves a rate unscored below the sample floor', () => {
    const few = summary('few', { accepted: ['a1', 'a2', 'a3'] });
    const many = summary('many', { accepted: ['m1', 'm2', 'm3', 'm4'], declined: ['m5', 'm6'] });
    const other = summary('other', { accepted: ['o1', 'o2'], declined: ['o3', 'o4', 'o5', 'o6'] });
    const cands = ['a1', 'a2', 'a3', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'o1', 'o2', 'o3', 'o4', 'o5', 'o6'].map(id => cand(id, 'eng'));
    const by = Object.fromEntries(build([few, many, other], reqs, cands).map(s => [s.recruiterId, s.stats.CHA]));
    expect(by.few).toMatchObject({ actual: 1, n: 3, score: null, unscored: 'Needs 5 cases to score' });
    expect(by.many.score).toBe(20);
    expect(by.other.score).toBe(1);
    expect(by.many.rankedAmong).toBe(2);
  });

  it('measures volume as screens held a week, against what others held on the same kinds of reqs for the weeks theirs were open', () => {
    // "late" opened Sep 16, two weeks before the range ends; "full" was open all 13 weeks.
    const late = req('late', 'Engineering', { opened_at: new Date('2026-09-16T00:00:00Z'), recruiter_id: 'a' });
    const full = req('full', 'Engineering', { recruiter_id: 'b' });
    const weeks = (range.end.getTime() - range.start.getTime()) / (7 * DAY);
    const aIds = Array.from({ length: 4 }, (_, i) => `la${i}`);
    const bIds = Array.from({ length: 13 }, (_, i) => `fu${i}`);
    const cands = [...aIds.map(id => cand(id, 'late')), ...bIds.map(id => cand(id, 'full'))];
    const [sa, sb] = build([summary('a', { held: aIds }), summary('b', { held: bIds })], [late, full], cands);
    // The card reads the weekly total, the Command Center way: screens held ÷ weeks in range.
    expect(sa.stats.STR.actual).toBeCloseTo(4 / weeks, 5);
    expect(sb.stats.STR.actual).toBeCloseTo(13 / weeks, 5);
    // a's req was open 2 weeks; b held 1 a week on the same kind of req, so 2 were expected of a.
    expect(sa.stats.STR.expected).toBeCloseTo(2 / weeks, 5);
    // b's was open 13 weeks; a held 2 a week, so 26 were expected of b.
    expect(sb.stats.STR.expected).toBeCloseTo(26 / weeks, 5);
    expect(sa.stats.STR.score).toBe(20);
    expect(sb.stats.STR.score).toBe(1);
  });

  it('counts a recruiter\'s screens on a colleague\'s req as extra work, never as a higher bar', () => {
    const ra = req('ra', 'Engineering', { recruiter_id: 'a' });
    const rb = req('rb', 'Engineering', { recruiter_id: 'b' });
    const ids = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`);
    // Both hold 6 on their own req; b also sits 3 screens on a's req.
    const cands = [...ids('a', 6).map(id => cand(id, 'ra')), ...ids('b', 6).map(id => cand(id, 'rb')), ...ids('h', 3).map(id => cand(id, 'ra'))];
    const [sa, sb] = build([summary('a', { held: ids('a', 6) }), summary('b', { held: [...ids('b', 6), ...ids('h', 3)] })], [ra, rb], cands);
    expect(sa.stats.STR.passed).toBe(6);
    expect(sb.stats.STR.passed).toBe(9);
    // b's bar is set by b's own req only, so helping lifts b above a.
    expect(sb.stats.STR.expected).toBeCloseTo(sa.stats.STR.expected as number, 6);
    expect(sb.stats.STR.score).toBe(20);
    expect(sa.stats.STR.score).toBe(1);
  });

  it('builds Volume\'s comparison only from the recruiter\'s reqs inside the master filters', () => {
    const eng = req('eng1', 'Engineering', { recruiter_id: 'a' });
    const sales = req('sales1', 'Sales', { recruiter_id: 'a' });
    const s = summary('a', { held: ['x1'] });
    const sheets = buildCharacterSheets({
      summaries: [s], board: [s], requisitions: [eng, sales], candidateById: new Map([['x1', cand('x1', 'eng1')]]),
      complexityByReq: new Map(), range, asOf, inScopeReqIds: new Set(['eng1']),
    });
    expect(sheets[0].stats.STR.evidence).toMatchObject({ kind: 'volume', reqIds: ['eng1'] });
  });

  it('builds Tempo from three speeds, faster scoring higher, with time to fill read the Recruiter page way', () => {
    const r = req('eng', 'Engineering', { opened_at: new Date('2026-06-01T00:00:00Z') });
    const hire = (id: string, days: number, appliedAfter: number) => cand(id, 'eng', {
      applied_at: new Date(r.opened_at!.getTime() + appliedAfter * DAY),
      hired_at: new Date(r.opened_at!.getTime() + days * DAY),
    });
    const quick = Array.from({ length: 5 }, (_, i) => hire(`q${i}`, 30 + i, 5));
    const slow = Array.from({ length: 5 }, (_, i) => hire(`s${i}`, 90 + i, 40));
    const ids = (list: Candidate[]) => list.map(c => c.candidate_id);
    const [q, s] = build(
      [summary('quick', { hires: ids(quick), ttf: ids(quick) }), summary('slow', { hires: ids(slow), ttf: ids(slow) })],
      [r], [...quick, ...slow],
    );
    const part = (sh: typeof q, p: string) => sh.stats.DEX.parts!.find(x => x.part === p)!;
    // The median is the Recruiter page's time to fill; the card's figure is the typical (log-mean) day count.
    expect(part(q, 'fill').median).toBe(32); // median of 30–34 days
    expect(part(s, 'fill').median).toBe(92);
    expect(part(q, 'fill').actual).toBeCloseTo(Math.expm1([30, 31, 32, 33, 34].reduce((t, d) => t + Math.log1p(d), 0) / 5), 6);
    expect(part(q, 'find').median).toBe(5);
    expect(part(q, 'fill').score).toBe(20);
    expect(part(s, 'fill').score).toBe(1);
    expect(q.stats.DEX.score).toBe(20);
    expect(s.stats.DEX.score).toBe(1);
  });

  it('leaves out and counts a hire who applied before the opening, instead of calling it day 0', () => {
    // The req's only opening dates from June 10; this hire applied in May (moved from another req).
    const r = req('eng', 'Engineering', { first_opening_opened_at: new Date('2026-06-10T00:00:00Z') });
    const early = cand('early', 'eng', { applied_at: new Date('2026-05-01T00:00:00Z'), hired_at: new Date('2026-07-01T00:00:00Z') });
    const [sh] = build([summary('a', { hires: ['early'] })], [r], [early]);
    const find = sh.stats.DEX.parts!.find(p => p.part === 'find')!;
    expect(find.n).toBe(0);
    expect(find.excludedIds).toEqual(['early']);
  });

  it('measures endurance as open reqs not stalled', () => {
    const open = ['r1', 'r2', 'r3', 'r4', 'r5'];
    const [sh] = build([summary('solo', { open, stalled: ['r2', 'gone'] })], open.map(id => req(id, 'Engineering')), []);
    expect(sh.stats.CON).toMatchObject({ actual: 0.8, passed: 4, n: 5, score: null, unscored: 'No one else to compare with' });
    expect(sh.stats.CON.evidence).toEqual({ kind: 'reqs', openReqIds: open, stalledReqIds: ['r2'] });
  });

  it('names the class from where the hires came from', () => {
    const reqList = [req('e1', 'Engineering'), req('e2', 'Engineering'), req('o1', 'Operations')];
    const [a] = build([summary('a', { hires: ['h1', 'h2', 'h3'] })], reqList, [cand('h1', 'e1'), cand('h2', 'e2'), cand('h3', 'o1')]);
    expect(a.classes).toEqual([
      { name: 'Engineering', hires: 2, hireIds: ['h1', 'h2'] },
      { name: 'Operations', hires: 1, hireIds: ['h3'] },
    ]);
  });

  it('says a recruiter with no open reqs has none, rather than no cases', () => {
    const sheets = build([summary('a'), summary('b', { open: ['r1'] })], [req('r1', 'Engineering')], []);
    expect(sheets[0].stats.CON.unscored).toBe('No open reqs');
  });

  it('reads time to fill exactly as the Recruiter page does', () => {
    const r = req('eng', 'Engineering', { opened_at: new Date('2026-06-01T00:00:00Z'), recruiter_id: 'a' });
    const hires = [21, 35, 48, 60, 77].map((d, i) => cand(`t${i}`, 'eng', {
      applied_at: new Date('2026-06-05T00:00:00Z'), hired_at: new Date(r.opened_at!.getTime() + d * DAY),
      disposition: CandidateDisposition.Hired, is_hire: true, current_stage: CanonicalStage.HIRED, recruiter_id: 'a',
    }));
    const outcomes = calculateOutcomeMetrics(hires, [r], { dateRange: { startDate: new Date('2026-06-01T00:00:00Z'), endDate: asOf } } as never);
    const s = summary('a', { hires: outcomes.ids!.hireIds, ttf: outcomes.ids!.timeToFillMeasuredIds });
    const [sheet] = build([s], [r], hires);
    expect(outcomes.timeToFillMedian).not.toBeNull();
    expect(sheet.stats.DEX.parts!.find(p => p.part === 'fill')!.median).toBe(outcomes.timeToFillMedian);
  });

  it('leaves Volume unknown, unscored and out of Luck when the data records no screens', () => {
    const r = req('eng', 'Engineering');
    const a = summary('a', { open: ['eng'], screened: screens('a', 10, 5) });
    const b = summary('b', { open: ['eng'], screened: screens('b', 10, 5) });
    const cands = [...onReq('eng', screens('a', 10, 5)), ...onReq('eng', screens('b', 10, 5))];
    const [sheet] = build([a, b], [r], cands, [a, b], false);
    expect(sheet.stats.STR.actual).toBeNull();
    expect(sheet.stats.STR.score).toBeNull();
    expect(sheet.stats.STR.unscored).toBe('Screens not recorded in this data');
    expect(sheet.luck.measurable).toBe(5);
    const [recorded] = build([a, b], [r], cands, [a, b], true);
    expect(recorded.luck.measurable).toBe(6);
  });
});
