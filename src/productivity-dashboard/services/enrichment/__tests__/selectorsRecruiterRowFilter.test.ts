// Who belongs on a recruiter list.
//
// An ATS credits an application to whoever sourced it, and that is routinely
// not a recruiter: Greenhouse credits a referral to the referring employee,
// and a hiring manager who passes a name along is credited with the hire.
// Building the row list from credited ids put employees and hiring managers on
// the Overview leaderboard beside recruiters. Owning a requisition is the only
// evidence an ATS gives that someone recruits.

import { makeRecruiterRowFilter } from '../selectors';
import { Requisition, User, UserRole } from '../../../types';

function user(overrides: Partial<User> & { user_id: string }): User {
  return {
    name: overrides.user_id,
    role: UserRole.Recruiter,
    team: null,
    manager_user_id: null,
    email: null,
    recruiter_status: 'active',
    ...overrides,
  } as User;
}

function req(overrides: Partial<Requisition> & { req_id: string }): Requisition {
  return {
    req_title: 'Engineer',
    recruiter_id: 'rec-owner',
    hiring_manager_id: 'hm-1',
    ...overrides,
  } as Requisition;
}

describe('makeRecruiterRowFilter', () => {
  it('keeps a req owner, even one whose reqs are all closed', () => {
    const users = [user({ user_id: 'rec-owner' })];
    const reqs = [req({ req_id: 'R1', recruiter_id: 'rec-owner' })];
    expect(makeRecruiterRowFilter(users, reqs)('rec-owner')).toBe(true);
  });

  it('keeps a req owner who also hiring-manages a req elsewhere', () => {
    const users = [user({ user_id: 'both' })];
    const reqs = [
      req({ req_id: 'R1', recruiter_id: 'both' }),
      req({ req_id: 'R2', recruiter_id: 'rec-2', hiring_manager_id: 'both' }),
    ];
    expect(makeRecruiterRowFilter(users, reqs)('both')).toBe(true);
  });

  it('drops a credited-only sourcer who owns no requisition', () => {
    const users = [user({ user_id: 'sourcer-1', role: UserRole.Sourcer })];
    const reqs = [req({ req_id: 'R1', recruiter_id: 'rec-owner' })];
    // Credit alone is not evidence of recruiting: the outcome goes to the
    // Unattributed row rather than inventing a person on the leaderboard.
    expect(makeRecruiterRowFilter(users, reqs)('sourcer-1')).toBe(false);
  });

  it('drops the referring employee an ATS credits a referral to', () => {
    const users = [user({ user_id: 'emp-referrer', role: UserRole.HiringManager })];
    const reqs = [req({ req_id: 'R1', recruiter_id: 'rec-owner' })];
    expect(makeRecruiterRowFilter(users, reqs)('emp-referrer')).toBe(false);
  });

  it('drops a hiring manager, and their Greenhouse recruiter-role alias', () => {
    // The backfill mirrors one person into gh-hm-<n> and gh-recruiter-<n>.
    // Neither owns a req, so neither is a row.
    const users = [
      user({ user_id: 'gh-hm-9', name: 'Hiring Manager Beta', role: UserRole.HiringManager }),
      user({ user_id: 'gh-recruiter-9', name: 'Hiring Manager Beta' }),
      user({ user_id: 'gh-recruiter-1', name: 'Real Recruiter' }),
    ];
    const reqs = [req({ req_id: 'R1', recruiter_id: 'gh-recruiter-1', hiring_manager_id: 'gh-hm-9' })];
    const isRow = makeRecruiterRowFilter(users, reqs);
    expect(isRow('gh-hm-9')).toBe(false);
    expect(isRow('gh-recruiter-9')).toBe(false);
    expect(isRow('gh-recruiter-1')).toBe(true);
  });

  it('ignores the active filters: any req in the dataset counts', () => {
    const users = [user({ user_id: 'rec-archive' })];
    // Closed years ago, outside every window the UI can select.
    const reqs = [req({ req_id: 'R1', recruiter_id: 'rec-archive', closed_at: new Date('2019-01-01') })];
    expect(makeRecruiterRowFilter(users, reqs)('rec-archive')).toBe(true);
  });

  it('drops departed and placeholder ids whatever they own', () => {
    const users = [
      user({ user_id: 'rec-gone', recruiter_status: 'disabled' }),
      user({ user_id: 'rec-fake', recruiter_status: 'placeholder' }),
    ];
    const reqs = [
      req({ req_id: 'R1', recruiter_id: 'rec-gone' }),
      req({ req_id: 'R2', recruiter_id: 'rec-fake' }),
      req({ req_id: 'R3', recruiter_id: 'rec-unassigned' }),
    ];
    const isRow = makeRecruiterRowFilter(users, reqs);
    expect(isRow('rec-gone')).toBe(false);
    expect(isRow('rec-fake')).toBe(false);
    expect(isRow('rec-unassigned')).toBe(false);
    expect(isRow(null)).toBe(false);
    expect(isRow(undefined)).toBe(false);
  });

  it('keeps a quiet recruiter — "inactive" is an activity heuristic, not departure', () => {
    const users = [user({ user_id: 'rec-quiet', recruiter_status: 'inactive' })];
    const reqs = [req({ req_id: 'R1', recruiter_id: 'rec-quiet' })];
    expect(makeRecruiterRowFilter(users, reqs)('rec-quiet')).toBe(true);
  });

  it('keeps an owner with no user row at all (CSV imports without a users table)', () => {
    const reqs = [req({ req_id: 'R1', recruiter_id: 'rec-csv' })];
    expect(makeRecruiterRowFilter([], reqs)('rec-csv')).toBe(true);
  });
});
