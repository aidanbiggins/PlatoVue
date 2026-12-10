/**
 * Quality section: a Juicebox week left out (not synced, capped, read while
 * running) is a gap. Its Weeks entry is plain text that says why, and a chart
 * click at a gap opens nothing; a complete week opens its rows.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

import { ProductivityQuality } from '../ProductivityQuality';
import { buildOutreachFacts } from '../productivityRows';
import { USERS, makeCtx, makeReport, makeSnapshot, makeSummary } from '../__fixtures__/productivityFixture';

const mockOpenEvidence = jest.fn();
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence }) }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../../hooks/useOutreach', () => ({ useOutreach: jest.fn(), useOutreachSource: jest.fn() }));
let mockRole: string | null = null;
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ userRole: mockRole }) }));
// The chart as one button per point, each clicking the chart with that point's label.
jest.mock('recharts', () => {
  const Pass = ({ children }: { children?: React.ReactNode }) => <>{children}</>;
  const None = () => null;
  return {
    ResponsiveContainer: Pass,
    LineChart: ({ data, onClick }: { data: Array<{ label: string }>; onClick: (next: { activeLabel: string }) => void }) => (
      <div>
        {data.map(p => (
          <button key={p.label} type="button" data-testid={`chart-point-${p.label}`} onClick={() => onClick({ activeLabel: p.label })} />
        ))}
      </div>
    ),
    CartesianGrid: None,
    Line: None,
    Tooltip: None,
    XAxis: None,
    YAxis: None,
  };
});

function renderQuality() {
  const snapshot = makeSnapshot();
  const summary = makeSummary(snapshot);
  const outreach = buildOutreachFacts(summary, snapshot, USERS);
  const report = makeReport();
  render(<ProductivityQuality report={report} outreach={outreach} summary={summary} ctx={makeCtx(report)} />);
  return screen.getByTestId('quality-replies');
}

describe('ProductivityQuality left-out weeks', () => {
  it('lists a left-out week as plain text with the reason, and a complete week as a button', () => {
    const replies = renderQuality();
    fireEvent.click(within(replies).getByRole('button', { name: /Weeks/ }));
    // Sep 14 was never synced: no button, the reason carried instead.
    expect(within(replies).queryByRole('button', { name: 'Open the rows behind Positive response rate, week of Sep 14' })).toBeNull();
    const gap = within(replies).getByText('Sep 14').closest('[data-no-evidence]') as HTMLElement;
    expect(gap.getAttribute('data-no-evidence')).toMatch(/^Left out: not synced/);
    expect(gap.getAttribute('title')).toBe(gap.getAttribute('data-no-evidence'));
    // Sep 21 is complete: it opens its rows.
    fireEvent.click(within(replies).getByRole('button', { name: 'Open the rows behind Positive response rate, week of Sep 21' }));
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    expect(mockOpenEvidence.mock.calls[0][0].title).toBe('Positive replies · week of Sep 21');
  });

  it('opens nothing for a chart click at a gap, and the week for a click on a point', () => {
    const replies = renderQuality();
    fireEvent.click(within(replies).getByTestId('chart-point-Sep 14'));
    expect(mockOpenEvidence).not.toHaveBeenCalled();
    fireEvent.click(within(replies).getByTestId('chart-point-Sep 21'));
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    expect(mockOpenEvidence.mock.calls[0][0].title).toBe('Positive replies · week of Sep 21');
  });
});

describe('ProductivityQuality over the last 12 weeks', () => {
  // On "This week" the range never holds a week old enough to judge, so the
  // section reads the report's last 12 weeks, whatever the range.
  const pt = (advanced: number, missed: number) => ({
    matured: advanced + missed, advanced, pending: 0,
    advancedIds: Array.from({ length: advanced }, (_, i) => i), missedIds: Array.from({ length: missed }, (_, i) => advanced + i), pendingIds: [],
  });
  it('charts the quality weeks, not the range\'s, and says so', () => {
    const snapshot = makeSnapshot();
    const summary = makeSummary(snapshot);
    const outreach = buildOutreachFacts(summary, snapshot, USERS);
    const base = makeReport();
    const qualityWeeks = [
      { start: new Date(2026, 7, 31).getTime(), end: new Date(2026, 8, 6, 23, 59, 59, 999).getTime(), daysCounted: 7, screenPassThrough: pt(3, 1) },
      { start: new Date(2026, 8, 7).getTime(), end: new Date(2026, 8, 13, 23, 59, 59, 999).getTime(), daysCounted: 7, screenPassThrough: pt(1, 1) },
    ];
    const report = { ...base, weeks: base.weeks.slice(-1), qualityWeeks };
    render(<ProductivityQuality report={report} outreach={outreach} summary={summary} ctx={makeCtx(report)} spanLabel="Sep 28 – Sep 30, 2026" subject="the team" />);
    expect(screen.getByText('Last 12 weeks')).toBeTruthy();
    const screens = screen.getByTestId('quality-screens');
    expect(within(screens).getByTestId('chart-point-Aug 31')).toBeTruthy();
    expect(within(screens).getByTestId('chart-point-Sep 7')).toBeTruthy();
    // Over the whole window: 4 of 6 judged screens advanced.
    expect(screen.getByRole('button', { name: /Screen pass-through over the last 12 weeks, 67%, 4 of 6 judged/ })).toBeTruthy();
  });
});

describe('ProductivityQuality empty cards', () => {
  function LocationProbe() {
    const location = useLocation();
    return <div data-testid="location">{location.pathname}</div>;
  }
  function renderNotConnected() {
    const snapshot = makeSnapshot([], false);
    const summary = makeSummary(snapshot);
    const outreach = buildOutreachFacts(summary, snapshot, USERS);
    const report = makeReport({ maturityDays: null });
    render(
      <MemoryRouter initialEntries={['/diagnose/activity']}>
        <Routes>
          <Route path="*" element={<><ProductivityQuality report={report} outreach={outreach} summary={summary} ctx={makeCtx(report)} spanLabel="Sep 1 – Sep 30, 2026" subject="the team" /><LocationProbe /></>} />
        </Routes>
      </MemoryRouter>,
    );
    return summary;
  }

  afterEach(() => { mockRole = null; });

  it('gives an admin the way to Juicebox settings when Juicebox is not connected', () => {
    mockRole = 'admin';
    const summary = renderNotConnected();
    expect(summary.status.kind).toBe('not_connected');
    fireEvent.click(within(screen.getByTestId('quality-replies')).getByRole('button', { name: 'Juicebox settings' }));
    expect(screen.getByTestId('location').textContent).toBe('/settings/integrations/juicebox');
  });

  it('gives a member no settings action, and says why pass-through cannot be judged yet', () => {
    mockRole = 'member';
    renderNotConnected();
    expect(screen.queryByRole('button', { name: 'Juicebox settings' })).toBeNull();
    expect(within(screen.getByTestId('quality-screens')).getByText('Too early to judge: screens in these weeks have not had time to reach an HM screen.')).toBeTruthy();
  });

  it('leaves the pass-through card out when no screen is recorded; the page notice says why', () => {
    // A card that could only say "needs recorded screens" is dropped, and the
    // positive response rate card takes the row.
    mockRole = 'member';
    const snapshot = makeSnapshot([], false);
    const summary = makeSummary(snapshot);
    const outreach = buildOutreachFacts(summary, snapshot, USERS);
    const note = 'Screens are unknown: this data has no recruiter screen interviews.';
    const report = makeReport({ recorded: { screens: false, hm_screens: true, full_loops: true }, unknownNote: note });
    render(
      <MemoryRouter initialEntries={['/diagnose/activity']}>
        <ProductivityQuality report={report} outreach={outreach} summary={summary} ctx={makeCtx(report)} spanLabel="Sep 1 – Sep 30, 2026" subject="the team" />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId('quality-screens')).toBeNull();
    expect(screen.queryByText('Screen pass-through')).toBeNull();
    expect(screen.getByText('Positive response rate', { selector: 'h3, h4, p, span, div' })).toBeTruthy();
  });
});
