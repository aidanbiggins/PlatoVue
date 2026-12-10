/**
 * Where a link to one role, person, candidate, team or department goes. Each
 * destination is a page that owns that entity; only ids travel in the
 * address, never names.
 *
 * - Role: the role page under Open Req Status (/open-req-status/<reqId>).
 * - Hiring manager: their own page (/diagnose/hiring-managers/<id>). It reads
 *   the id from the address and never writes the master Hiring managers
 *   filter. An old /diagnose/hiring-managers?hm=<id> link lands there too.
 * - Recruiter: the recruiter page (/diagnose/recruiter/<id>).
 * - Interviewer: the Interviewers page's single-interviewer view
 *   (?view=self&person=), or the calendar narrowed to them (?interviewer=).
 * - Candidate: one application's page (/candidates/<candidateId>). Only the
 *   application id travels: never a name and never the ATS person id. An id
 *   that holds a person (a CSV id that looks like an email or has a space in
 *   it, the import's own rule) gets no address at all.
 * - Team: Leader View scoped to one person in the org chart (/leader?orgRoot=).
 * - Department: Leader View scoped to one department (/leader?dept=), the
 *   requisition's department as Leader View's Teams table groups it. From
 *   inside Leader View the leader it is on and its grouping come along.
 *
 * Placeholder ids ("gh-hm-unknown", "rec-unassigned", …) are never linked:
 * `linkablePersonId` says so.
 */

import { format } from 'date-fns';
import { getNavigationPath, getPathFromTab, pathIdAfter } from './routes';
import { isPlaceholderRecruiterId } from '../services/enrichment/selectors';
import { usableIdCell } from '../services/importNamespaceId';

const OPEN_REQ_STATUS_PATH = getPathFromTab('open-req-status');
const HIRING_MANAGERS_PATH = getPathFromTab('hiring-managers');
const CANDIDATES_PATH = getPathFromTab('candidate');
const LEADER_VIEW_PATH = getPathFromTab('leader-view');

/** The role page for one requisition. */
export function rolePath(reqId: string): string {
  return `${OPEN_REQ_STATUS_PATH}/${encodeURIComponent(reqId)}`;
}

/** The requisition id a role-page address names, or null for Open Req Status itself. */
export function roleIdFromPath(pathname: string): string | null {
  return pathIdAfter(OPEN_REQ_STATUS_PATH, pathname);
}

/** One hiring manager's page. */
export function hiringManagerPath(hmId: string): string {
  return `${HIRING_MANAGERS_PATH}/${encodeURIComponent(hmId)}`;
}

/** The hiring manager id a hiring-manager page's address names, or null for the Hiring managers page itself. */
export function hiringManagerIdFromPath(pathname: string): string | null {
  return pathIdAfter(HIRING_MANAGERS_PATH, pathname);
}

/** The recruiter page for one recruiter. */
export function recruiterPath(recruiterId: string): string {
  return getNavigationPath('recruiter', { recruiterId });
}

/** The Interviewers page's single-interviewer view for one person. */
export function interviewerPath(interviewerId: string): string {
  return `${getPathFromTab('interviewers')}?view=self&person=${encodeURIComponent(interviewerId)}`;
}

/** The interview calendar narrowed to one interviewer, on the week given (else this week). */
export function calendarInterviewerPath(interviewerId: string, week?: Date): string {
  const params = new URLSearchParams();
  if (week) params.set('week', format(week, 'yyyy-MM-dd'));
  params.set('interviewer', interviewerId);
  return `${getPathFromTab('interview-calendar')}?${params.toString()}`;
}

/**
 * One application's page, or null when the id must not travel in an address:
 * blank, or one the import treats as a person (an email, or text with a space
 * in it; services/icimsCsvShared `usableIdCell`).
 */
export function candidatePath(candidateId: string | null | undefined): string | null {
  if (!candidateId || usableIdCell(candidateId) !== candidateId) return null;
  return `${CANDIDATES_PATH}/${encodeURIComponent(candidateId)}`;
}

/** The candidate id a candidate page's address names, or null when it names none (or one that may not travel). */
export function candidateIdFromPath(pathname: string): string | null {
  const id = pathIdAfter(CANDIDATES_PATH, pathname);
  return id !== null && candidatePath(id) !== null ? id : null;
}

/** What a department link made on Leader View keeps of it: the leader (orgRoot, orgDepth) and the open roles' grouping. */
const LEADER_SCOPE_PARAMS = ['orgRoot', 'orgDepth', 'group'] as const;

/**
 * Leader View scoped to one department (the requisition's department, as its
 * Teams table groups them). `here` is the page the link is on: on Leader View
 * the department is taken inside the leader that page shows, so its leader
 * and grouping carry over; from any other page it is the department alone.
 */
export function departmentPath(name: string, here?: { pathname: string; search: string }): string {
  let path = `${LEADER_VIEW_PATH}?dept=${encodeURIComponent(name)}`;
  if (here && here.pathname.replace(/\/+$/, '') === LEADER_VIEW_PATH) {
    const current = new URLSearchParams(here.search);
    for (const key of LEADER_SCOPE_PARAMS) {
      const value = current.get(key);
      if (value) path += `&${key}=${encodeURIComponent(value)}`;
    }
  }
  return path;
}

/** Leader View scoped to one person in the published org chart and their whole reporting chain. */
export function teamPath(orgNodeId: string): string {
  return `${LEADER_VIEW_PATH}?orgRoot=${encodeURIComponent(orgNodeId)}`;
}

/** An id a person link may carry: present, and not a placeholder the ATS pull emits for "nobody". */
export function linkablePersonId(id: string | null | undefined): id is string {
  return !isPlaceholderRecruiterId(id);
}
