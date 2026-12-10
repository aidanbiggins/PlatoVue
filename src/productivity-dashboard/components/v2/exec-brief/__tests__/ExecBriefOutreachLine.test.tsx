/**
 * The outreach line in both weekly reports, on screen.
 *
 * The TA brief prints it under What Changed with the arrow its change
 * carries, in the deterministic brief and beside the AI's insights alike,
 * and it opens last week's Juicebox rows for the brief's own numbers; with
 * no pipeline change to list, What Changed names the pipeline. The hiring
 * update prints it under last week's activity with a caption; in the app it
 * opens the rows for the update's numbers, on the public page (no handler)
 * it is text. With no line, the update says why in the app, and nothing at
 * all when Juicebox is not connected.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ExecBriefModal } from '../ExecBriefModal';
import { OUTREACH_CAPTION, WeeklyHiringUpdateView } from '../WeeklyHiringUpdateView';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { execBriefOutreachOf } from '../../../../services/execReportService';
import { withWeeklyOutreach, type WeeklyHiringUpdatePack } from '../../../../services/weeklyHiringUpdateService';
import type { WeeklyOutreachFacts } from '../../../../services/weeklyOutreachLine';
import type { ExecReportFactPack } from '../../../../types/execReportTypes';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, userRole: 'member', canViewCandidateNames: false }) }));
jest.mock('recharts', () => {
  const R = jest.requireActual('react');
  const Pass = ({ children }: { children?: React.ReactNode }) => R.createElement('div', null, children);
  return { ResponsiveContainer: Pass, BarChart: Pass, LineChart: Pass, Bar: () => null, Line: () => null, Cell: () => null, CartesianGrid: () => null, XAxis: () => null, YAxis: () => null, Tooltip: () => null };
});

const OK: WeeklyOutreachFacts = {
  state: 'ok', weekOf: '2026-08-31', contacted: 1012, priorWeeksCompared: 4, priorAvgContacted: 1236, changePct: -18,
  repliedSoFar: 94, positiveSoFar: 21, stillInSequences: 550, agentAuto: 610, agentAutoPct: 60, firstWeekSynced: false, mayBeIncomplete: false, recruiterScoped: false, note: null,
};
const BRIEF_LINE = 'Outreach (Juicebox): 1,012 put into outreach in the week of Aug 31, down 18% on the 4-week average of 1,236; 60% by agents with no one approving.';
const UPDATE_LINE = 'Outreach (Juicebox): 1,012 people put into outreach last week, 18% below the 4-week average of 1,236. 94 have replied so far, 21 positive. Agents put 610 of them into outreach with no one approving.';

const briefPack = (o: Partial<ExecReportFactPack> = {}): ExecReportFactPack => ({
  meta: { computed_at: new Date('2026-09-08T09:00:00Z'), confidence: 'HIGH', blocked_sections: [], scope: undefined },
  export_meta: {
    org_name: 'Test Org', org_id: 'org-1', generated_at: '2026-09-08T09:00:00.000Z', blocked_sections: [], limited_sections: [],
    data_window: { start_date: '2026-06-01', end_date: '2026-09-07', days: 98 }, sample_sizes: { total_reqs: 12, total_candidates: 90, total_hires: 3, total_offers: 4 },
    format_version: '1.0',
  },
  on_track: { verdict: 'ON_TRACK', kpis: [], verdict_reason: '' },
  attention: { p0_count: 0, p1_count: 0, stale_count: 0, items: [] },
  risk: { total_at_risk: 0, by_failure_mode: {}, items: [] },
  changes: { available: true, deltas: [] },
  whatif: { scenario_previews: [] },
  bottleneck: { diagnosis: 'HEALTHY', recommendation: '', evidence: [] },
  ...o,
} as unknown as ExecReportFactPack);

const renderBrief = (factPack: ExecReportFactPack, onOutreachEvidence?: (report: 'update' | 'brief') => void, hiringUpdate?: WeeklyHiringUpdatePack) => render(
  <DataMaskingProvider><ExecBriefModal isOpen onClose={jest.fn()} factPack={factPack} onOutreachEvidence={onOutreachEvidence} hiringUpdate={hiringUpdate} /></DataMaskingProvider>,
);

beforeEach(() => localStorage.setItem('dataMaskingEnabled', 'false'));

describe('the TA brief on screen', () => {
  it('prints the line under What Changed and opens last week\'s rows from it', () => {
    const open = jest.fn();
    renderBrief(briefPack({ outreach: execBriefOutreachOf(OK) }), open);
    const line = screen.getByTestId('brief-outreach-line');
    expect(line.textContent).toBe(BRIEF_LINE);
    expect(line.tagName).toBe('BUTTON');
    expect(line.className).toContain('min-h-[44px]');
    fireEvent.click(line);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('brief');
  });

  it('names the pipeline in What Changed\'s empty state when the line sits under it', () => {
    const { unmount } = renderBrief(briefPack({ outreach: execBriefOutreachOf(OK) }));
    expect(screen.getByText('No material pipeline changes this week.')).toBeTruthy();
    expect(screen.queryByText(/^No material changes this week/)).toBeNull();
    unmount();
    renderBrief(briefPack());
    expect(screen.getByText('No material changes this week')).toBeTruthy();
    expect(screen.queryByText(/pipeline changes/)).toBeNull();
  });

  it('keeps the line beside the AI insights', () => {
    renderBrief(briefPack({
      outreach: execBriefOutreachOf(OK),
      ai_narration: { headline: 'Hiring holds steady', executive_summary: 'Three hires landed.', key_asks: [], caveats: [], validated: true },
    }));
    expect(screen.getByText('AI Insights')).toBeTruthy();
    expect(screen.getByTestId('brief-outreach-line').textContent).toBe(BRIEF_LINE);
  });

  it('has no line when the brief carries none', () => {
    renderBrief(briefPack());
    expect(screen.queryByTestId('brief-outreach-line')).toBeNull();
    expect(screen.queryByText(/Juicebox/)).toBeNull();
  });
});

const updatePack = (): WeeklyHiringUpdatePack => ({
  generatedAt: new Date(2026, 8, 8, 9),
  window: { asOf: new Date(2026, 8, 8, 9), lastWeekStart: new Date(2026, 7, 31), lastWeekEnd: new Date(2026, 8, 6, 23, 59, 59), thisWeekStart: new Date(2026, 8, 7), lastWeekLabel: 'Aug 31 – Sep 6' },
  hires: { monthly: [], lastClosedMonth: null, sinceAnchor: null, weekly: [], recordWeek: null, lastWeek: 2, thisWeekToDate: 0 },
  activity: { recruiterScreens: 4, teamScreens: 3, interviews: 2, applicationsReceived: 9 },
  rolesFilled: { total: 0, rows: [], groups: [] },
  offers: { liveNow: 3, weeksCompared: 26, maxPriorWeeks: 5, maxPriorWeekStart: null, isHighestInWindow: false, unplaceableOffers: 0 },
  pipelinePushes: [],
  narrative: {
    month: null, sinceAnchor: null, recordWeek: null,
    week: 'Last week closed at 2 hires. This week is at 0 so far.',
    activity: 'Last week: 4 recruiter screens, 3 team screens, 2 interviews, 9 applications received.',
    offers: 'Offers out: 3 live now, below the 26-week high of 5.',
  },
});

describe('the hiring update on screen', () => {
  it('opens the rows for the update\'s own numbers from the modal', () => {
    const open = jest.fn();
    renderBrief(briefPack({ outreach: execBriefOutreachOf(OK) }), open, withWeeklyOutreach(updatePack(), OK));
    fireEvent.click(screen.getByRole('button', { name: 'Hiring update' }));
    fireEvent.click(screen.getByRole('button', { name: UPDATE_LINE }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('update');
  });

  it('prints the line under last week\'s activity with its caption, and opens the rows in the app', () => {
    const open = jest.fn();
    render(<WeeklyHiringUpdateView pack={withWeeklyOutreach(updatePack(), OK)} onOutreachClick={open} />);
    const block = screen.getByTestId('hiring-update-outreach');
    const line = within(block).getByRole('button', { name: UPDATE_LINE });
    expect(line.className).toContain('min-h-[44px]');
    expect(within(block).getByText(OUTREACH_CAPTION)).toBeTruthy();
    fireEvent.click(line);
    expect(open).toHaveBeenCalledTimes(1);
    const headline = screen.getByTestId('hiring-update-headline');
    expect(headline.textContent!.indexOf('Last week: 4 recruiter screens')).toBeLessThan(headline.textContent!.indexOf('Outreach (Juicebox)'));
  });

  it('is text on the public page, where there are no rows to open', () => {
    render(<WeeklyHiringUpdateView pack={withWeeklyOutreach(updatePack(), OK)} />);
    expect(screen.getByText(UPDATE_LINE).tagName).toBe('P');
    expect(screen.queryByRole('button', { name: UPDATE_LINE })).toBeNull();
  });

  it('says why there is no line, except when Juicebox is not connected', () => {
    const note = 'Juicebox outreach has no role, so Business unit does not narrow it. Outreach is left out of this report while that filter is on.';
    const filtered = { ...OK, state: 'filtered_out' as const, weekOf: null, contacted: null, note };
    const { unmount } = render(<WeeklyHiringUpdateView pack={withWeeklyOutreach(updatePack(), filtered)} />);
    expect(screen.getByTestId('hiring-update-outreach-note').textContent).toBe(note);
    expect(screen.queryByTestId('hiring-update-outreach')).toBeNull();
    unmount();

    const { container, unmount: unmount2 } = render(<WeeklyHiringUpdateView pack={withWeeklyOutreach(updatePack(), { ...OK, state: 'not_connected', weekOf: null, contacted: null })} />);
    expect(container.textContent).not.toMatch(/Juicebox|outreach/i);
    unmount2();

    const { container: plain } = render(<WeeklyHiringUpdateView pack={updatePack()} />);
    expect(plain.textContent).not.toMatch(/Juicebox|outreach/i);
  });
});
