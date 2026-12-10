/**
 * Which scorecard answers which interview sitting.
 *
 * Greenhouse's `gh_interview_id` on both sides is the job's interview STEP
 * (the kit), not the sitting: a candidate who sits the same step twice has
 * two interviews with one id, and a card naming that id could be either's.
 * So an id match only makes a card compatible with a sitting; it never
 * settles which sitting the card answers when another compatible one exists.
 */
export interface InterviewEvidence {
  interviewId: string | null;
  startedAt: Date;
  /** Who sat on the panel, when the sync recorded it (`interviewer_ids`). */
  interviewerIds?: readonly string[] | null;
  /** The stage the sitting is placed at (`to_stage`), when known. */
  stage?: string | null;
}

export interface FeedbackEvidence {
  interviewId: string | null;
  at: Date;
  /** Who owed the scorecard, when the sync recorded it (`interviewer_id`). */
  interviewerId?: string | null;
  /**
   * The stage the card was written for (`to_stage`), when known. The sync
   * maps a scorecard's interview name through the same stage mapping as the
   * interview itself; it settles the card only where a step id is missing.
   */
  stage?: string | null;
  /**
   * The card's own id, when it has one. Only breaks a tie between cards
   * filed at the same instant by the same person for the same step, so the
   * one reported first does not depend on how the inputs were ordered.
   */
  id?: string | null;
}

/** What the cards say about one sitting, whichever consistent pairing is true. */
export interface SittingFeedback<Feedback> {
  /** Every consistent pairing gives the sitting at least one card. */
  answered: boolean;
  /** Its earliest card, when every consistent pairing agrees on which card that is. */
  first: Feedback | null;
  /**
   * The latest card some consistent pairing makes its earliest one: `first`
   * when that is known. Otherwise it is a time by which the sitting was
   * written up whichever pairing is true, and still a card a real pairing
   * gives it first. Null when no card can be its.
   */
  latestFirst: Feedback | null;
}

const sameStage = (a: string | null | undefined, b: string | null | undefined) =>
  !a || !b || a.trim().toUpperCase() === b.trim().toUpperCase();

/**
 * Filed once the sitting had started, and naming the same step. When either
 * side has no step id, the stage it was written for stands in for it (a card
 * for an onsite never answers an HM screen). Stage never overrides a step
 * both sides name: the two stages are written at different times (an
 * interview rebuilt after an admin re-pins its name keeps the new stage, its
 * scorecards the old one), so a step match is the stronger evidence.
 */
function fitsStepAndTime(interview: InterviewEvidence, card: FeedbackEvidence): boolean {
  if (!Number.isFinite(card.at.getTime()) || card.at < interview.startedAt) return false;
  if (interview.interviewId !== null && card.interviewId !== null) return interview.interviewId === card.interviewId;
  return sameStage(interview.stage, card.stage);
}

const recordsPanel = (interview: InterviewEvidence) => !!interview.interviewerIds && interview.interviewerIds.length > 0;

const byFiling = (a: FeedbackEvidence, b: FeedbackEvidence) =>
  a.at.getTime() - b.at.getTime()
  || (a.interviewerId ?? '').localeCompare(b.interviewerId ?? '')
  || (a.interviewId ?? '').localeCompare(b.interviewId ?? '')
  || (a.id ?? '').localeCompare(b.id ?? '');

/** One interviewer's cards placed: which panel sitting holds which card, and which cards have a place. */
interface Placement<Interview> {
  holder: Map<Interview, number>;
  placed: boolean[];
  count: number;
}

const everyOption = () => true;

/**
 * The most places one interviewer's cards can fill at once, each card at one
 * of its options that `allowed` keeps. A sitting with a recorded panel has
 * one place for that interviewer; a sitting with no panel recorded has room
 * for any number. Augmenting paths (Kuhn's algorithm), so the count is the
 * true maximum, not a greedy one.
 *
 * `from` is a maximum placement of the same cards with every option
 * allowed. A narrowed question starts from it: only the cards the narrowing
 * unseats look for a new place, which keeps one candidate with dozens of
 * sittings of one step from re-solving the whole matching per question.
 */
