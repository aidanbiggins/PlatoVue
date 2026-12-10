import type { Requisition, User } from '../types/entities';
import { UserRole } from '../types/entities';
import { openReqManagerIds } from './openReqStatusService';

/**
 * The accounts an admin reviews against the org chart before publishing it:
 * hiring managers (by role, or named on a loaded req). Settings offers these
 * for matching; the reporting-line card matches everyone else by the same
 * rules on the fly, and never re-matches one of these the admin left out.
 */
export function orgReviewAccounts(users: User[], requisitions: Requisition[]): User[] {
  const managerIds = new Set(requisitions.flatMap(req => openReqManagerIds(req).ids));
  return users.filter(user => user.role === UserRole.HiringManager || (!user.user_id.startsWith('gh-') && managerIds.has(user.user_id)));
}
