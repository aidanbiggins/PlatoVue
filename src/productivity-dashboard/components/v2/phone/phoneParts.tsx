// The phone's building blocks: a list card with a counted header, and the
// three kinds of row (a candidate, a person, a role). Every row is one
// 44px-plus button that opens what it stands for. A person's row has one
// second target, their name, which opens their page; the row's button lies
// under the row so the name is never a button inside a button.

import React from 'react';
import { ChevronRight } from 'lucide-react';
import { Badge, HelpPopoverButton } from '../../common/controls';
import type { PanelHelp } from '../../../help/panelHelp';
import { useCandidateLabel } from '../common/CandidateLabel';
import { EntityLink, type EntityKind } from '../common/EntityLink';
import { usePersonLine } from '../common/personLine';
import type { PhoneCandidate, PhonePerson, PhoneRole } from '../../../services/phoneBriefService';
import { NEEDS_A_MOVE_GROUPS } from '../entity/needsAMove';
import { oweLine, percent, rolesWord, waitLine } from './phoneWords';

/** One row of a phone list: a 44px-plus button the width of the card. */
export const PHONE_ROW = 'flex w-full min-h-[3.75rem] items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/30 active:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50';

/**
 * A list in a card: a header that names the list and counts it, then its
 * rows. With `onCount` the header is a button and the count opens every row;
 * without it (nothing to open) the header is plain. With `help` a "?" sits
 * beside the title, its own button: the header's button lies under the row,
 * so the "?" is never a button inside a button and the rest of the header
 * still opens every row. `countText` says the count in words ("None right
 * now"); a list with no rows and no footer draws no rule under its header.
 */
export function PhoneList({ title, caption, count, countText, countLabel, onCount, children, footer, testId, help, helpLabel }: {
  title: string;
  /** One line under the title, only a figure or a scope ("40 of 60 open roles"). Who the rows are, by which rule, is the drawer's description. */
  caption?: string;
  /** The list's whole count; null while it is still being worked out. */
  count: number | null;
  /** In place of the count, words for it ("None right now"), in the count's face. */
  countText?: string;
  /** The header button's name: the count and what a tap does. */
  countLabel: string;
  onCount?: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  testId?: string;
  /** How the list counts, behind a "?" beside the title (the panel's own PanelHelp). */
  help?: PanelHelp;
  /** The "?"'s name for screen readers; "About <title>" when omitted. */
  helpLabel?: string;
}) {
  const titleText = <span className="block text-sm font-semibold text-foreground" style={{ textWrap: 'balance' } as React.CSSProperties}>{title}</span>;
  const header = (
    <>
      <span className="min-w-0 flex-1">
        {help ? (
          <span className="flex min-w-0 items-center gap-1">
            {titleText}
            <span className="pointer-events-auto shrink-0"><HelpPopoverButton help={help} label={helpLabel ?? `About ${title}`} className="-my-3" /></span>
          </span>
        ) : titleText}
        {caption && <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">{caption}</span>}
      </span>
      <span className="flex shrink-0 items-center gap-1">
        {count === null
          ? <span className="inline-block h-5 w-8 rounded bg-muted/70 motion-safe:animate-pulse" aria-hidden="true" />
          : countText
            ? <span className="whitespace-nowrap text-sm text-muted-foreground">{countText}</span>
            : <span className="font-mono text-xl font-semibold tabular-nums text-foreground">{count.toLocaleString()}</span>}
        {onCount && <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
      </span>
    </>
  );
  const body = React.Children.toArray(children).length > 0 || !!footer;
  const rule = body ? ' border-b border-border' : '';
  const plain = `flex min-h-[3.5rem] w-full items-center gap-3 px-4 py-3${rule}`;
  return (
    <section className="glass-panel overflow-hidden" data-testid={testId} aria-label={title}>
      {help ? (
        <div className={`relative${rule}`}>
          {onCount && <button type="button" onClick={onCount} aria-label={countLabel} className={`${PHONE_ROW} absolute inset-0 min-h-[3.5rem]`} />}
          <div className="pointer-events-none relative flex min-h-[3.5rem] w-full items-center gap-3 px-4 py-3">{header}</div>
        </div>
      ) : onCount
        ? <button type="button" onClick={onCount} aria-label={countLabel} className={`${PHONE_ROW} min-h-[3.5rem]${rule}`}>{header}</button>
        : <div className={plain}>{header}</div>}
      {body && <ul className="divide-y divide-border">{children}</ul>}
      {footer}
    </section>
  );
}

/** Rows still on their way: the shape of a row, not a number. */
export function PhoneRowSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, index) => (
        <li key={index} className="flex min-h-[3.75rem] items-center gap-3 px-4 py-3" aria-hidden="true">
          <span className="flex-1 space-y-2">
            <span className="block h-3.5 w-40 rounded bg-muted/70 motion-safe:animate-pulse" />
            <span className="block h-3 w-56 max-w-full rounded bg-muted/50 motion-safe:animate-pulse" />
          </span>
        </li>
      ))}
    </>
  );
}