function placeCards<Interview extends InterviewEvidence>(
  options: readonly (readonly Interview[])[],
  allowed: (card: number, sitting: Interview) => boolean = everyOption,
  from?: Placement<Interview>,
): Placement<Interview> {
  const holder = new Map<Interview, number>();
  const placed = options.map(() => false);
  if (from) {
    for (const [sitting, card] of from.holder) {
      if (allowed(card, sitting)) {
        holder.set(sitting, card);
        placed[card] = true;
      }
    }
    // A card with room at a sitting with no panel keeps a place there.
    from.placed.forEach((was, card) => {
      if (was && !placed[card] && options[card].some(sitting => !recordsPanel(sitting) && allowed(card, sitting))) placed[card] = true;
    });
  }
  let seen = new Set<Interview>();
  const augment = (card: number): boolean => {
    for (const sitting of options[card]) {
      if (!allowed(card, sitting)) continue;
      if (!recordsPanel(sitting)) return true;
      if (seen.has(sitting)) continue;
      seen.add(sitting);
      const held = holder.get(sitting);
      if (held === undefined || augment(held)) {
        holder.set(sitting, card);
        return true;
      }
    }
    return false;
  };
  // Rounds until none places a card: a round that places none means no
  // augmenting path is left, so the placement is a maximum.
  for (let grew = true; grew;) {
    grew = false;
    seen = new Set();
    for (let card = 0; card < options.length; card++) {
      if (!placed[card] && augment(card)) placed[card] = grew = true;
    }
  }
  return { holder, placed, count: placed.filter(Boolean).length };
}

/**
 * All of one candidate's cards against all of their sittings, at once.
 *
 * A card fits a sitting when it was filed after the sitting started and
 * names the same step or leaves one side unknown. A card's interviewer
 * narrows its sittings only when it is on the recorded panel of one of them:
 * ingestion fills `interviewer_id` from `submitted_by` when Greenhouse leaves
 * the interviewer out, so a name on no panel may be a coordinator who typed
 * the card in, and says nothing about which sitting it was.
 *
 * A consistent pairing puts every card at one sitting it fits. Each panelist
 * owes one card per sitting they sat on (the Interview Calendar's rule), so a
 * pairing fills as many of those places as the cards can fill. A card left
 * over once they are filled is a duplicate or a resubmission: it still
 * belongs to a sitting it fits, and which one is open when it fits several.
 * So a card that fits only one sitting is that sitting's, however many other
 * cards its interviewer filed, and an interviewer's second card for one
 * sitting never makes that sitting look unanswered.
 *
 * Usually exactly one pairing is consistent. When several are (two sittings
 * of one step and one card), the result keeps only what they all agree on:
 * a sitting is answered when every pairing gives it a card, and its first
 * card is known when every pairing gives it the same one. So one card never
 * answers two sittings, and no pairing is guessed. Two cards from hm-1 for
 * two hm-1 sittings answer both, even though which card is whose is open.
 *
 * Every sitting gets an entry. Cards are considered in filing order, so the
 * result does not depend on how the inputs were ordered.
 */
