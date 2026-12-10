/**
 * The role page's deep dive: the comparison cohort (the stage baselines'
 * function × level over the same year), where the pipeline came from, and
 * the peer comparison. Stage reach comes from any event with a destination
 * stage; channels are the app's normalized channels; unknown is never zero.
 */
import { CandidateDisposition, EventType, RequisitionStatus, type Candidate, type Event, type Requisition } from '../../types/entities';
import { DEFAULT_CONFIG } from '../../types/config';
import { stageBaselineCohortLabel, stageBaselinePeriodStart } from '../openReqStageBaselines';
import { reachFor, roleCohortFor, rowsByReq, FUNNEL_ONSITE, FUNNEL_SCREEN, FUNNEL_HIRED, FUNNEL_OFFER } from '../roleCohortService';
import { buildRoleSources } from '../roleSourcesService';
import { buildRolePeerComparison, formatPeerRange, formatPeerValue, peerMeasureVerdict, quantile, weeksOpen, type PeerMeasure } from '../rolePeerComparisonService';
import { sourceChannelOf } from '../sourceFilter';

const asOf = new Date('2026-10-05T12:00:00Z');
const day = (offset: number) => new Date(asOf.getTime() + offset * 86400000);

const req = (id: string, extra: Partial<Requisition> = {}): Requisition => ({
  req_id: id, req_number: id.toUpperCase(), req_title: `Role ${id}`, status: RequisitionStatus.Open, raw_status: 'open',
  opened_at: day(-100), closed_at: null, function: 'Operations & Logistics', level: 'S1 - I',
  recruiter_id: 'rec-1', hiring_manager_id: 'hm-1', raw_data: {}, ...extra,
} as unknown as Requisition);

const cand = (id: string, reqId: string, extra: Partial<Candidate> = {}): Candidate => ({
  candidate_id: id, req_id: reqId, disposition: CandidateDisposition.Active, current_stage: 'APPLIED',
  source: 'Referral', normalized_source_category: 'Referral', applied_at: day(-90),
  offer_extended_at: null, offer_accepted_at: null, offer_declined_at: null, hired_at: null, withdrawn_at: null, rejected_at: null,
  ...extra,
} as unknown as Candidate);

let eventSeq = 0;
const ev = (candidateId: string, reqId: string, type: EventType, toStage: string | null, at: Date): Event => ({
  event_id: `e${++eventSeq}`, candidate_id: candidateId, req_id: reqId, event_type: type, from_stage: null, to_stage: toStage, event_at: at, actor_user_id: null, metadata_json: null,
} as unknown as Event);

const mapping = DEFAULT_CONFIG.stageMapping;

describe('roleCohortFor: the stage baselines\' cohort, reused', () => {
  const role = req('r0');
  const all = [
    role,
    req('same'),
    req('other-level', { level: 'S2 - II' }),
    req('other-function', { function: 'Engineering' }),
    req('draft', { raw_status: 'Draft' }),
    req('closed-before', { status: RequisitionStatus.Closed, closed_at: day(-400) }),
    req('closed-inside', { status: RequisitionStatus.Closed, closed_at: day(-200) }),
    req('opens-later', { opened_at: day(10) }),
    req('queue'),
  ];

  it('labels the cohort as the baselines do, over the baselines\' year', () => {
    const cohort = roleCohortFor(role, all, DEFAULT_CONFIG, asOf)!;
    expect(cohort.label).toBe(stageBaselineCohortLabel(role));
    expect(cohort.label).toBe('Operations & Logistics · S1 - I');
    expect(cohort.basis).toBe('function-level');
    expect(cohort.periodStart.getTime()).toBe(stageBaselinePeriodStart(asOf).getTime());
    expect(cohort.periodEnd).toBe(asOf);
  });

  it('keeps same function and level roles open in the window; never the role itself, drafts or roles outside the window', () => {
    const ids = roleCohortFor(role, all, DEFAULT_CONFIG, asOf)!.peers.map(peer => peer.req_id).sort();
    expect(ids).toEqual(['closed-inside', 'queue', 'same']);
  });

  it('leaves review queues out, as the baselines do', () => {
    const queueConfig = { ...DEFAULT_CONFIG, requisitionPurposes: { queue: 'review_queue' } } as unknown as typeof DEFAULT_CONFIG;
    const ids = roleCohortFor(role, all, queueConfig, asOf)!.peers.map(peer => peer.req_id).sort();
    expect(ids).toEqual(['closed-inside', 'same']);
  });

  it('falls back to the function when the role records no level, and has no cohort with no function', () => {
    const noLevel = req('nl', { level: null });
    const cohort = roleCohortFor(noLevel, all, DEFAULT_CONFIG, asOf)!;
    expect(cohort.basis).toBe('function');
    expect(cohort.label).toBe('Operations & Logistics');
    expect(cohort.peers.map(peer => peer.req_id)).toContain('other-level');
    expect(roleCohortFor(req('nf', { function: null }), all, DEFAULT_CONFIG, asOf)).toBeNull();
  });
});

