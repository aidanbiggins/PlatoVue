// The phone's four screens. Today is the glance: three numbers, then the top
// of each list (who is close to an offer, who is stuck after a yes, who the
// work waits on, which roles need attention), each header leading to its
// full list. Candidates, People and Roles are those lists in full.

import React from 'react';
import { ArrowRight, MessageSquare } from 'lucide-react';
import { Segmented } from '../../common/controls/Segmented';
import { PhoneStatStrip } from '../PhoneStatStrip';
import { attentionRoles, BRIEF_LIST_TOP, type PhoneCandidate, type PhonePerson, type PhoneRole } from '../../../services/phoneBriefService';
import type { Candidate } from '../../../types/entities';
import { daysOut, daysToExpiry } from '../../../services/outstandingOffersService';
import type { PhoneData } from './usePhoneData';
import type { CandidateList, PhoneSection, RolesView } from './phoneSections';
import { CandidateRow, PersonRow, PhoneList, PhoneListNote, PhoneRowSkeleton, RoleRow, ShowMore } from './phoneParts';
import { briefTimingNote } from './phoneWords';
import { applicationNoteText, applicationNotes, noteInputOf } from '../entity/needsAMove';
import { useCandidateLabel } from '../common/CandidateLabel';

/**
 * Each candidate list's name, and who is on it by which rule. The rule is
 * the description of the drawer the list's count opens, not a line on the
 * screen (Offers out's drawer says its own).
 */
export const LIST_COPY: Record<CandidateList, { title: string; description: string }> = {
  offer: { title: 'Close to offer', description: 'Onsite or final, every scorecard filed so far says yes, inside the usual time or booked; and anyone at Offer with nothing sent. Likeliest first.' },
  stuck: { title: 'Stuck after a yes', description: 'Every scorecard filed so far says yes, but they have waited past the usual time for their stage with nothing booked. Latest stage first.' },
  offers: { title: 'Offers out', description: 'Sent and waiting on the candidate, soonest to lapse first.' },
  parked: { title: 'Parked 30+ days', description: '30 days or more in their stage with nothing booked. Most likely need closing in Greenhouse.' },
};

export interface PhoneScreenProps {
  data: PhoneData;
  /** A person's name, masked when masking is on. */
  personName: (person: PhonePerson) => string;
  /** A user's name by id, masked; null when unknown. */
  userName: (id: string | null | undefined) => string | null;
  open: {
    candidate: (item: PhoneCandidate) => void;
    list: (list: CandidateList) => void;
    person: (person: PhonePerson) => void;
    people: () => void;
    role: (role: PhoneRole) => void;
    roles: (roles: PhoneRole[], title: string) => void;
    hires: () => void;
    offers: () => void;
    offer: (candidate: Candidate) => void;
    openings: () => void;
  };
  /** To another screen (a new history entry), or to another list or view on this one (`replace`). */
  go: (section: PhoneSection, options?: { list?: CandidateList; roles?: RolesView; replace?: boolean }) => void;
  onAsk: () => void;
  /** What this member may see: the lists come from Open Req Status, the numbers from Command Center, Ask is its own page. */
  can: { lists: boolean; pulse: boolean; ask: boolean };
  /** The candidate list shown on Candidates. */
  list: CandidateList;
  /** The roles shown on Roles. */
  rolesView: RolesView;
  /** How many rows a long list shows; kept with the history entry, so Back returns to the same length. */
  shown: number;
  onShowMore: () => void;
}

const TOP = BRIEF_LIST_TOP;
export const PHONE_LIST_STEP = 25;

/** The roles a role list shows: needing attention, else every role (the rule lives in phoneBriefService, which Ask shares). */
export { attentionRoles };

const timingNote = (data: PhoneData): string | null => briefTimingNote(data.brief);

const closeCount = (data: PhoneData) => (data.brief ? data.brief.closeToOffer.length + data.brief.closeToOfferUntimed.length : null);

/**
 * The Hires figure: unknown while the hire history is being read or could not
 * be, never a 0 it cannot vouch for. `said` is the tile's full sentence, for
 * its button's name; `line` is what shows under the strip, only when it adds
 * to the tile (a state, a comparison, a warning). "N hired in this range"
 * alone repeats the tile, and the range is in the app bar.
 */