export function assignFeedback<Interview extends InterviewEvidence, Feedback extends FeedbackEvidence>(
  interviews: readonly Interview[],
  feedback: readonly Feedback[],
): Map<Interview, SittingFeedback<Feedback>> {
  const cards = [...feedback].sort(byFiling);
  const plans = cards.map(card => {
    const fits = interviews.filter(interview => fitsStepAndTime(interview, card));
    const who = card.interviewerId ?? null;
    const onPanel = (interview: Interview) => !!who && !!interview.interviewerIds?.includes(who);
    return fits.some(onPanel)
      ? { who, options: fits.filter(interview => !recordsPanel(interview) || onPanel(interview)) }
      : { who: null, options: fits };
  });

  // The usual case: every card fits at most one sitting (distinct steps), so
  // there is one pairing and each sitting's cards are the ones that fit it.
  if (plans.every(plan => plan.options.length <= 1)) {
    const own = new Map<Interview, Feedback>();
    plans.forEach((plan, index) => {
      if (plan.options.length === 1 && !own.has(plan.options[0])) own.set(plan.options[0], cards[index]);
    });
    const settled = new Map<Interview, SittingFeedback<Feedback>>();
    for (const sitting of interviews) {
      const first = own.get(sitting) ?? null;
      settled.set(sitting, { answered: first !== null, first, latestFirst: first });
    }
    return settled;
  }

  // Only one interviewer's cards compete for places, so each interviewer is
  // its own matching; cards with no confirmed interviewer fill no place.
  const byWho = new Map<string, number[]>();
  plans.forEach((plan, index) => {
    if (plan.who === null) return;
    const members = byWho.get(plan.who);
    if (members) members.push(index); else byWho.set(plan.who, [index]);
  });
  const groups = Array.from(byWho.values(), members => {
    const options = members.map(index => plans[index].options);
    // A group whose every card fits one sitting has nothing to decide, so
    // its placement is worked out only if canBeFirst asks for it.
    return { members, options, best: options.some(own => own.length > 1) ? placeCards(options) : null };
  });
  type Group = typeof groups[number];
  const bestOf = (group: Group): Placement<Interview> => {
    if (!group.best) group.best = placeCards(group.options);
    return group.best;
  };
  const groupOf = new Map<number, Group>();
  for (const group of groups) for (const index of group.members) groupOf.set(index, group);

  // Where some consistent pairing puts each card. A card the most-places
  // pairings can do without is a spare and can be at any sitting it fits.
  // One they cannot do without fills a place in every one of them, so it can
  // be at a panel sitting only when the others still fill the rest. That
  // holds where the stored maximum placement puts it or puts nobody;
  // elsewhere, only when the card sitting there finds another place.
  const holds: (readonly Interview[])[] = plans.map(plan => plan.options);
  for (const group of groups) {
    if (!group.best) continue;
    const best = group.best;
    group.members.forEach((index, k) => {
      const own = group.options[k];
      if (own.length < 2) return;
      if (placeCards(group.options, card => card !== k, best).count === best.count) return;
      holds[index] = own.filter(sitting => {
        const held = best.holder.get(sitting);
        return !recordsPanel(sitting) || held === undefined || held === k
          || placeCards(group.options, (card, option) => card !== k && option !== sitting, best).count + 1 === best.count;
      });
    });
  }

  // No consistent pairing leaves this sitting without a card: a card fits it
  // alone, or one interviewer cannot fill their places while avoiding it
  // (a panel sitting nobody holds in one maximum placement is avoidable).
  // Interviewers place independently, so one of them is enough.
  const forced = new Set<Interview>();
  for (const plan of plans) if (plan.options.length === 1) forced.add(plan.options[0]);
  const unavoidable = (sitting: Interview): boolean =>
    forced.has(sitting)
    || groups.some(group => !!group.best
      && (recordsPanel(sitting) ? group.best.holder.has(sitting) : group.options.some(own => own.includes(sitting)))
      && placeCards(group.options, (_, option) => option !== sitting, group.best).count < group.best.count);

  // Some consistent pairing puts card `index` at `sitting` and every card
  // filed before it somewhere else.
  const canBeFirst = (index: number, sitting: Interview): boolean => {
    for (let earlier = 0; earlier < index; earlier++) {
      const plan = plans[earlier];
      if (plan.who === null && plan.options.length === 1 && plan.options[0] === sitting) return false;
    }
    const touched = new Set<Group>();
    const own = groupOf.get(index);
    if (own) touched.add(own);
    for (let earlier = 0; earlier < index; earlier++) {
      const group = groupOf.get(earlier);
      if (group && plans[earlier].options.includes(sitting)) touched.add(group);
    }
    for (const group of touched) {
      const allowed = (card: number, option: Interview) => {
        const member = group.members[card];
        return member === index ? option === sitting : member > index || option !== sitting;
      };
      if (group.options.some((own, card) => !own.some(option => allowed(card, option)))) return false;
      const best = bestOf(group);
      if (placeCards(group.options, allowed, best).count < best.count) return false;
    }
    return true;
  };

  const possibleBySitting = new Map<Interview, number[]>();
  holds.forEach((sittings, index) => {
    for (const sitting of sittings) {
      const possible = possibleBySitting.get(sitting);
      if (possible) possible.push(index); else possibleBySitting.set(sitting, [index]);
    }
  });

  const result = new Map<Interview, SittingFeedback<Feedback>>();
  for (const sitting of interviews) {
    const possible = possibleBySitting.get(sitting) ?? [];
    const earliest = possible[0];
    // Its earliest possible card is its first when every pairing puts it there.
    const first = earliest !== undefined && holds[earliest].length === 1 ? cards[earliest] : null;
    // Only the HM decision row reads latestFirst, so it is worked out when read.
    let latestFirst: Feedback | null | undefined = first ?? undefined;
    result.set(sitting, {
      answered: unavoidable(sitting),
      first,
      get latestFirst() {
        for (let k = possible.length - 1; latestFirst === undefined && k >= 0; k--) {
          if (canBeFirst(possible[k], sitting)) latestFirst = cards[possible[k]];
        }
        if (latestFirst === undefined) latestFirst = null;
        return latestFirst;
      },
    });
  }
  return result;
}