/** A plain line inside a list: none here, still working, or why nothing can be said. */
export function PhoneListNote({ children }: { children: React.ReactNode }) {
  return <li className="px-4 py-3 text-sm text-muted-foreground">{children}</li>;
}

/** The panel's votes as dots: green yes, red no. A dot per reviewer, at most eight, then a count. */
export function VoteDots({ yes, no }: { yes: number; no: number }) {
  const shown = Math.min(yes + no, 8);
  const yesShown = Math.min(yes, shown);
  return (
    <span className="inline-flex items-center gap-0.5" aria-hidden="true">
      {Array.from({ length: shown }, (_, index) => (
        <span key={index} className={`h-1.5 w-1.5 rounded-full ${index < yesShown ? 'bg-success' : 'bg-destructive'}`} />
      ))}
    </span>
  );
}

function CandidateName({ candidateId }: { candidateId: string }) {
  const { label, pending } = useCandidateLabel(candidateId);
  if (pending) return <span className="inline-block h-3.5 w-28 max-w-full rounded bg-muted/70 align-middle motion-safe:animate-pulse" aria-label="Loading name" />;
  return <>{label}</>;
}

export type CandidateFigure = 'chance' | 'wait' | 'none';

/** One candidate: who, which role, where and how long, how the panel voted; the figure the list is ranked by on the right. */
/** `note`: what tells this row apart from a look-alike in the same list (applicationNoteText), when there is one. `showRole` false leaves the role line out (a list on that role's own page). */
export function CandidateRow({ item, figure, ownerName, note, showRole = true, onOpen }: { item: PhoneCandidate; figure: CandidateFigure; ownerName?: string | null; note?: string | null; showRole?: boolean; onOpen: () => void }) {
  const role = item.row.req.req_title || 'Role';
  // At Offer with nothing sent reads as Needs a move says it, not as a figure.
  const offerNotSent = figure === 'chance' && item.offerNotSent;
  const right = figure === 'chance'
    ? item.offerNotSent ? null : item.offerChance ? { value: percent(item.offerChance.rate), label: 'offer chance' } : { value: '—', label: 'no history' }
    : figure === 'wait' && item.ageDays !== null ? { value: `${item.ageDays}d`, label: 'in stage' } : null;
  const ownerLine = usePersonLine(item.owner?.id);
  const voteText = item.votes.yes || item.votes.no ? `${item.votes.yes} yes${item.votes.no ? `, ${item.votes.no} no` : ''}` : 'no votes yet';
  return (
    <li>
      <button type="button" onClick={onOpen} className={PHONE_ROW}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground"><CandidateName candidateId={item.candidate.candidate_id} /></span>
          {showRole && <span className="block truncate text-xs text-muted-foreground">{role}</span>}
          {note && <span className="block truncate text-xs text-muted-foreground">{note}</span>}
          <span className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            {(item.votes.yes > 0 || item.votes.no > 0) && <VoteDots yes={item.votes.yes} no={item.votes.no} />}
            <span>{voteText}</span>
            <span aria-hidden="true">·</span>
            <span>{waitLine(item)}</span>
            {ownerName && <><span aria-hidden="true">·</span><span className="truncate">waiting on <span {...ownerLine}>{ownerName}</span></span></>}
          </span>
        </span>
        {offerNotSent && <Badge tone={NEEDS_A_MOVE_GROUPS['offer-not-sent'].tone} className="shrink-0">{NEEDS_A_MOVE_GROUPS['offer-not-sent'].reason}</Badge>}
        {right && (
          <span className="flex shrink-0 flex-col items-end">
            <span className="font-mono text-base font-semibold tabular-nums text-foreground">{right.value}</span>
            <span className="text-micro text-muted-foreground">{right.label}</span>
          </span>
        )}
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </li>
  );
}

const initialsOf = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]?.toUpperCase() ?? '').join('') || '?';

const PERSON_PAGE: Record<PhonePerson['roles'][number], EntityKind> = { HM: 'hm', RECRUITER: 'recruiter', INTERVIEWER: 'interviewer' };

