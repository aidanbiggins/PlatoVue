/**
 * Hiring blueprint: the reqs it is based on link their role and hiring
 * manager, a recruiter with room links their page, a past interviewer links
 * theirs, and a saved blueprint's req links its role. Rows and lines still
 * open what they opened; a missing manager stays text.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { BlueprintComparables } from '../BlueprintSources';
import { BlueprintTeamPeople } from '../BlueprintTeamLoad';
import { SavedBlueprintsList } from '../BlueprintSaved';
import type { SavedBlueprint } from '../../../../services/blueprint/savedBlueprints';
import type { TeamLoadRow } from '../../../../services/blueprint/teamLoad';

let location: { pathname: string; search: string; state: unknown } | null = null;
function Probe() {
  const here = useLocation();
  location = { pathname: here.pathname, search: here.search, state: here.state };
  return null;
}
function renderAt(node: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={['/plan/blueprint']}>
      <Routes><Route path="*" element={<>{node}<Probe /></>} /></Routes>
    </MemoryRouter>,
  );
}
beforeEach(() => { location = null; });

describe('BlueprintComparables', () => {
  const row = (reqId: string, title: string, hiringManagerId: string | null, manager: string) => ({
    reqId, title, manager, hiringManagerId, hires: 2, medianFillDays: 40, sources: ['Referral'], firstStartMs: 0, lastHireMs: Date.UTC(2026, 5, 1), hireIds: ['h1'],
  });

  it("the role and its hiring manager open their pages; the row still opens the req's hires; no manager stays text", () => {
    const onOpen = jest.fn();
    renderAt(<BlueprintComparables rows={[row('R1', 'Build Engineer', 'gh-hm-8', 'Hal Manager'), row('R2', 'Cloud Engineer', null, '–')]} onOpen={onOpen} />);
    const table = screen.getByRole('table');
    fireEvent.click(within(table).getByRole('button', { name: 'Build Engineer' }));
    expect(location?.pathname).toBe('/open-req-status/R1');
    expect((location?.state as { fromLabel?: string }).fromLabel).toBe('Hiring blueprint');
    fireEvent.click(within(table).getByRole('button', { name: 'Hal Manager' }));
    expect(location?.pathname).toBe('/diagnose/hiring-managers/gh-hm-8');
    expect(onOpen).not.toHaveBeenCalled();

    fireEvent.click(within(table).getByText('Hal Manager').closest('tr')!.querySelector('td:nth-child(2)')!);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(within(table).getByText('–').closest('button')).toBeNull();
  });
});

describe('BlueprintTeamPeople', () => {
  it('a recruiter with room and a past interviewer open their pages; the interviewer line still opens who they sat with', () => {
    const onOpenSitter = jest.fn();
    const rows = [{ step: 'ONSITE', who: 'interviewers', from: 'cohort', sitters: [{ userId: 'int-1', candidates: 3 }] }] as unknown as TeamLoadRow[];
    renderAt(
      <BlueprintTeamPeople
        rows={rows}
        recruiters={[{ id: 'rec-1', name: 'Rae Recruiter', headroomScreens: 4, rolesLikeThis: 1, emptyWeek: false }]}
        nameOf={() => 'Ivy Interviewer'}
        onOpenSitter={onOpenSitter}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Rae Recruiter' }));
    expect(location?.pathname).toBe('/diagnose/recruiter/rec-1');
    fireEvent.click(screen.getByRole('button', { name: 'Ivy Interviewer' }));
    expect(`${location?.pathname}${location?.search}`).toBe('/diagnose/interviewers?view=self&person=int-1');
    expect(onOpenSitter).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Ivy Interviewer: 3 candidates' }));
    expect(onOpenSitter).toHaveBeenCalledWith('int-1');
  });
});

describe('SavedBlueprintsList', () => {
  it("a saved blueprint's req opens its role page; the row still opens the blueprint", () => {
    const onOpen = jest.fn();
    const saved = {
      id: 'b1', name: 'Q3 builds', reqId: 'R1', createdBy: 'u1', createdAt: new Date('2026-09-01T00:00:00Z'),
      summary: { hires: 1, status: 'on-track', target: null, timing: { date: '2026-12-01' }, role: { title: 'Build Engineer' } },
    } as unknown as SavedBlueprint;
    renderAt(
      <SavedBlueprintsList
        saved={[saved]} error={null} openedId={null} compareIds={[]}
        nameOf={() => 'Ada Admin'} reqTitleOf={() => 'Build Engineer'}
        canChange={() => false} onOpen={onOpen} onToggleCompare={jest.fn()} onDelete={jest.fn(async () => undefined)}
      />,
    );
    const table = screen.getByRole('table');
    fireEvent.click(within(table).getByRole('button', { name: 'Build Engineer' }));
    expect(location?.pathname).toBe('/open-req-status/R1');
    expect(onOpen).not.toHaveBeenCalled();

    fireEvent.click(within(table).getByText('Q3 builds'));
    expect(onOpen).toHaveBeenCalledTimes(1);
    // The author is not a recruiter, hiring manager or interviewer page.
    expect(within(table).getByText('Ada Admin').closest('button')).toBeNull();
  });
});
