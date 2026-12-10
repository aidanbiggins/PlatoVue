/**
 * The role page's deep-dive panels, rendered on their own with the props the
 * role page passes: where the pipeline came from (every count opens its
 * applications; a step none reached is no button; every column sorts) and
 * the comparison with similar roles (a measure's range opens every role's
 * value and rows, each with its role page; too few peers for a range is one
 * scope line and six small cells).
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MIN_SAMPLE } from '../../../services/expectedHiresService';
import { MemoryRouter } from 'react-router-dom';
import { RoleSourcesPanel, RolePeerComparison, type RoleDeepDiveStore } from '../role-deep-dive';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, EventType, RequisitionStatus, type Candidate, type Event, type Requisition } from '../../../types/entities';

const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }) }));

const asOf = new Date('2026-10-05T12:00:00Z');
const day = (offset: number) => new Date(asOf.getTime() + offset * 86400000);
const req = (id: string, title: string, extra: Partial<Requisition> = {}): Requisition => ({
  req_id: id, req_number: id.toUpperCase(), req_title: title, status: RequisitionStatus.Open, raw_status: 'open',
  opened_at: day(-60), closed_at: null, function: 'Operations & Logistics', level: 'S1 - I', recruiter_id: 'rec-1', hiring_manager_id: 'hm-1', raw_data: {}, ...extra,
} as unknown as Requisition);
const cand = (id: string, reqId: string, source: string, extra: Partial<Candidate> = {}): Candidate => ({
  candidate_id: id, req_id: reqId, disposition: CandidateDisposition.Active, current_stage: 'APPLIED', source, normalized_source_category: source,
  applied_at: day(-50), offer_extended_at: null, offer_accepted_at: null, offer_declined_at: null, hired_at: null, ...extra,
} as unknown as Candidate);
const ev = (id: string, candidateId: string, reqId: string, toStage: string, at: Date): Event => ({
  event_id: id, candidate_id: candidateId, req_id: reqId, event_type: EventType.INTERVIEW_COMPLETED, from_stage: null, to_stage: toStage, event_at: at, actor_user_id: null, metadata_json: null,
} as unknown as Event);

function store(): RoleDeepDiveStore {
  const requisitions = [
    req('r0', 'Warehouse Lead'),
    req('p1', 'Warehouse Lead (Eugene)', { status: RequisitionStatus.Closed, opened_at: day(-200), closed_at: day(-120) }),
    req('p2', 'Warehouse Lead (Austin)', { opened_at: day(-90) }),
    req('x1', 'Software Engineer', { function: 'Engineering' }),
  ];
  const candidates = [
    cand('a1', 'r0', 'Applied (Job Board)', { disposition: CandidateDisposition.Hired, is_hire: true, is_recruited_hire: true, hired_at: day(-5), offer_extended_at: day(-12), offer_accepted_at: day(-10), current_stage: 'HIRED' }),
    cand('a2', 'r0', 'Applied (Job Board)'),
    cand('a3', 'r0', 'Referral'),
    cand('b1', 'p1', 'Applied (Job Board)', { disposition: CandidateDisposition.Hired, is_hire: true, is_recruited_hire: true, hired_at: day(-130), offer_extended_at: day(-140), offer_accepted_at: day(-135), current_stage: 'HIRED', applied_at: day(-190) }),
    cand('b2', 'p1', 'Referral', { applied_at: day(-190) }),
    cand('c1', 'p2', 'Applied (Job Board)'),
    cand('x', 'x1', 'Referral'),
  ];
  const events = [
    ev('e1', 'a2', 'r0', 'SCREEN', day(-45)),
    ev('e2', 'a1', 'r0', 'SCREEN', day(-48)),
    ev('e3', 'b1', 'p1', 'SCREEN', day(-185)),
    ev('e4', 'c1', 'p2', 'SCREEN', day(-60)),
  ];
  return { requisitions, candidates, events, users: [], config: DEFAULT_CONFIG };
}


function renderPanels(dataStore: RoleDeepDiveStore = store()) {
  return render(
    <MemoryRouter initialEntries={['/open-req-status/r0']}>
      <RoleSourcesPanel reqId="r0" store={dataStore} asOf={asOf} />
      <RolePeerComparison reqId="r0" store={dataStore} asOf={asOf} />
    </MemoryRouter>,
  );
}

/** No hire yet: four channels, and the onsite reached by three of them (a tie between two). */
function channelStore(): RoleDeepDiveStore {
  const base = store();
  const candidates: Candidate[] = [];
  const events: Event[] = [];
  const add = (source: string, total: number, onsites: number) => {
    for (let index = 0; index < total; index++) {
      const id = `${source}-${index}`;
      candidates.push(cand(id, 'r0', source));
      if (index < onsites) events.push(ev(`e-${id}`, id, 'r0', 'ONSITE', day(-20)));
    }
  };
  add('Job board', 4, 0);
  add('Sourced', 3, 2);
  add('Agency', 2, 2);
  add('Referral', 1, 1);
  return { ...base, candidates: [...candidates, ...base.candidates.filter(candidate => candidate.req_id !== 'r0')], events: [...events, ...base.events.filter(event => event.req_id !== 'r0')] };
}