/**
 * The page a person's name opens, by the role they were first listed under:
 * a hiring manager's page, a recruiter's, or an interviewer's view. The brief
 * adds a person's first id and first role together, so the two belong.
 */
export function personPage(person: PhonePerson): { kind: EntityKind; id: string } | null {
  const role = person.roles[0];
  const id = person.ids[0];
  return role && id ? { kind: PERSON_PAGE[role], id } : null;
}

/** One person the work waits on: what they owe, and the oldest wait. The row opens what they owe; their name opens their page. */
export function PersonRow({ person, name, onOpen, from }: { person: PhonePerson; name: string; onOpen: () => void; /** This screen's name, for the opened page's Back. */ from?: string }) {
  const page = personPage(person);
  return (
    <li className="relative">
      <button type="button" onClick={onOpen} aria-label={`${name}: ${[rolesWord(person.roles), oweLine(person)].filter(Boolean).join(', ')}`} className={`${PHONE_ROW} absolute inset-0`} />
      <div className={`${PHONE_ROW} pointer-events-none relative`}>
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground" aria-hidden="true">{initialsOf(name)}</span>
        <span className="min-w-0 flex-1">
          {/* The name keeps a 44px target and the line's height: nothing around it clips the target, the name cuts off inside it. Only the link takes a tap; a name with no page is the row's. */}
          <span className="block min-w-0 text-sm font-medium text-foreground [&_button]:pointer-events-auto"><EntityLink kind={page?.kind ?? 'recruiter'} id={page?.id} from={from} className="-my-3 md:my-0"><span className="block min-w-0 truncate">{name}</span></EntityLink></span>
          <span className="block truncate text-xs text-muted-foreground">{rolesWord(person.roles)}</span>
          <span className="mt-0.5 block text-xs text-foreground/80">{oweLine(person)}</span>
        </span>
        {person.oldestDays !== null && (
          <span className="flex shrink-0 flex-col items-end">
            <span className="font-mono text-base font-semibold tabular-nums text-foreground">{person.oldestDays}d</span>
            <span className="text-micro text-muted-foreground">oldest</span>
          </span>
        )}
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </div>
    </li>
  );
}

const HEALTH_TONE = { success: 'text-success', warning: 'text-warning', danger: 'text-destructive', neutral: 'text-muted-foreground' } as const;

/**
 * One role: openings left, whether the pipeline covers them, and how many are
 * waiting or close to an offer. `markAttention` marks a role needing attention,
 * for a list of every open role; a list of only those says it in its title.
 */
export function RoleRow({ role, onOpen, markAttention = false }: { role: PhoneRole; onOpen: () => void; markAttention?: boolean }) {
  const { row, health } = role;
  const facts = [
    role.waiting.length ? `${role.waiting.length.toLocaleString()} waiting` : null,
    role.closeToOffer.length ? `${role.closeToOffer.length.toLocaleString()} close to offer` : null,
    role.parked.length ? `${role.parked.length.toLocaleString()} parked` : null,
  ].filter(Boolean);
  return (
    <li>
      <button type="button" onClick={onOpen} className={PHONE_ROW}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-foreground">{row.req.req_title || row.req.req_id}</span>
          <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 text-xs">
            <span className={`font-medium ${HEALTH_TONE[health.tone]}`}>{health.label}</span>
            {markAttention && row.condition === 'Needs attention' && <><span className="text-muted-foreground" aria-hidden="true">·</span><span className="text-warning">Needs attention</span></>}
          </span>
          {facts.length > 0 && <span className="mt-0.5 block text-xs text-muted-foreground">{facts.join(' · ')}</span>}
        </span>
        <span className="flex shrink-0 flex-col items-end">
          <span className="font-mono text-base font-semibold tabular-nums text-foreground">{row.remaining === null ? '—' : row.remaining.toLocaleString()}</span>
          <span className="text-micro text-muted-foreground">to fill</span>
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
    </li>
  );
}

/** "Show 25 more of 60" under a long list, "Show 12 more" when that shows the rest; the list grows in place. */
export function ShowMore({ shown, total, step, onMore }: { shown: number; total: number; step: number; onMore: () => void }) {
  if (shown >= total) return null;
  const left = total - shown;
  const next = Math.min(step, left);
  return (
    <button type="button" onClick={onMore} className="flex min-h-[44px] w-full items-center justify-center border-t border-border text-sm font-medium text-primary hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50">
      {next === left ? `Show ${next.toLocaleString()} more` : `Show ${next.toLocaleString()} more of ${left.toLocaleString()}`}
    </button>
  );
}