/** An interview or scorecard event as the ATS sync wrote it (an Event or an HM EventFact). */
interface MatchableEvent {
  event_id?: string;
  event_at: Date;
  metadata_json: string | null;
  to_stage?: string | null;
}

function metadataOf(event: MatchableEvent): Record<string, unknown> {
  if (!event.metadata_json) return {};
  try {
    return JSON.parse(event.metadata_json) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** The metadata fields the matcher reads from an interview or a scorecard. */
interface MatchFields {
  step: string | null;
  panel: string[] | null;
  interviewerId: string | null;
  startedAt: Date | null;
}

/**
 * Parsed once per event: the pending list, the HM latency and the recruiter
 * metrics each match the same events, and parsing their metadata again for
 * every pass cost more than the matching. Events are never edited in place.
 */
const fieldsByEvent = new WeakMap<MatchableEvent, MatchFields>();

function matchFieldsOf(event: MatchableEvent): MatchFields {
  let fields = fieldsByEvent.get(event);
  if (!fields) {
    const meta = metadataOf(event);
    const started = typeof meta.started_at === 'string' ? new Date(meta.started_at) : null;
    fields = {
      step: meta.gh_interview_id == null ? null : String(meta.gh_interview_id),
      panel: Array.isArray(meta.interviewer_ids) ? (meta.interviewer_ids as unknown[]).filter((id): id is string => typeof id === 'string') : null,
      interviewerId: typeof meta.interviewer_id === 'string' ? meta.interviewer_id : null,
      startedAt: started && Number.isFinite(started.getTime()) ? started : null,
    };
    fieldsByEvent.set(event, fields);
  }
  return fields;
}

/**
 * `assignFeedback` over events: one application's INTERVIEW_COMPLETED events
 * against its FEEDBACK_SUBMITTED events, answered per interview event with
 * scorecard events.
 *
 * A sitting takes cards from when it *started* (the sync's `started_at`,
 * else the event time). Greenhouse records the scheduled end as the event
 * time, and interviewers often file before it. Every caller matches on this
 * one clock: with two clocks, a card filed between a sitting's start and its
 * recorded end fitted only the earlier sittings on one and this sitting on
 * the other, so it answered a different sitting in each metric. A caller
 * measuring a wait from the recorded end counts such a card as no wait.
 */
export function assignFeedbackEvents<E extends MatchableEvent>(
  interviews: readonly E[],
  cards: readonly E[],
): Map<E, SittingFeedback<E>> {
  const byEvent = new Map<E, SittingFeedback<E>>();
  // With no card, every sitting is owed and nothing needs reading.
  if (cards.length === 0) {
    for (const event of interviews) byEvent.set(event, { answered: false, first: null, latestFirst: null });
    return byEvent;
  }
  const sittings = interviews.map(event => {
    const fields = matchFieldsOf(event);
    return { event, interviewId: fields.step, startedAt: fields.startedAt ?? event.event_at, interviewerIds: fields.panel, stage: event.to_stage ?? null };
  });
  const evidence = cards.map(event => {
    const fields = matchFieldsOf(event);
    return { event, at: event.event_at, interviewId: fields.step, interviewerId: fields.interviewerId, id: event.event_id ?? null, stage: event.to_stage ?? null };
  });
  for (const [sitting, answer] of assignFeedback(sittings, evidence)) {
    byEvent.set(sitting.event, {
      answered: answer.answered,
      first: answer.first?.event ?? null,
      get latestFirst() {
        return answer.latestFirst?.event ?? null;
      },
    });
  }
  return byEvent;
}

/** An event that belongs to one application (one candidate on one req). */
interface ApplicationEvent extends MatchableEvent {
  candidate_id: string;
  req_id: string;
  event_type: string;
}

/** One application's sittings and cards, in the order given, and the answers they gave. */
interface SolvedApplication {
  interviews: readonly object[];
  cards: readonly object[];
  answers: Map<object, SittingFeedback<object>>;
}

/**
 * Solved applications, kept on their first sitting's event object. HM
 * friction, the weekly trend, time attribution, the scenario builder and the
 * HM rollups (pending list three times per req, latency) each ask the same
 * application from their own event lists, and a candidate with many sittings
 * of one step costs milliseconds to solve, so solving it once per consumer
 * multiplied that by six. Every one of those lists keeps the store's event
 * order, so a later call with the same event objects in the same order
 * reuses the answer; anything else is solved afresh. A consumer that scopes
 * events (a date range) gives a different set and gets its own entry; a few
 * are kept per sitting so two scopes do not keep displacing each other.
 * Events are never edited in place (see fieldsByEvent), and entries go with
 * their events.
 */
const solvedApplications = new WeakMap<object, SolvedApplication[]>();
const SOLVED_SCOPES_KEPT = 4;

const sameObjects = (a: readonly object[], b: readonly object[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function solveApplication<E extends ApplicationEvent>(interviews: E[], cards: E[]): Map<E, SittingFeedback<E>> {
  const key = interviews[0];
  const kept = solvedApplications.get(key);
  const hit = kept?.find(entry => sameObjects(entry.interviews, interviews) && sameObjects(entry.cards, cards));
  if (hit) return hit.answers as Map<E, SittingFeedback<E>>;
  const answers = assignFeedbackEvents(interviews, cards);
  const entry: SolvedApplication = { interviews, cards, answers: answers as Map<object, SittingFeedback<object>> };
  if (!kept) solvedApplications.set(key, [entry]);
  else {
    kept.push(entry);
    if (kept.length > SOLVED_SCOPES_KEPT) kept.shift();
  }
  return answers;
}

/**
 * Every completed interview among `events` with its scorecard answer. A
 * Greenhouse scorecard belongs to one application, so cards are matched
 * against the sittings of their own application (candidate and req) only:
 * a card with no step must not answer an interview on another req. Every
 * consumer that pairs scorecards with interviews goes through here (the HM
 * decision row matches its own per-stage records with `assignFeedback`), so
 * one scope and one clock decide which card is whose, and a scorecard is
 * never counted for two sittings anywhere in the app. Each application is
 * solved once per list of event objects (solveApplication), whichever
 * consumer asks first.
 */
export function assignFeedbackByApplication<E extends ApplicationEvent>(events: Iterable<E>): Map<E, SittingFeedback<E>> {
  const byApplication = new Map<string, { interviews: E[]; cards: E[] }>();
  for (const e of events) {
    if (!e.candidate_id) continue;
    const isInterview = e.event_type === 'INTERVIEW_COMPLETED';
    if (!isInterview && e.event_type !== 'FEEDBACK_SUBMITTED') continue;
    const key = `${e.candidate_id}:${e.req_id}`;
    let entry = byApplication.get(key);
    if (!entry) {
      entry = { interviews: [], cards: [] };
      byApplication.set(key, entry);
    }
    (isInterview ? entry.interviews : entry.cards).push(e);
  }
  const answers = new Map<E, SittingFeedback<E>>();
  for (const { interviews, cards } of byApplication.values()) {
    if (interviews.length === 0) continue;
    for (const [interview, answer] of solveApplication(interviews, cards)) answers.set(interview, answer);
  }
  return answers;
}

/**
 * The first card of `interview` among `interviews`, the candidate's sittings
 * that can compete for the same cards, when every consistent pairing agrees
 * on it. Callers holding every sitting at once should call `assignFeedback`.
 */
export function feedbackForInterview<Feedback extends FeedbackEvidence>(
  interview: InterviewEvidence,
  interviews: InterviewEvidence[],
  feedback: Feedback[],
): Feedback | undefined {
  const all = interviews.includes(interview) ? interviews : [interview, ...interviews];
  return assignFeedback(all, feedback).get(interview)?.first ?? undefined;
}