describe('rowsByReq', () => {
  it('cuts each role\'s rows in one pass and returns the same cut for the same store', () => {
    const candidates = [cand('a', 'r0'), cand('b', 'r1'), cand('c', 'r9')];
    const events = [ev('a', 'r0', EventType.STAGE_CHANGE, 'SCREEN', day(-80))];
    const first = rowsByReq(candidates, events, ['r0', 'r1', 'r2']);
    expect(first.get('r0')!.candidates.map(c => c.candidate_id)).toEqual(['a']);
    expect(first.get('r0')!.events).toHaveLength(1);
    expect(first.get('r2')).toEqual({ candidates: [], events: [] });
    expect(first.has('r9')).toBe(false);
    expect(rowsByReq(candidates, events, ['r2', 'r1', 'r0'])).toBe(first);
  });
});

describe('reachFor: stage reach from any event with a destination stage', () => {
  it('counts interviews, offers and finals recorded as their own event types, not STAGE_CHANGE alone', () => {
    const candidates = [cand('a', 'r0'), cand('b', 'r0'), cand('c', 'r0'), cand('d', 'r0')];
    const events = [
      ev('a', 'r0', EventType.INTERVIEW_COMPLETED, 'ONSITE', day(-60)),
      ev('b', 'r0', EventType.OFFER_EXTENDED, 'OFFER', day(-30)),
      ev('c', 'r0', EventType.SCREEN_COMPLETED, 'SCREEN', day(-70)),
      ev('c', 'r0', EventType.SCREEN_COMPLETED, 'SCREEN', day(-75)),
      ev('d', 'r0', EventType.INTERVIEW_COMPLETED, 'FINAL', day(-20)),
    ];
    const reach = reachFor({ candidates, events }, mapping);
    expect(reach.get('a')!.furthest).toBe(FUNNEL_ONSITE);
    expect(reach.get('a')!.firstAt[FUNNEL_ONSITE]).toEqual(day(-60));
    expect(reach.get('b')!.furthest).toBe(FUNNEL_OFFER);
    expect(reach.get('c')!.furthest).toBe(FUNNEL_SCREEN);
    expect(reach.get('c')!.firstAt[FUNNEL_SCREEN]).toEqual(day(-75));
    // A final interview is the onsite step.
    expect(reach.get('d')!.furthest).toBe(FUNNEL_ONSITE);
  });

  it('reads the offer date and a recruited hire from the application row', () => {
    const candidates = [
      cand('o', 'r0', { offer_extended_at: day(-10) }),
      cand('h', 'r0', { disposition: CandidateDisposition.Hired, is_hire: true, is_recruited_hire: true, hired_at: day(-5), current_stage: 'HIRED' }),
    ];
    const reach = reachFor({ candidates, events: [] }, mapping);
    expect(reach.get('o')!.furthest).toBe(FUNNEL_OFFER);
    expect(reach.get('o')!.firstAt[FUNNEL_OFFER]).toEqual(day(-10));
    expect(reach.get('h')!.furthest).toBe(FUNNEL_HIRED);
    expect(reach.get('h')!.firstAt[FUNNEL_HIRED]).toEqual(day(-5));
  });
});

