// Ship gate 2026-09-30: a person with two records (one email) whose goals sit on both records.
import { buildTeamGoalFigures } from '../useTeamGoalFigures';
import { parseDayKey, sumTargets } from '../../services/teamGoals';
import type { TeamGoalRevision } from '../../services/teamGoals';
import { GOAL_MEASURES } from '../../types/teamGoalTypes';
import type { GoalMeasure } from '../../types/teamGoalTypes';
import { measureRecruiterProductivity } from '../../services/recruiterProductivityService';
import { req, cand, CONFIG, USERS, RANGE_NOW, ASOF, sep } from '../../services/__fixtures__/productivityFixtures';
import { CandidateDisposition, RequisitionStatus, UserRole } from '../../types/entities';

jest.mock('../useTeamGoals', () => ({ useTeamGoals: jest.fn() }));

const day = (key: string) => parseDayKey(key) as Date;
function peopleRevision(n: number, from: string, to: string | null, byPerson: Record<string, Partial<Record<GoalMeasure, number>>>): TeamGoalRevision {
  const people = new Map(Object.entries(byPerson).map(([id, raw]) => [id,
    Object.fromEntries(GOAL_MEASURES.map(m => [m, { raw: raw[m] ?? null, weighted: null }])) as TeamGoalRevision['targets']]));
  return { revision: n, effectiveFrom: from, effectiveTo: to, label: null, updatedBy: 'a', updatedAt: '2026-09-01T00:00:00', targets: sumTargets(people.values()), people, peopleCounted: people.size };
}

it('reads a merged person\'s goal as the sum of every record\'s, matching the Team goal under their selection', () => {
  // Ana: rec-1 (Recruiter) and rec-1s (Sourcer), one email. Goals were entered on both records
  // (production shows them as two rows, so the editor listed both).
  const users = USERS.map(u => (u.user_id === 'rec-1' ? { ...u, email: 'ana@co.test' } : u))
    .concat([{ user_id: 'rec-1s', name: 'Ana Recruiter', role: UserRole.Sourcer, team: 'TA', manager_user_id: null, email: 'ana@co.test' } as any]);
  const own = req({ req_id: 'own', recruiter_id: 'rec-1', status: RequisitionStatus.Closed, closed_at: sep(4) });
  const closed = req({ req_id: 'closed', recruiter_id: 'rec-2', status: RequisitionStatus.Closed, closed_at: sep(4) });
  const hire = cand({ candidate_id: 'h', req_id: 'closed', disposition: CandidateDisposition.Hired, is_hire: true, hired_at: sep(3), applied_at: new Date(2026, 0, 1), sourced_by_id: 'rec-1s', is_prospect: true, source: 'Sourced' as any, normalized_source_category: 'Sourced' });
  const report = measureRecruiterProductivity({ requisitions: [own, closed], candidates: [hire], events: [], users, config: CONFIG, complexityScores: new Map(), filters: { ...RANGE_NOW, recruiterIds: ['rec-1s'] }, asOf: ASOF });
  const goals = { status: 'ready' as const, message: null, local: false, revisions: [peopleRevision(1, '2026-08-31', null, { 'rec-1': { hires: 1 }, 'rec-1s': { hires: 2 } })] };
  const figures = buildTeamGoalFigures(goals, {
    range: { start: new Date(report.range.start), end: new Date(report.range.end) },
    countedThrough: new Date(report.range.countedThrough), mode: 'raw',
    selectedPeople: report.selection?.length ? (report.selectionUserIds ?? report.selection) : null,
    atsNarrowedBy: [], outreachWeeks: [], thisWeekStart: null, nextWeekStart: null,
  }, day('2026-09-09'));
  const row = report.rows[0];
  const personGoal = figures.goalFor!.range(row.userIds ?? [row.key], 'hires');
  const teamGoal = figures.figures.hires;
  expect(row.userIds).toEqual(['rec-1', 'rec-1s']);
  expect(personGoal?.target ?? null).toBe(teamGoal?.target ?? null);
  expect(personGoal?.target).toBeGreaterThan(figures.goalFor!.range(row.key, 'hires')?.target ?? 0);
});