function hiresFigure(data: PhoneData): { value: string; line: string | null; said: string; incomplete: boolean } {
  const outcomes = data.hiringOutcomes;
  const status = outcomes.completeness.ledger;
  const comparison = outcomes.comparison;
  if (status === 'loading' || status === 'idle') return { value: '…', line: 'Reading every hire on record…', said: 'Reading every hire on record…', incomplete: false };
  if (status === 'error' && outcomes.total === 0) {
    const unknown = 'The hire history could not be read, so the number of hires is not known.';
    return { value: 'Unknown', line: unknown, said: unknown, incomplete: true };
  }
  const diff = comparison ? outcomes.total - comparison.priorTotal : 0;
  const base = comparison
    ? `${outcomes.total.toLocaleString()} hired, ${diff === 0 ? `level with the ${comparison.label}` : `${Math.abs(diff).toLocaleString()} ${diff > 0 ? 'more' : 'fewer'} than the ${comparison.label}`}.`
    : `${outcomes.total.toLocaleString()} hired in this range.`;
  const said = status === 'error' ? `${base} History incomplete: the full hire record could not be read.` : base;
  return { value: outcomes.total.toLocaleString(), line: comparison || status === 'error' ? said : null, said, incomplete: status === 'error' };
}

function openingsFigure(data: PhoneData): { label: string; value: string; name: string } {
  const openings = data.openings;
  if (!openings) return { label: 'Openings to fill', value: '…', name: 'Openings to fill: being worked out' };
  if (openings.roles > 0 && openings.known === 0) return { label: 'Openings to fill', value: 'Unknown', name: 'Openings to fill: no open role records how many it has left. See the roles' };
  const partial = openings.known < openings.roles;
  return {
    label: partial ? 'Known openings' : 'Openings to fill',
    value: openings.total.toLocaleString(),
    name: `${partial ? 'Known openings' : 'Openings to fill'}: ${openings.total} across ${openings.known}${partial ? ` of ${openings.roles}` : ''} open roles. See the roles`,
  };
}