describe('buildRoleSources', () => {
  const hire = (id: string, reqId: string, source: string) => cand(id, reqId, { normalized_source_category: source, source, disposition: CandidateDisposition.Hired, is_hire: true, is_recruited_hire: true, hired_at: day(-5), offer_extended_at: day(-15), offer_accepted_at: day(-12), current_stage: 'HIRED' });

  it('groups by the app\'s normalized channel, never a new mapping', () => {
    const candidates = [
      cand('a', 'r0', { normalized_source_category: 'Applied (Job Board)', source: 'Indeed' }),
      cand('b', 'r0', { normalized_source_category: undefined, source: 'LinkedIn' }),
      cand('c', 'r0', { normalized_source_category: undefined, source: '' }),
    ];
    const sources = buildRoleSources({ candidates, events: [] }, [], mapping);
    expect(sources.rows.map(row => row.source).sort()).toEqual(candidates.map(sourceChannelOf).sort());
    expect(sources.rows.map(row => row.source).sort()).toEqual(['Applied (Job Board)', 'LinkedIn', 'Unknown']);
  });

  it('counts how far each channel got, marks the hire\'s channel and compares with the cohort', () => {
    const role = {
      candidates: [
        hire('h1', 'r0', 'Applied (Job Board)'),
        cand('j2', 'r0', { normalized_source_category: 'Applied (Job Board)' }),
        cand('j3', 'r0', { normalized_source_category: 'Applied (Job Board)' }),
        cand('j4', 'r0', { normalized_source_category: 'Applied (Job Board)' }),
        cand('r1', 'r0'),
        cand('r2', 'r0'),
      ],
      events: [
        ev('j2', 'r0', EventType.INTERVIEW_COMPLETED, 'SCREEN', day(-50)),
        ev('r1', 'r0', EventType.INTERVIEW_COMPLETED, 'HM_SCREEN', day(-40)),
      ],
    };
    const peer = {
      candidates: [
        cand('p1', 'r1', { normalized_source_category: 'Applied (Job Board)' }),
        cand('p2', 'r1', { normalized_source_category: 'Applied (Job Board)' }),
        cand('p3', 'r1'),
      ],
      events: [ev('p1', 'r1', EventType.STAGE_CHANGE, 'SCREEN', day(-60)), ev('p3', 'r1', EventType.OFFER_EXTENDED, 'OFFER', day(-20))],
    };
    const sources = buildRoleSources(role, [peer], mapping);
    expect(sources.applications).toBe(6);
    expect(sources.hiredFrom).toEqual([{ source: 'Applied (Job Board)', hires: 1 }]);
    const board = sources.rows[0];
    expect(board.source).toBe('Applied (Job Board)');
    expect(board.applications).toBe(4);
    expect(board.cells.map(cell => cell.count)).toEqual([2, 1, 1, 1, 1]);
    expect(board.cells[FUNNEL_SCREEN].rate).toBe(0.5);
    expect(board.cells[FUNNEL_SCREEN].refs.map(ref => ref.candidateId).sort()).toEqual(['h1', 'j2']);
    expect(board.furthest).toEqual({ step: FUNNEL_HIRED, label: 'Hired', count: 1, rate: 0.25 });
    expect(board.cells[FUNNEL_SCREEN].cohort).toEqual({ count: 1, applications: 2, rate: 0.5 });
    const referral = sources.rows[1];
    expect(referral.cells.map(cell => cell.count)).toEqual([1, 1, 0, 0, 0]);
    expect(referral.cells[FUNNEL_OFFER].cohort).toEqual({ count: 1, applications: 1, rate: 1 });
    expect(referral.hires).toBe(0);
    expect(sources.cohortRolesWithApplications).toBe(1);
    expect(sources.cohortApplications).toBe(3);
  });

  it('shows small samples with their n and no cohort tick where the cohort has no applications from the channel', () => {
    const sources = buildRoleSources({ candidates: [cand('x', 'r0', { normalized_source_category: 'Agency' })], events: [] }, [{ candidates: [], events: [] }], mapping);
    expect(sources.rows[0].applications).toBe(1);
    expect(sources.rows[0].cells[0]).toMatchObject({ count: 0, rate: 0, cohort: null });
    expect(sources.rows[0].furthest).toBeNull();
    expect(sources.hiredFrom).toEqual([]);
  });

  it('lists a hire that is not a recruited hire under no channel', () => {
    const acquired = cand('acq', 'r0', { disposition: CandidateDisposition.Hired, is_hire: true, is_recruited_hire: false, hired_at: day(-3), current_stage: 'APPLIED' });
    const sources = buildRoleSources({ candidates: [acquired], events: [] }, [], mapping);
    expect(sources.hiredFrom).toEqual([]);
    expect(sources.unattributedHires.map(ref => ref.candidateId)).toEqual(['acq']);
  });
});