/** Enough peers for a typical range: five, one of them screened and hired, none with an offer. */
function widePeerStore(): RoleDeepDiveStore {
  const base = store();
  const requisitions = [req('r0', 'Warehouse Lead'), ...[1, 2, 3, 4, 5].map(n => req(`p${n}`, `Warehouse Lead ${n}`, { opened_at: day(-90) }))];
  const candidates = [
    cand('a1', 'r0', 'Referral'), cand('a2', 'r0', 'Referral'),
    ...[1, 2, 3, 4, 5].map(n => cand(`c${n}`, `p${n}`, 'Referral', n === 1 ? { disposition: CandidateDisposition.Hired, is_hire: true, is_recruited_hire: true, hired_at: day(-30), current_stage: 'HIRED' } : {})),
  ];
  const events = [ev('e1', 'a1', 'r0', 'SCREEN', day(-40)), ev('e-p1', 'c1', 'p1', 'SCREEN', day(-60))];
  return { ...base, requisitions, candidates, events };
}

const rowsOf = (panel: HTMLElement) => [...panel.querySelectorAll<HTMLElement>('[data-source-row]')];

beforeEach(() => { mockOpenEvidence.mockReset(); });

describe('RoleSourcesPanel', () => {
  it('colours a bar green above similar roles and amber below, past the screen and with enough applications', () => {
    const base = store();
    const candidates: Candidate[] = [];
    const events: Event[] = [];
    const add = (reqId: string, source: string, total: number, reached: number, stage: string) => {
      for (let index = 0; index < total; index++) {
        const id = `${reqId}-${source}-${index}`;
        candidates.push(cand(id, reqId, source, reqId === 'p2' ? { applied_at: day(-80) } : {}));
        if (index < reached) events.push(ev(`e-${id}`, id, reqId, stage, day(reqId === 'p2' ? -70 : -20)));
      }
    };
    // Referral: 4 of 6 onsites here, 1 of 6 on similar roles. Job board: 1 of 6 HM screens here, 4 of 6 there. Agency: 2 applications, too few.
    add('r0', 'Referral', 6, 4, 'ONSITE'); add('p2', 'Referral', 6, 1, 'ONSITE');
    add('r0', 'Job board', 6, 1, 'HM_SCREEN'); add('p2', 'Job board', 6, 4, 'HM_SCREEN');
    add('r0', 'Agency', 2, 2, 'ONSITE'); add('p2', 'Agency', 6, 0, 'ONSITE');
    renderPanels({ ...base, candidates: [...candidates, ...base.candidates.filter(candidate => !['r0', 'p2'].includes(candidate.req_id))], events: [...events, ...base.events.filter(event => !['r0', 'p2'].includes(event.req_id))] });
    const panel = screen.getByRole('region', { name: 'Where the pipeline came from' });
    const tone = (source: string, step: string) => panel.querySelector(`[data-source-row="${source}"] [data-stage-cell="${step}"] [data-bar-tone]`)?.getAttribute('data-bar-tone');
    expect(tone('Referral', 'Onsite')).toBe('good');
    expect(tone('Job board', 'HM screen')).toBe('bad');
    // The screen stays neutral, above its tick or not; so does a channel with too few applications.
    expect(tone('Referral', 'Screen')).toBe('neutral');
    expect(tone('Agency', 'Onsite')).toBe('neutral');
    expect(within(panel).getByText('Above similar roles')).toBeTruthy();
    expect(within(panel).getByText('Below similar roles')).toBeTruthy();
    expect(within(panel).getByRole('button', { name: /^Referral, Onsite: 4 of 6 applications \(67%\)\. Similar roles: 14% \(1 of 7 applications\)\. Above similar roles\. Open/ })).toBeTruthy();
  });

  it('names the channel the role hired from and marks its row', () => {
    renderPanels();
    const panel = screen.getByRole('region', { name: 'Where the pipeline came from' });
    expect(within(panel).getByText('Hired from Applied (Job Board).')).toBeTruthy();
    expect(within(panel).getByText('3 applications from 2 channels.')).toBeTruthy();
    const rows = rowsOf(panel);
    expect(rows.map(row => row.getAttribute('data-source-row'))).toEqual(['Applied (Job Board)', 'Referral']);
    expect(within(rows[0]).getByText(/Hired from · 1/)).toBeTruthy();
    expect(within(rows[1]).queryByText(/Hired from/)).toBeNull();
    // The channel cell is the name and the badge: no "Furthest" or cohort sentence.
    expect(panel.textContent).not.toMatch(/Furthest:|Similar roles: none|Bar: share/);
    // The bars' legend: a bar, and the tick because one is drawn.
    expect(within(panel).getByText('Reached the step')).toBeTruthy();
    expect(within(panel).getByText('Similar roles')).toBeTruthy();
  });

  it('opens a stage count in the shared evidence drawer with that channel\'s applications', () => {
    renderPanels();
    const panel = screen.getByRole('region', { name: 'Where the pipeline came from' });
    fireEvent.click(within(panel).getByRole('button', { name: /^Applied \(Job Board\), Screen: 2 of 2 applications \(100%\)\. Similar roles: 100% \(2 of 2 applications\)\./ }));
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    const request = mockOpenEvidence.mock.calls[0][0];
    expect(request.title).toBe('Warehouse Lead · Applied (Job Board) · Screen');
    expect(request.sections[0].rows.map((row: { candidateId: string }) => row.candidateId).sort()).toEqual(['a1', 'a2']);
  });

  it('opens a channel\'s applications, with the similar roles\' count for it in the drawer', () => {
    renderPanels();
    const panel = screen.getByRole('region', { name: 'Where the pipeline came from' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Referral: 1 application. Open the applications' }));
    const request = mockOpenEvidence.mock.calls[0][0];
    expect(request.sections[0].rows.map((row: { candidateId: string }) => row.candidateId)).toEqual(['a3']);
    expect(request.description).toBe('1 application on this role from Referral. Similar roles: 1 application from this channel.');
  });

  it('draws a step no application reached as an empty track: no button, no 0, the zero kept for a screen reader', () => {
    renderPanels();
    const panel = screen.getByRole('region', { name: 'Where the pipeline came from' });
    const referral = rowsOf(panel)[1];
    expect(within(referral).queryByRole('button', { name: /^Referral, Screen/ })).toBeNull();
    const empty = referral.querySelector('[data-stage-cell="Screen"]') as HTMLElement;
    expect(empty.hasAttribute('data-empty-cell')).toBe(true);
    expect(within(empty).getByText(/^Referral, Screen: 0 of 1 application \(0%\)\./).className).toContain('sr-only');
    expect(empty.querySelector('[aria-hidden="true"]')?.textContent).toBe('');
    // A count above zero keeps its button.
    expect(within(rowsOf(panel)[0]).getByRole('button', { name: /^Applied \(Job Board\), Screen: 2 of 2/ })).toBeTruthy();
  });

  it('names every channel at the furthest step when there is no hire, largest first', () => {
    renderPanels(channelStore());
    const panel = screen.getByRole('region', { name: 'Where the pipeline came from' });
    expect(within(panel).getByText('No hire yet. 5 reached the onsite: Sourced 2, Agency 2, Referral 1.')).toBeTruthy();
    expect(within(panel).getByText('10 applications from 4 channels.')).toBeTruthy();
  });

  it('sorts by any column: applications by default, a step most first with ties by rate, a channel A to Z', () => {
    renderPanels(channelStore());
    const panel = screen.getByRole('region', { name: 'Where the pipeline came from' });
    const order = () => rowsOf(panel).map(row => row.getAttribute('data-source-row'));
    expect(order()).toEqual(['Job board', 'Sourced', 'Agency', 'Referral']);
    fireEvent.click(within(panel).getByRole('columnheader', { name: 'Onsite, sortable' }));
    // Sourced and Agency both have 2 at the onsite; Agency's 2 of 2 beats Sourced's 2 of 3.
    expect(order()).toEqual(['Agency', 'Sourced', 'Referral', 'Job board']);
    expect(within(panel).getByRole('columnheader', { name: 'Onsite, sorted descending' })).toBeTruthy();
    fireEvent.click(within(panel).getByRole('columnheader', { name: 'Channel, sortable' }));
    expect(order()).toEqual(['Agency', 'Job board', 'Referral', 'Sourced']);
  });
});

describe('RolePeerComparison', () => {
  it('reads too few peers for a range as one scope line and six cells, each opening every role', () => {
    renderPanels();
    const panel = screen.getByRole('region', { name: 'Compared with similar roles' });
    expect(within(panel).getByText(`Only 2 similar roles (Operations & Logistics · S1 - I, open in the past year). A typical range needs ${MIN_SAMPLE}.`)).toBeTruthy();
    // No bars, legend or verdicts.
    expect(within(panel).queryByText('Middle half of peers')).toBeNull();
    expect(panel.querySelectorAll('[data-peer-median], [data-peer-band], [data-verdict]')).toHaveLength(0);
    expect(panel.querySelectorAll('[data-measure]')).toHaveLength(6);
    const screenRate = panel.querySelector('[data-measure="screenRate"]') as HTMLElement;
    expect(within(screenRate).getByText('67%').className).toContain('tabular-nums');
    const peers = within(screenRate).getByRole('button', { name: /^Screen rate: Peers' median: 75%\. 2 of 2 peers measured/ });
    expect(peers.textContent).toBe('Peers\' median: 75%');
    expect(peers.className).toContain('min-h-[44px]');
    // Unknown is not zero: the peer with no hire has no time to fill, so one peer is measured.
    const ttf = panel.querySelector('[data-measure="timeToFill"]') as HTMLElement;
    // The cell itself says one of the two was measured, not only its label.
    expect(within(ttf).getByRole('button', { name: /^Time to fill: Peer: .*1 of 2 peers measured/ }).textContent).toMatch(/^Peer: .+ · 1 of 2 peers$/);
  });

  it('says Peer with one similar role', () => {
    const dataStore = store();
    dataStore.requisitions = dataStore.requisitions.filter(item => item.req_id !== 'p2');
    renderPanels(dataStore);
    const panel = screen.getByRole('region', { name: 'Compared with similar roles' });
    expect(within(panel).getByText(/^Only 1 similar role \(/)).toBeTruthy();
    const screenRate = panel.querySelector('[data-measure="screenRate"]') as HTMLElement;
    expect(within(screenRate).getByRole('button', { name: /^Screen rate: Peer: 50%\. 1 of 1 peers measured/ })).toBeTruthy();
  });

  it('opens every role\'s value and rows for a measure', () => {
    renderPanels();
    const panel = screen.getByRole('region', { name: 'Compared with similar roles' });
    fireEvent.click(within(panel).getByRole('button', { name: /^Screen rate: .*2 of 2 peers measured/ }));
    const request = mockOpenEvidence.mock.calls[0][0];
    expect(request.title).toBe('Screen rate · Operations & Logistics · S1 - I');
    const section = request.sections[0];
    expect(section.shape).toBe('reqSummary');
    expect(section.requisitions.map((item: { reqId: string }) => item.reqId)).toEqual(['r0', 'p1', 'p2']);
    expect(section.requisitions[0].measure.text).toBe('67% · 2 of 3');
    expect(section.rows.map((row: { candidateId: string }) => row.candidateId).sort()).toEqual(['a1', 'a2', 'b1', 'c1']);
  });

  it('draws the rows with enough peers, says too few once, and folds a measure with nothing on either side', () => {
    renderPanels(widePeerStore());
    const panel = screen.getByRole('region', { name: 'Compared with similar roles' });
    expect(within(panel).getByText(/^Against 5 other roles in Operations & Logistics · S1 - I/)).toBeTruthy();
    expect(within(panel).getByText('Middle half of peers')).toBeTruthy();
    const screenRate = panel.querySelector('[data-measure="screenRate"]') as HTMLElement;
    expect(screenRate.querySelector('[data-peer-band]')).toBeTruthy();
    expect(within(screenRate).getByText('50%').className).toContain('font-semibold');
    // Screen rate has no better side: its track stays grey, no green or amber ends.
    expect(screenRate.querySelectorAll('[data-zone]')).toHaveLength(0);
    // No measure here has both a clear better side and a range: no green or amber key.
    expect(within(panel).queryByText('Better than most')).toBeNull();
    // One peer screened: too few for a range. The range line says so; the verdict does not repeat it.
    const firstScreen = panel.querySelector('[data-measure="daysToFirstScreen"]') as HTMLElement;
    expect((firstScreen.querySelector('[data-verdict]') as HTMLElement).textContent).toBe('');
    const range = within(firstScreen).getByRole('button', { name: /^Days to first screen: Median .*1 of 5 peers measured/ });
    expect(range.className).toContain('underline');
    // This role open so far, no peer measured: the row stays, and says no peer data.
    const ttf = panel.querySelector('[data-measure="timeToFill"]') as HTMLElement;
    expect(within(ttf).getByText('60 days so far')).toBeTruthy();
    expect(within(ttf).getByRole('button', { name: /^Time to fill: No peer data\. 0 of 5 peers measured/ }).textContent).toMatch(/^No peer data · 0 of 5 peers/);
    // No offer here or on any peer: one muted line with the reason, still opening every role.
    const accept = panel.querySelector('[data-measure="offerAcceptRate"]') as HTMLElement;
    expect(accept.querySelector('[role="img"]')).toBeNull();
    const line = within(accept).getByRole('button', { name: /^Offer accept rate: No peer data\. 0 of 5 peers measured/ });
    expect(line.textContent).toMatch(/^Offer accept rate · /);
    // The peers' side stays on the folded line: none measured, of how many.
    expect(line.textContent).toMatch(/ · No peer data · 0 of 5 peers$/);
    fireEvent.click(line);
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
  });

  it('colours the bar where better is clear: green past the range on the better side, amber on the worse', () => {
    const dataStore = widePeerStore();
    // Every peer screened, 5 to 25 days after opening: a range for days to first screen, where lower is better.
    dataStore.events = [ev('e1', 'a1', 'r0', 'SCREEN', day(-40)), ...[1, 2, 3, 4, 5].map(n => ev(`e-p${n}`, `c${n}`, `p${n}`, 'SCREEN', day(-90 + n * 5)))];
    renderPanels(dataStore);
    const panel = screen.getByRole('region', { name: 'Compared with similar roles' });
    expect(within(panel).getByText('Better than most')).toBeTruthy();
    expect(within(panel).getByText('Worse than most')).toBeTruthy();
    const firstScreen = panel.querySelector('[data-measure="daysToFirstScreen"]') as HTMLElement;
    const [low, high] = [...firstScreen.querySelectorAll<HTMLElement>('[data-zone]')];
    // Fewer days is better: the green end starts at zero, the amber end runs to the bar's end.
    expect(low.getAttribute('data-zone')).toBe('better');
    expect(low.className).toContain('bg-success');
    expect(low.style.left).toBe('0px');
    expect(high.getAttribute('data-zone')).toBe('worse');
    expect(high.className).toContain('bg-warning');
    expect(high.style.right).toBe('0px');
    expect(within(firstScreen).getByRole('img').getAttribute('aria-label')).toMatch(/; lower is better$/);
    // Screen rate has no better side: grey all the way.
    expect(panel.querySelector('[data-measure="screenRate"] [data-zone]')).toBeNull();
  });

  it('leaves the bar grey when every peer has the same value: no middle half to colour beyond', () => {
    const dataStore = widePeerStore();
    dataStore.events = [ev('e1', 'a1', 'r0', 'SCREEN', day(-40)), ...[1, 2, 3, 4, 5].map(n => ev(`e-p${n}`, `c${n}`, `p${n}`, 'SCREEN', day(-80)))];
    renderPanels(dataStore);
    const panel = screen.getByRole('region', { name: 'Compared with similar roles' });
    expect(panel.querySelector('[data-measure="daysToFirstScreen"] [data-zone]')).toBeNull();
    expect(within(panel).queryByText('Better than most')).toBeNull();
  });

  it('says so when the role records no function', () => {
    const dataStore = store();
    dataStore.requisitions[0] = { ...dataStore.requisitions[0], function: null } as unknown as Requisition;
    render(<MemoryRouter><RolePeerComparison reqId="r0" store={dataStore} asOf={asOf} /></MemoryRouter>);
    expect(screen.getByText('No cohort of similar roles')).toBeTruthy();
  });
});
