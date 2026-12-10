/**
 * Where a person's name on the calendar leads: an interviewer to their
 * Interviewer view on Interviewers (load, scorecards, votes, skew against the
 * panel, calibration), a recruiter to their recruiter page. The calendar
 * provides it; without a provider (the landing's example) names stay text.
 */
import React, { createContext, useContext } from 'react';
import { InAppLink } from '../common/InAppLink';
import { linkablePersonId } from '../../../routes/entityPaths';
import { usePersonLine } from '../common/personLine';

export type PersonKind = 'interviewer' | 'recruiter';

export interface CalendarPersonLinks {
  /** Go to the person's page. */
  openPerson: (kind: PersonKind, id: string) => void;
  /** Whether a user has a recruiter page to open. */
  hasRecruiterPage: (id: string) => boolean;
}

const Ctx = createContext<CalendarPersonLinks | null>(null);
export const CalendarPersonLinksProvider = Ctx.Provider;
export const useCalendarPersonLinks = () => useContext(Ctx);

/** A person's name that opens their page when there is one to open; otherwise plain text. Either way it shows their reporting line on hover. */
export function PersonName({ id, name, kind }: { id: string | null | undefined; name: string; kind: PersonKind }) {
  const links = useCalendarPersonLinks();
  const can = links && linkablePersonId(id) && (kind === 'interviewer' || links.hasRecruiterPage(id as string));
  const line = usePersonLine(linkablePersonId(id) ? id : null);
  const marked = !!line['data-person-line'];
  if (!can) return marked ? <span {...line}>{name}</span> : <>{name}</>;
  return (
    <InAppLink
      {...line}
      // The reporting-line card takes the hover; a native title would sit on top of it.
      title={marked ? undefined : kind === 'interviewer' ? `Open ${name} on Interviewers: votes, scorecards, calibration` : `Open ${name}'s recruiter page`}
      onClick={() => links.openPerson(kind, id as string)}
    >
      {name}
    </InAppLink>
  );
}
