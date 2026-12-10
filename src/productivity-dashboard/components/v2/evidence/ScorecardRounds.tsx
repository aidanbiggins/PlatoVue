/**
 * ScorecardRounds — how an application's interviews went, in one table cell.
 *
 * One line per round, latest stage first, two at most: a dot per scorecard
 * due on each of the stage's interviews (green yes, red no, grey no decision
 * or no recommendation, hollow not filed), the stage, then the votes in words. The lead round spells its votes
 * out ("Strong yes · No", "2 yes · 1 no") with the cards still owed; an
 * earlier round takes the calendar card's one token ("Strong yes", "2 yes",
 * "Mixed"). The cell is a button: it opens, in place, every round with each
 * interviewer's own word, the rows behind the counts. The drawer has no
 * stack, so nothing replaces the rows the reader is in.
 */
import React, { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { InterviewRoundFacts } from '../../../types/evidence';
import { voteOf } from '../../../services/roleInterviewsService';
import { cardVoteSegments, recommendationClass, recommendationLabel, voteSegments, type VisitVote, type VoteSegment } from '../interview-calendar/calendarFormat';
import { PersonNameText } from '../common/personLine';
import { useMask } from '../../../contexts/DataMaskingContext';

type Seat = InterviewRoundFacts['panel'][number];

const MUTED = 'text-muted-foreground';

/** Votes grouped by kind, yes first, then the cards not in: the calendar drawer's chip order, so the dots read as blocks. */
function ordered(panel: readonly Seat[]): Seat[] {
  const rank = (seat: Seat) => {
    if (seat.state === 'vote') { const vote = voteOf(seat.recommendation); return vote === 'yes' ? 0 : vote === 'no' ? 1 : 2; }
    return seat.state === 'no-vote' ? 3 : seat.state === 'owed' ? 4 : 5;
  };
  return panel.map((seat, index) => ({ seat, index })).sort((a, b) => rank(a.seat) - rank(b.seat) || a.index - b.index).map(item => item.seat);
}

function dotClass(seat: Seat): string {
  if (seat.state === 'owed') return 'ring-1 ring-inset ring-muted-foreground/70';
  if (seat.state === 'closed') return 'ring-1 ring-inset ring-muted-foreground/30';
  const vote = seat.state === 'vote' ? voteOf(seat.recommendation) : null;
  return vote === 'yes' ? 'bg-success' : vote === 'no' ? 'bg-destructive' : 'bg-muted-foreground/50';
}

/** One person's scorecard in words: their recommendation, or how long it has been owed. */
function seatText(seat: Seat): { text: string; className: string } {
  if (seat.state === 'vote') return { text: recommendationLabel(seat.recommendation) ?? 'No recommendation', className: recommendationClass(seat.recommendation) };
  if (seat.state === 'no-vote') return { text: 'No recommendation', className: MUTED };
  if (seat.state === 'closed') return { text: 'Not filed', className: MUTED };
  const hours = seat.owedHours ?? 0;
  return { text: `Owed ${hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`}`, className: MUTED };
}

/**
 * The votes in words, in the dots' order (yes first): each person's word up
 * to two ("Strong yes · No"), a count when two say the same ("2 yes") or past
 * two ("2 yes · 1 no"), the calendar's own wording.
 */
function leadVotes(votes: VisitVote[]): VoteSegment[] {
  if (votes.length === 2 && recommendationLabel(votes[0].recommendation) === recommendationLabel(votes[1].recommendation)) {
    const vote = voteOf(votes[0].recommendation);
    return [{ text: `2 ${vote === 'noDecision' ? 'no decision' : vote ?? recommendationLabel(votes[0].recommendation)}`, className: recommendationClass(votes[0].recommendation) }];
  }
  return voteSegments(votes);
}

/** The round in words. `brief`: an earlier round's one token, else each count. */
export function roundParts(round: Pick<InterviewRoundFacts, 'panel'>, brief = false): VoteSegment[] {
  if (!round.panel.length) return [{ text: 'no interviewer recorded', className: MUTED }];
  const votes: VisitVote[] = ordered(round.panel).flatMap((seat, index) => (seat.state === 'vote' && seat.recommendation ? [{ id: String(index), name: seat.interviewer, recommendation: seat.recommendation }] : []));
  const said = brief ? cardVoteSegments(votes) : leadVotes(votes);
  if (brief && said.length) return said;
  const count = (state: Seat['state']) => round.panel.filter(seat => seat.state === state).length;
  const rest = [
    [count('no-vote'), 'no recommendation'],
    [count('owed'), 'owed'],
    [count('closed'), 'not filed'],
  ].filter(([n]) => (n as number) > 0).map(([n, label]) => ({ text: `${n} ${label}`, className: MUTED }));
  return [...said, ...rest];
}

/** For sorting: the lead round's yes share less its no share; null with no panel to read. */
export function roundsScore(rounds: readonly InterviewRoundFacts[] | undefined): number | null {
  const panel = rounds?.[0]?.panel;
  if (!panel?.length) return null;
  let score = 0;
  for (const seat of panel) {
    const vote = seat.state === 'vote' ? voteOf(seat.recommendation) : null;
    if (vote === 'yes') score++; else if (vote === 'no') score--;
  }
  return score / panel.length;
}

function Dots({ panel }: { panel: readonly Seat[] }) {
  return (
    <span aria-hidden="true" className="flex w-[3.75rem] shrink-0 flex-wrap gap-[2px]">
      {ordered(panel).map((seat, index) => <span key={index} className={`h-2 w-2 rounded-full ${dotClass(seat)}`} />)}
    </span>
  );
}

function RoundLine({ round, lead }: { round: InterviewRoundFacts; lead: boolean }) {
  return (
    <span className="flex items-center gap-2 text-xs">
      <Dots panel={round.panel} />
      <span className="min-w-0">
        <span className={lead ? 'text-xs font-medium text-foreground' : MUTED}>{round.stage}</span>
        {roundParts(round, !lead).map((part, index) => <span key={index} className={part.className}><span className={MUTED}> · </span>{part.text}</span>)}
      </span>
    </span>
  );
}

/** The votes in a panel as the calendar card's one token ("Strong yes", "2 yes", "Mixed"); none while no vote is in. */
function panelToken(panel: readonly Seat[]): VoteSegment[] {
  return cardVoteSegments(panel.flatMap((seat, index) => (seat.state === 'vote' && seat.recommendation ? [{ id: String(index), name: seat.interviewer, recommendation: seat.recommendation }] : [])));
}

/**
 * One held interview's scorecards in a table cell, open at a glance: the
 * calendar card's token for the votes, then each interviewer with their own
 * word, or how long the card has been owed, or not filed.
 */
export function HeldPanelScorecards({ panel }: { panel: readonly Seat[] | undefined }) {
  // Seat names arrive masked; the reporting line matches an unmasked name only.
  const { isMasked } = useMask();
  if (!panel?.length) return <span className={`text-xs ${MUTED}`}>No interviewer recorded</span>;
  const token = panelToken(panel);
  const seats = ordered(panel).map(seat => ({ seat, said: seatText(seat) }));
  const label = `Scorecards: ${[token.map(part => part.text).join(', '), seats.map(({ seat, said }) => `${seat.interviewer ?? 'Unknown interviewer'}, ${said.text}`).join('; ')].filter(Boolean).join('. ')}`;
  return (
    <div className="min-w-0 space-y-1" aria-label={label} role="group">
      {token.length > 0 && <p className="text-xs font-medium">{token.map((part, index) => <span key={index} className={part.className}>{part.text}</span>)}</p>}
      <ul className="space-y-0.5">
        {seats.map(({ seat, said }, index) => (
          <li key={index} className="flex items-start gap-2 text-xs">
            <span aria-hidden="true" className={`mt-1 h-2 w-2 shrink-0 rounded-full ${dotClass(seat)}`} />
            <span className="min-w-0 flex-1 text-foreground">{seat.interviewer != null ? <PersonNameText name={isMasked ? null : seat.interviewer}>{seat.interviewer}</PersonNameText> : 'Unknown interviewer'}</span>
            <span className={`shrink-0 ${said.className}`}>{said.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const day = (date: Date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
/** When an interview was held: its day, or its first and last when it ran over more than one. */
const heldOn = (loop: InterviewRoundFacts['loops'][number]) => (loop.firstHeldAt && day(loop.firstHeldAt) !== day(loop.heldAt) ? `${day(loop.firstHeldAt)} – ${day(loop.heldAt)}` : day(loop.heldAt));

export function ScorecardRounds({ rounds }: { rounds: readonly InterviewRoundFacts[] | undefined }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  // Seat names arrive masked; the reporting line matches an unmasked name only.
  const { isMasked } = useMask();
  if (!rounds?.length) return <span className={`text-xs ${MUTED}`}>None held yet</span>;
  const shown = rounds.slice(0, 2);
  const earlier = rounds.length - shown.length;
  const label = `Scorecards: ${rounds.map((round, index) => `${round.stage}, ${roundParts(round, index > 0).map(part => part.text).join(', ')}`).join('; ')}. Each interviewer's scorecard`;
  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={label}
        onClick={() => setOpen(value => !value)}
        className="-mx-1 flex min-h-[44px] w-[calc(100%+0.5rem)] items-start gap-1 rounded-md px-1 py-1 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <span className="min-w-0 flex-1 space-y-1">
          {shown.map((round, index) => <RoundLine key={round.stage} round={round} lead={index === 0} />)}
          {earlier > 0 && <span className={`block pl-[4.25rem] text-xs ${MUTED}`}>{earlier} earlier {earlier === 1 ? 'round' : 'rounds'}</span>}
        </span>
        <ChevronDown className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${MUTED} transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <ul id={panelId} className="mt-1 space-y-2 border-l border-border pl-3" data-testid="scorecard-rounds-detail">
          {/* Each interview on its own, latest first: two at one stage keep their own dates and cards. */}
          {rounds.flatMap(round => round.loops.map((loop, loopIndex) => (
            <li key={`${round.stage}-${loopIndex}`}>
              <p className="text-xs font-medium text-foreground">{round.stage}<span className={`font-normal ${MUTED}`}> · {heldOn(loop)}</span></p>
              <ul className="mt-1 max-w-[15rem] space-y-0.5">
                {loop.panel.length === 0 && <li className={`text-xs ${MUTED}`}>No interviewer recorded</li>}
                {ordered(loop.panel).map((seat, index) => {
                  const said = seatText(seat);
                  return (
                    <li key={index} className="flex items-center gap-2 text-xs">
                      <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${dotClass(seat)}`} />
                      <span className="min-w-0 flex-1 truncate text-foreground">{seat.interviewer != null ? <PersonNameText name={isMasked ? null : seat.interviewer}>{seat.interviewer}</PersonNameText> : 'Unknown interviewer'}</span>
                      <span className={`shrink-0 ${said.className}`}>{said.text}</span>
                    </li>
                  );
                })}
              </ul>
            </li>
          )))}
        </ul>
      )}
    </div>
  );
}
