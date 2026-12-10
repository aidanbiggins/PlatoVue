/**
 * EntityLink — the one link to the page of one thing: a role, a recruiter, a
 * hiring manager, an interviewer, a candidate, a department or a team.
 *
 *   <EntityLink kind="hm" id={req.hiring_manager_id} from="Recruiter">{name}</EntityLink>
 *
 * It renders InAppLink and goes to the address routes/entityPaths gives the
 * thing, with router state { from: this page's path and query, fromLabel },
 * so the page it opens can say "Back to <from>". Only ids travel in the
 * address; the children are what the reader sees.
 *
 * Plain children, no link, when:
 *  - the id is missing or a placeholder ("gh-hm-unknown", "rec-unassigned"),
 *  - a candidate id may not travel in an address (candidatePath says null),
 *  - links are off: inside <EntityLinksOff> (a shared link, an export, the
 *    public landing), or outside a router,
 *  - the reader may not open that page (member access: the same page grants
 *    and fixed filters the sidebar and the finder apply),
 *  - it is the page the reader is on (a second history entry for it would
 *    only make Back return to the same page).
 *
 * On Leader View a department link keeps the leader the page is on
 * (routes/entityPaths departmentPath).
 *
 * A click stops there: inside a clickable table row the link navigates and
 * the row's own click (its drawer) does not also fire; any other click on
 * the row still opens the row.
 *
 * A person's name (recruiter, hiring manager, interviewer), linked or plain,
 * carries their id for the reporting-line card (common/ReportingLineHover).
 */
import React, { createContext, useContext } from 'react';
import { useInRouterContext, useLocation, useNavigate } from 'react-router-dom';
import { InAppLink } from './InAppLink';
import { useMemberAccess } from '../../../hooks/dashboardContextObject';
import { canOpenPage } from '../../../services/memberAccessRules';
import {
  candidatePath,
  departmentPath,
  hiringManagerPath,
  interviewerPath,
  linkablePersonId,
  recruiterPath,
  rolePath,
  teamPath,
} from '../../../routes/entityPaths';
import type { EntityPageFrom } from '../entity/entityBack';
import { personLineProps, useReportingLinesOn, type PersonLineProps } from './personLine';

export type EntityKind = 'role' | 'recruiter' | 'hm' | 'interviewer' | 'candidate' | 'department' | 'team';

/**
 * The address of one thing's page, or null when it has none it may be linked
 * to. `here` is the page the link is on (a department link on Leader View
 * keeps that page's leader).
 */
export function entityPath(kind: EntityKind, id: string | null | undefined, here?: { pathname: string; search: string }): string | null {
  if (!id || !id.trim()) return null;
  switch (kind) {
    case 'role': return rolePath(id);
    case 'recruiter': return linkablePersonId(id) ? recruiterPath(id) : null;
    case 'hm': return linkablePersonId(id) ? hiringManagerPath(id) : null;
    case 'interviewer': return linkablePersonId(id) ? interviewerPath(id) : null;
    case 'candidate': return candidatePath(id);
    case 'department': return departmentPath(id, here);
    case 'team': return teamPath(id);
    default: return null;
  }
}

/** The page each kind opens, by the id member access grants it under (the finder's and the shell's). */
export const ENTITY_PAGE_NAV_ID: Record<EntityKind, string> = {
  role: 'tab:open-req-status',
  candidate: 'tab:open-req-status',
  recruiter: 'diagnose:recruiter',
  hm: 'diagnose:hiring-managers',
  interviewer: 'diagnose:interviewers',
  department: 'tab:leader-view',
  team: 'tab:leader-view',
};

/** Whether this reader may open the page a kind of thing links to. True with no member access (an admin, or no provider). */
export function useEntityPageOpen(kind: EntityKind): boolean {
  return canOpenPage(useMemberAccess(), ENTITY_PAGE_NAV_ID[kind]);
}

/**
 * The query keys that name the thing on a page whose address carries one;
 * the rest of a query is how it is viewed (dates, grouping, depth).
 */
