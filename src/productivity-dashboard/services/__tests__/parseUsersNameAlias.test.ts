/**
 * Bug reproduction: Users CSV "name" column gets hijacked by candidate_name alias.
 *
 * The COLUMN_ALIASES for 'candidate_name' includes bare 'name' as an alias.
 * When parseUsers processes the Users CSV, normalizeColumnName renames
 * the "name" header to "candidate_name", so raw.name is undefined
 * and every user ends up with name: '' in the database.
 *
 * On the Hiring Managers tab, hmName is empty, so only team (function)
 * is visible — causing the "shows function instead of HM name" bug.
 */
import { parseUsers } from '../csvParser';

describe('parseUsers — name column alias collision', () => {
  const USER_CSV = [
    'user_id,name,role,team,manager_user_id,email',
    'michael_chang,Michael Chang,HiringManager,Product,,michael.chang@company.com',
    'sarah_chen,Sarah Chen,Recruiter,TA Team,,sarah.chen@company.com',
  ].join('\n');

  it('should preserve user names from the "name" column', () => {
    const result = parseUsers(USER_CSV);

    expect(result.data).toHaveLength(2);
    expect(result.data[0].name).toBe('Michael Chang');
    expect(result.data[1].name).toBe('Sarah Chen');
  });

  it('should not map "name" to candidate_name', () => {
    const result = parseUsers(USER_CSV);

    // If the bug is present, name will be '' because raw.name is undefined
    // (it was renamed to raw.candidate_name by normalizeColumnName)
    for (const user of result.data) {
      expect(user.name).not.toBe('');
    }
  });
});