export function PhoneToday(props: PhoneScreenProps) {
  const { data, open, go, can, personName, userName } = props;
  const { brief } = data;
  const hires = hiresFigure(data);
  const openings = openingsFigure(data);
  const attention = brief ? attentionRoles(brief.roles) : [];
  const note = timingNote(data);
  const close = brief ? [...brief.closeToOffer, ...brief.closeToOfferUntimed] : [];
  return (
    <div className="space-y-4">
      {can.pulse && (
        <div className="space-y-2">
          <PhoneStatStrip stats={[
            { label: 'Hires', value: hires.value, name: `Hires: ${hires.value}. ${hires.said} See who`, onClick: open.hires },
            { label: 'Offers out', value: data.pendingOffers.length.toLocaleString(), name: `Offers out: ${data.pendingOffers.length}, waiting on the candidate. See them`, onClick: open.offers },
            { label: openings.label, value: openings.value, name: openings.name, onClick: open.openings },
          ]} />
          {hires.line && <p className={`px-1 text-xs ${hires.incomplete ? 'text-warning' : 'text-muted-foreground'}`} data-testid="phone-hires-line">{hires.line}</p>}
        </div>
      )}
      {can.lists && (
        <>
          {/* Who is on each list, by which rule, is in the drawer its full list's count opens. */}
          <PhoneList testId="today-offer" title={LIST_COPY.offer.title} count={closeCount(data)} countLabel={`Close to offer: ${closeCount(data) ?? 'counting'}. See everyone`} onCount={() => go('candidates', { list: 'offer' })}>
            {!brief ? <PhoneRowSkeleton /> : close.length === 0 ? <PhoneListNote>{note ?? 'Nobody at onsite or final has a clean yes and a live process right now.'}</PhoneListNote>
              : close.slice(0, TOP).map(item => <CandidateRow key={item.candidate.candidate_id + item.row.req.req_id} item={item} figure="chance" note={noteFor(close, item)} onOpen={() => open.candidate(item)} />)}
          </PhoneList>
          <PhoneList testId="today-stuck" title={LIST_COPY.stuck.title} count={brief ? brief.stuckAfterYes.length : null} countLabel={`Stuck after a yes: ${brief?.stuckAfterYes.length ?? 'counting'}. See everyone`} onCount={() => go('candidates', { list: 'stuck' })}>
            {!brief ? <PhoneRowSkeleton /> : brief.stuckAfterYes.length === 0 ? <PhoneListNote>{note ?? 'Nobody with a clean yes is waiting past the usual time.'}</PhoneListNote>
              : brief.stuckAfterYes.slice(0, TOP).map(item => <CandidateRow key={item.candidate.candidate_id + item.row.req.req_id} item={item} figure="wait" ownerName={item.owner ? userName(item.owner.id) : null} note={noteFor(brief.stuckAfterYes, item)} onOpen={() => open.candidate(item)} />)}
          </PhoneList>
          <PhoneList testId="today-people" title="Waiting on" count={brief ? brief.people.length : null} countLabel={`Waiting on: ${brief?.people.length ?? 'counting'} people. See everyone`} onCount={() => go('people')}>
            {!brief ? <PhoneRowSkeleton /> : brief.people.length === 0 ? <PhoneListNote>{note ?? (data.scorecardsReady ? 'Nobody is holding a candidate up past the usual time, and no scorecards are owed.' : 'Nobody is holding a candidate up. Checking scorecards…')}</PhoneListNote>
              : brief.people.slice(0, TOP).map(person => <PersonRow key={person.key} person={person} name={personName(person)} onOpen={() => open.person(person)} from="Today" />)}
          </PhoneList>
          <PhoneList testId="today-roles" title="Roles needing attention" caption={brief ? `${attention.length.toLocaleString()} of ${brief.roles.length.toLocaleString()} open roles` : 'Open roles'} count={brief ? attention.length : null} countLabel={`Roles needing attention: ${attention.length}. See the roles`} onCount={() => go('roles')}>
            {!brief ? <PhoneRowSkeleton /> : attention.length === 0 ? <PhoneListNote>No role needs attention by the open-role rules.</PhoneListNote>
              : attention.slice(0, TOP).map(role => <RoleRow key={role.row.req.req_id} role={role} onOpen={() => open.role(role)} />)}
          </PhoneList>
          {brief && brief.parked.length > 0 && (
            <button type="button" onClick={() => go('candidates', { list: 'parked' })} className="glass-panel flex min-h-[44px] w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
              <span className="min-w-0 flex-1 text-muted-foreground"><span className="text-sm font-medium text-foreground">{brief.parked.length.toLocaleString()} parked</span> 30+ days</span>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            </button>
          )}
        </>
      )}
      {can.ask && (
        <button type="button" onClick={props.onAsk} className="glass-panel flex min-h-[44px] w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50" data-testid="phone-ask">
          <MessageSquare className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span className="min-w-0 flex-1 text-sm font-medium text-foreground">Ask PlatoVue</span>
          <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

const longDay = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

function OfferRow({ candidate, onOpen }: { candidate: Candidate; onOpen: () => void }) {
  const { label } = useCandidateLabel(candidate.candidate_id);
  const days = daysOut(candidate.offer_extended_at ?? null);
  const expires = candidate.offer_expires_at ?? null;
  const left = daysToExpiry(expires);
  const lapsed = left !== null && left < 0;
  const expiry = !expires ? 'No expiry recorded' : lapsed ? `Lapsed ${longDay(expires)}` : `Expires ${longDay(expires)}`;
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex min-h-[3.75rem] w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{label}</span>
          <span className={`block text-xs ${lapsed ? 'text-warning' : 'text-muted-foreground'}`}>{expiry}</span>
        </span>
        {days !== null && (
          <span className="flex shrink-0 flex-col items-end">
            <span className="font-mono text-base font-semibold tabular-nums text-foreground">{days}d</span>
            <span className="text-micro text-muted-foreground">out</span>
          </span>
        )}
      </button>
    </li>
  );
}

export function PhoneCandidates(props: PhoneScreenProps) {
  const { data, open, go, list, userName, shown, onShowMore } = props;
  const { brief } = data;
  const items: PhoneCandidate[] = !brief ? [] : list === 'offer' ? [...brief.closeToOffer, ...brief.closeToOfferUntimed] : list === 'stuck' ? brief.stuckAfterYes : list === 'parked' ? brief.parked : [];
  const counts: Record<CandidateList, number | null> = {
    offer: closeCount(data),
    stuck: brief ? brief.stuckAfterYes.length : null,
    offers: data.pendingOffers.length,
    parked: brief ? brief.parked.length : null,
  };
  const options = (['offer', 'stuck', 'offers', 'parked'] as CandidateList[])
    .filter(key => key !== 'parked' || (counts.parked ?? 0) > 0 || list === 'parked')
    .map(key => ({ value: key, label: `${LIST_COPY[key].title}${counts[key] === null ? '' : ` ${counts[key]!.toLocaleString()}`}` }));
  const copy = LIST_COPY[list];
  const note = timingNote(data);
  const untimed = list === 'offer' && brief ? brief.closeToOfferUntimed : [];
  const noEntry = untimed.filter(item => item.ageDays === null).length;
  const noUsual = untimed.length - noEntry;
  return (
    <div className="space-y-3">
      <Segmented ariaLabel="Candidate list" value={list} options={options} onChange={value => go('candidates', { list: value, replace: true })} />
      {list === 'offers' ? (
        <PhoneList title={copy.title} count={data.pendingOffers.length} countLabel={`Offers out: ${data.pendingOffers.length}. See every offer`} onCount={open.offers}
          footer={<ShowMore shown={shown} total={data.pendingOffers.length} step={PHONE_LIST_STEP} onMore={onShowMore} />}>
          {data.pendingOffers.length === 0 ? <PhoneListNote>No offers are waiting on a candidate.</PhoneListNote>
            : data.pendingOffers.slice(0, shown).map(candidate => <OfferRow key={candidate.candidate_id + candidate.req_id} candidate={candidate} onOpen={() => open.offer(candidate)} />)}
        </PhoneList>
      ) : (
        <PhoneList title={copy.title} count={counts[list]} countLabel={`${copy.title}: ${counts[list] ?? 'counting'}. See them all with their scorecards`} onCount={() => open.list(list)}
          footer={<ShowMore shown={shown} total={items.length} step={PHONE_LIST_STEP} onMore={onShowMore} />}>
          {!brief ? <PhoneRowSkeleton rows={5} /> : items.length === 0 ? <PhoneListNote>{note ?? 'Nobody here right now.'}</PhoneListNote>
            : items.slice(0, shown).map(item => (
              <CandidateRow key={item.candidate.candidate_id + item.row.req.req_id} item={item} figure={list === 'offer' ? 'chance' : 'wait'} ownerName={list !== 'offer' && item.owner ? userName(item.owner.id) : null} note={noteFor(items, item)} onOpen={() => open.candidate(item)} />
            ))}
          {untimed.length > 0 && (
            <PhoneListNote>
              {`${untimed.length.toLocaleString()} of these are listed last and never called on time: `}
              {[noEntry ? `${noEntry.toLocaleString()} with no recorded stage-entry date` : null, noUsual ? `${noUsual.toLocaleString()} in a stage with no usual time yet` : null].filter(Boolean).join(', ')}.
            </PhoneListNote>
          )}
        </PhoneList>
      )}
    </div>
  );
}

export function PhonePeople(props: PhoneScreenProps) {
  const { data, open, personName, shown, onShowMore } = props;
  const { brief } = data;
  const people = brief?.people ?? [];
  const note = timingNote(data);
  return (
    <div className="space-y-3">
      <PhoneList title="Waiting on" count={brief ? people.length : null} countLabel={`Waiting on: ${people.length} people. See every candidate and scorecard`} onCount={open.people}
        footer={<ShowMore shown={shown} total={people.length} step={PHONE_LIST_STEP} onMore={onShowMore} />}>
        {!brief ? <PhoneRowSkeleton rows={5} /> : people.length === 0 ? <PhoneListNote>{note ?? 'Nobody is holding a candidate up past the usual time.'}</PhoneListNote>
          : people.slice(0, shown).map(person => <PersonRow key={person.key} person={person} name={personName(person)} onOpen={() => open.person(person)} from="People" />)}
      </PhoneList>
      {brief && !data.scorecardsReady && <p className="px-1 text-xs text-muted-foreground" role="status">Checking scorecards; people who only owe a scorecard appear when that is done.</p>}
    </div>
  );
}

export function PhoneRoles(props: PhoneScreenProps) {
  const { data, open, go, rolesView, shown, onShowMore } = props;
  const { brief } = data;
  const all = rolesView === 'all';
  const roles = brief ? (all ? brief.roles : attentionRoles(brief.roles)) : [];
  const title = all ? 'Open roles' : 'Roles needing attention';
  return (
    <div className="space-y-3">
      <Segmented ariaLabel="Roles shown" value={rolesView} onChange={value => go('roles', { roles: value, replace: true })}
        options={[{ value: 'attention', label: `Needs attention${brief ? ` ${attentionRoles(brief.roles).length}` : ''}` }, { value: 'all', label: `All open${brief ? ` ${brief.roles.length}` : ''}` }]} />
      <PhoneList title={title} count={brief ? roles.length : null} countLabel={`${title}: ${roles.length}. See them with their openings`} onCount={() => open.roles(roles, title)}
        footer={<ShowMore shown={shown} total={roles.length} step={PHONE_LIST_STEP} onMore={onShowMore} />}>
        {!brief ? <PhoneRowSkeleton rows={5} /> : roles.length === 0 ? <PhoneListNote>No roles here.</PhoneListNote>
          : roles.slice(0, shown).map(role => <RoleRow key={role.row.req.req_id} role={role} markAttention={all} onOpen={() => open.role(role)} />)}
      </PhoneList>
    </div>
  );
}

/** What tells a row apart from a look-alike in the same list (the same person twice, or two roles with one title). */
function noteFor(list: readonly PhoneCandidate[], item: PhoneCandidate): string | null {
  return applicationNoteText(applicationNotes(list.map(noteInputOf)).get(item.candidate.candidate_id));
}