const IDENTITY_PARAMS: Partial<Record<EntityKind, readonly string[]>> = {
  department: ['dept', 'orgRoot'],
  team: ['orgRoot', 'dept'],
  interviewer: ['view', 'person'],
};

/** Whether `path` is the page the reader is on: the same path, and the same thing named in its query. */
export function isCurrentEntityPage(kind: EntityKind, path: string, here: { pathname: string; search: string }): boolean {
  const [pathname, query = ''] = path.split('?');
  if (pathname !== here.pathname) return false;
  const target = new URLSearchParams(query);
  const current = new URLSearchParams(here.search);
  return (IDENTITY_PARAMS[kind] ?? []).every(key => (target.get(key) ?? '') === (current.get(key) ?? ''));
}

const EntityLinksContext = createContext(true);

/** Everything inside renders entity names as plain text: shared links, exports, the public landing. */
export function EntityLinksOff({ children }: { children: React.ReactNode }) {
  return <EntityLinksContext.Provider value={false}>{children}</EntityLinksContext.Provider>;
}

/** Whether entity names link here (false inside EntityLinksOff). */
export function useEntityLinksOn(): boolean {
  return useContext(EntityLinksContext);
}

export interface EntityLinkProps {
  kind: EntityKind;
  id: string | null | undefined;
  /** This page's name, for the opened page's "Back to <from>". Without it, Back steps back in the history. */
  from?: string;
  children: React.ReactNode;
  className?: string;
  /** `quiet` (default) for a name; `primary` for an action ("Open role"). */
  tone?: 'quiet' | 'primary';
  'aria-label'?: string;
  title?: string;
}

const PERSON_KINDS: ReadonlySet<EntityKind> = new Set(['recruiter', 'hm', 'interviewer']);

/** The reporting-line marker for a person's name; nothing for a role, candidate, department or team, or outside the layer. */
function personLine(kind: EntityKind, id: string | null | undefined, on: boolean): PersonLineProps {
  return PERSON_KINDS.has(kind) && linkablePersonId(id) ? personLineProps(id, on) : {};
}

function PlainName({ children, className, line }: { children: React.ReactNode; className?: string; line?: PersonLineProps }) {
  return className || line?.['data-person-line'] ? <span className={className} {...line}>{children}</span> : <>{children}</>;
}

export function EntityLink({ kind, id, children, className, ...rest }: EntityLinkProps) {
  const on = useEntityLinksOn();
  const inRouter = useInRouterContext();
  const pageOpen = useEntityPageOpen(kind);
  const line = personLine(kind, id, useReportingLinesOn() && on);
  if (!on || !inRouter || !pageOpen || !entityPath(kind, id)) return <PlainName className={className} line={line}>{children}</PlainName>;
  return <EntityLinkButton kind={kind} id={id} className={className} line={line} {...rest}>{children}</EntityLinkButton>;
}

function EntityLinkButton({ kind, id, from, children, className, tone, title, line, 'aria-label': ariaLabel }: EntityLinkProps & { line: PersonLineProps }) {
  const navigate = useNavigate();
  const location = useLocation();
  const path = entityPath(kind, id, location);
  if (!path || isCurrentEntityPage(kind, path, location)) return <PlainName className={className} line={line}>{children}</PlainName>;
  const marked = !!line['data-person-line'];
  return (
    <InAppLink
      {...line}
      tone={tone}
      className={className}
      // The reporting-line card takes the hover; a native title would sit on top of it.
      title={marked ? undefined : title}
      aria-label={ariaLabel}
      onClick={(event) => {
        // A link inside a clickable row opens its page, not also the row's drawer.
        event.stopPropagation();
        const state: EntityPageFrom | undefined = from ? { from: `${location.pathname}${location.search}`, fromLabel: from } : undefined;
        navigate(path, state ? { state } : undefined);
      }}
    >
      {children}
    </InAppLink>
  );
}

export default EntityLink;