describe('buildRolePeerComparison', () => {
  const rowsOf = (candidates: Candidate[], events: Event[] = []) => ({ candidates, events });
  const filled = (id: string, reqId: string, hiredOffset: number) => cand(id, reqId, { disposition: CandidateDisposition.Hired, is_hire: true, is_recruited_hire: true, hired_at: day(hiredOffset), offer_extended_at: day(hiredOffset - 5), offer_accepted_at: day(hiredOffset - 3), applied_at: day(-95), current_stage: 'HIRED' });

  it('measures each role from existing definitions, and leaves unknowns unmeasured', () => {
    const role = { req: req('r0', { opened_at: day(-70) }), rows: rowsOf(
      [cand('a', 'r0'), cand('b', 'r0'), cand('c', 'r0'), cand('d', 'r0')],
      [ev('a', 'r0', EventType.INTERVIEW_COMPLETED, 'SCREEN', day(-63)), ev('b', 'r0', EventType.INTERVIEW_COMPLETED, 'ONSITE', day(-50))],
    ) };
    const peerA = { req: req('pa', { status: RequisitionStatus.Closed, opened_at: day(-200), closed_at: day(-60) }), rows: rowsOf(
      [filled('pa1', 'pa', -60), cand('pa2', 'pa', { offer_extended_at: day(-70), offer_declined_at: day(-68) })],
      [ev('pa1', 'pa', EventType.STAGE_CHANGE, 'SCREEN', day(-190)), ev('pa1', 'pa', EventType.INTERVIEW_COMPLETED, 'ONSITE', day(-120))],
    ) };
    const peerB = { req: req('pb', { opened_at: null }), rows: rowsOf([cand('pb1', 'pb')]) };
    const result = buildRolePeerComparison(role, [peerA, peerB], DEFAULT_CONFIG, asOf);
    expect(result.peerCount).toBe(2);
    const byKey = new Map(result.measures.map(measure => [measure.key, measure]));

    const ttf = byKey.get('timeToFill')!;
    expect(ttf.role.value).toBeNull();
    expect(ttf.roleOpenSoFar).toBe(70);
    expect(ttf.peers.find(peer => peer.reqId === 'pa')!.value).toBe(140);
    expect(ttf.measured).toBe(1);
    // One peer measured: a median, no typical range.
    expect(ttf.peerLow).toBeNull();
    expect(peerMeasureVerdict(ttf)).toEqual({ text: 'Too few peers', tone: 'neutral' });

    const perWeek = byKey.get('applicationsPerWeek')!;
    expect(perWeek.role.value).toBeCloseTo(4 / weeksOpen(role.req, asOf)!);
    expect(perWeek.peers.find(peer => peer.reqId === 'pb')!.value).toBeNull();
    expect(perWeek.peers.find(peer => peer.reqId === 'pb')!.missing).toBe('Open date not recorded');
    expect(perWeek.measured).toBe(1);

    const screen = byKey.get('screenRate')!;
    expect(screen.role.value).toBe(0.5);
    expect(screen.role.detail).toBe('2 of 4');
    expect(screen.role.sample).toBe(4);
    expect(screen.peers.find(peer => peer.reqId === 'pb')!.value).toBe(0);

    const onsiteToOffer = byKey.get('onsiteToOffer')!;
    expect(onsiteToOffer.role.value).toBe(0);
    expect(onsiteToOffer.peers.find(peer => peer.reqId === 'pa')!.value).toBe(1);
    expect(onsiteToOffer.peers.find(peer => peer.reqId === 'pb')!.value).toBeNull();

    const accept = byKey.get('offerAcceptRate')!;
    expect(accept.role.value).toBeNull();
    expect(accept.peers.find(peer => peer.reqId === 'pa')!.value).toBe(0.5);
    expect(accept.peers.find(peer => peer.reqId === 'pa')!.detail).toBe('1 of 2 decided');

    const firstScreen = byKey.get('daysToFirstScreen')!;
    expect(firstScreen.role.value).toBe(7);
    expect(firstScreen.peers.find(peer => peer.reqId === 'pa')!.value).toBe(10);
    expect(firstScreen.better).toBe('lower');
  });

  it('excludes a first screen dated before the open date and says how many were left out', () => {
    const role = { req: req('r0'), rows: rowsOf([]) };
    const early = { req: req('pe', { opened_at: day(-50) }), rows: rowsOf([cand('e1', 'pe')], [ev('e1', 'pe', EventType.STAGE_CHANGE, 'SCREEN', day(-60))]) };
    const measure = buildRolePeerComparison(role, [early], DEFAULT_CONFIG, asOf).measures.find(item => item.key === 'daysToFirstScreen')!;
    expect(measure.peers[0].value).toBeNull();
    expect(measure.excluded).toEqual([{ reqId: 'pe', why: 'First screen dated before the open date' }]);
    expect(measure.measured).toBe(0);
    expect(peerMeasureVerdict(measure)).toBeNull();
  });

  it('leaves zombie roles out of time to fill', () => {
    const role = { req: req('r0'), rows: rowsOf([]) };
    // Open 100 days, a hire 60 days ago and nothing since: a zombie.
    const zombie = { req: req('pz'), rows: rowsOf([filled('z1', 'pz', -60)], [ev('z1', 'pz', EventType.STAGE_CHANGE, 'HIRED', day(-60))]) };
    const measure = buildRolePeerComparison(role, [zombie], DEFAULT_CONFIG, asOf).measures.find(item => item.key === 'timeToFill')!;
    expect(measure.peers[0].value).toBeNull();
    expect(measure.excluded.map(item => item.reqId)).toEqual(['pz']);
  });

  it('gives no typical range under 5 peers measured, and the middle half from 5', () => {
    const role = { req: req('r0'), rows: rowsOf([cand('a', 'r0'), cand('b', 'r0', { current_stage: 'SCREEN' })]) };
    const peer = (id: string, screened: number, total: number) => ({ req: req(id), rows: rowsOf(Array.from({ length: total }, (_, index) => cand(`${id}-${index}`, id, { current_stage: index < screened ? 'SCREEN' : 'APPLIED' }))) });
    const few = buildRolePeerComparison(role, [peer('p1', 1, 5), peer('p2', 4, 5), peer('p3', 3, 5)], DEFAULT_CONFIG, asOf).measures.find(item => item.key === 'screenRate')!;
    expect(few.peerMedian).toBe(0.6);
    expect([few.peerLow, few.peerHigh]).toEqual([null, null]);
    expect(peerMeasureVerdict(few)).toEqual({ text: 'Too few peers', tone: 'neutral' });

    // Peers at 20%, 40%, 60%, 80%, 100%: middle half 40%–80%. This role's 50% is typical, and screen rate has no better side.
    const five = buildRolePeerComparison(role, [1, 2, 3, 4, 5].map(screened => peer(`q${screened}`, screened, 5)), DEFAULT_CONFIG, asOf).measures.find(item => item.key === 'screenRate')!;
    expect(five.peerLow).toBeCloseTo(0.4);
    expect(five.peerHigh).toBeCloseTo(0.8);
    expect(five.better).toBeNull();
    expect(peerMeasureVerdict(five)).toEqual({ text: 'Typical', tone: 'neutral' });
  });

  describe('peerMeasureVerdict', () => {
    const measure = (overrides: Partial<PeerMeasure>): PeerMeasure => ({
      key: 'daysToFirstScreen', label: 'Days to first screen', unit: 'days', rowsLabel: 'First screen', better: 'lower',
      role: { reqId: 'r0', value: 12, detail: '', refs: [] }, roleOpenSoFar: null, peers: [], measured: 10,
      peerMedian: 5, peerLow: 3, peerHigh: 8, excluded: [], ...overrides,
    });

    it('reads past the middle half as slower or faster than most, coloured by the better side', () => {
      expect(peerMeasureVerdict(measure({}))).toEqual({ text: 'Slower than most', tone: 'bad' });
      expect(peerMeasureVerdict(measure({ role: { reqId: 'r0', value: 2, detail: '', refs: [] } }))).toEqual({ text: 'Faster than most', tone: 'good' });
      expect(peerMeasureVerdict(measure({ role: { reqId: 'r0', value: 8, detail: '', refs: [] } }))).toEqual({ text: 'Typical', tone: 'neutral' });
    });

    it('says higher or lower for a rate, and stays neutral without a better side', () => {
      const rate = { unit: 'percent' as const, peerMedian: 0.24, peerLow: 0.2, peerHigh: 0.3 };
      expect(peerMeasureVerdict(measure({ ...rate, better: 'higher', role: { reqId: 'r0', value: 0.1, detail: '', refs: [] } }))).toEqual({ text: 'Lower than most', tone: 'bad' });
      expect(peerMeasureVerdict(measure({ ...rate, better: null, role: { reqId: 'r0', value: 0.5, detail: '', refs: [] } }))).toEqual({ text: 'Higher than most', tone: 'neutral' });
      // 17.6% shows as 18%, the range's 18% edge: inside, as the reader sees it.
      expect(peerMeasureVerdict(measure({ ...rate, peerLow: 0.18, better: null, role: { reqId: 'r0', value: 0.176, detail: '', refs: [] } }))).toEqual({ text: 'Typical', tone: 'neutral' });
    });

    it('reads an open role\'s days so far as a floor: already slower, never faster', () => {
      const open = (soFar: number) => measure({ key: 'timeToFill', role: { reqId: 'r0', value: null, detail: '', refs: [], missing: 'No hire yet' }, roleOpenSoFar: soFar, peerMedian: 64, peerLow: 40, peerHigh: 80 });
      expect(peerMeasureVerdict(open(90))).toEqual({ text: 'Already slower than most', tone: 'bad' });
      expect(peerMeasureVerdict(open(63))).toEqual({ text: 'Typical so far', tone: 'neutral' });
      expect(peerMeasureVerdict(open(10))).toEqual({ text: 'No hire yet', tone: 'neutral' });
    });

    it('keeps a rate from a tiny sample uncoloured', () => {
      const rate = { key: 'onsiteToOffer' as const, unit: 'percent' as const, better: 'higher' as const, peerMedian: 0.14, peerLow: 0.1, peerHigh: 0.3 };
      expect(peerMeasureVerdict(measure({ ...rate, role: { reqId: 'r0', value: 1, detail: '1 of 1', refs: [], sample: 1 } }))).toEqual({ text: 'Higher than most', tone: 'neutral' });
      expect(peerMeasureVerdict(measure({ ...rate, role: { reqId: 'r0', value: 0.6, detail: '3 of 5', refs: [], sample: 5 } }))).toEqual({ text: 'Higher than most', tone: 'good' });
    });

    it('has nothing to say without a value or a peer median', () => {
      expect(peerMeasureVerdict(measure({ role: { reqId: 'r0', value: null, detail: '', refs: [] } }))).toBeNull();
      expect(peerMeasureVerdict(measure({ peerMedian: null, peerLow: null, peerHigh: null }))).toBeNull();
    });
  });

  it('interpolates quantiles, with the median at 0.5', () => {
    expect(quantile([], 0.5)).toBeNull();
    expect(quantile([4], 0.25)).toBe(4);
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([10, 20, 30, 40, 50], 0.25)).toBe(20);
    expect(quantile([10, 20, 30, 40, 50], 0.75)).toBe(40);
  });

  it('formats a range in one unit', () => {
    expect(formatPeerRange(3.2, 8, 'days')).toBe('3–8 days');
    expect(formatPeerRange(0.2, 0.3, 'percent')).toBe('20%–30%');
    expect(formatPeerRange(1.24, 4, 'perWeek')).toBe('1.2–4.0');
    expect(formatPeerRange(1, 1, 'percent')).toBe('100%');
  });

  it('formats unknown as a dash, never 0', () => {
    expect(formatPeerValue(null, 'percent')).toBe('—');
    expect(formatPeerValue(0.004, 'percent')).toBe('0.4%');
    expect(formatPeerValue(2.345, 'perWeek')).toBe('2.3');
    expect(formatPeerValue(1, 'days')).toBe('1 day');
  });
});
