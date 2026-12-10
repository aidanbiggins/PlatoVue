/**
 * The interview steps an org's data holds, and which of them need an admin's
 * answer (docs/interview-steps-2026-10-11.md, S2 and S4).
 *
 * A step is a Greenhouse interview kit (normalizeKitName). For each, over the
 * loaded data (the org's data window): its scorecards, its bookings, the
 * stage Greenhouse most often places it at, and where it counts now. A step
 * needs an answer when no admin has mapped it and it has scorecards, and
 * either it was never booked or most of its scorecards carry no stage the
 * calendar can place. The server's email job asks the same of the same
 * window (interview_steps_needing_answer, migration 116).
 * Read the whole loaded store, never a filtered slice.
 */
import { EventType, type Event } from '../types/entities';
import type { InterviewMilestone, InterviewStepDecision, InterviewStepMap } from '../types/config';
import { normalizeKitName, stepMilestoneOf } from './interviewSteps';

const BOOKING_TYPES = new Set<string>([EventType.SCREEN_COMPLETED, EventType.INTERVIEW_COMPLETED, EventType.INTERVIEW_SCHEDULED]);
const MILESTONES = new Set<string>(['SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL']);
const INTERVIEW_NAME_RE = /"interview_name"\s*:\s*"((?:[^"\\]|\\.)*)"/;

export interface InterviewStepRow {
  /** The step's key (normalizeKitName). */
  kit: string;
  /** The name as Greenhouse spells it most often. */
  label: string;
  /** Scorecards filed for the step. */
  cards: number;
  /** Interview records booked for it (any status, cancelled included). */
  bookings: number;
  /** Scorecards whose stage the calendar cannot place. */
  cardsWithoutStage: number;
  /** The latest scorecard or booking. */
  lastSeen: Date | null;
  /** The milestone Greenhouse most often places the step at; null when it places none. */
  greenhouseStage: InterviewMilestone | null;
  /** The admin's answer, when there is one. */
  decision: InterviewStepDecision | null;
  /** Where the step counts now: a milestone, 'ignore', or null (nowhere: no stage and no answer). */
  countsAt: InterviewMilestone | 'ignore' | null;
  /** No admin answer; scorecards, and never booked or most scorecards with no stage. */
  needsAnswer: boolean;
  /** The candidates with a scorecard for the step, each with their latest card. */
  cardCandidates: Map<string, Date>;
}

function kitNameOf(e: Event): string | null {
  if (!e.metadata_json) return null;
  // A pattern read, not a parse: this walks every interview record loaded.
  const match = INTERVIEW_NAME_RE.exec(e.metadata_json);
  if (!match) return null;
  if (!match[1].includes('\\')) return match[1].trim() || null;
  try { return (JSON.parse(`"${match[1]}"`) as string).trim() || null; } catch { return null; }
}

function stageOf(e: Event): InterviewMilestone | null {
  if (e.to_stage && MILESTONES.has(e.to_stage)) return e.to_stage as InterviewMilestone;
  return e.event_type === EventType.SCREEN_COMPLETED ? 'SCREEN' : null;
}

interface Tally {
  names: Map<string, number>;
  stages: Map<InterviewMilestone, number>;
  cards: number;
  bookings: number;
  cardsWithoutStage: number;
  lastSeen: number;
  cardCandidates: Map<string, Date>;
}

const INVENTORY_CACHE = new WeakMap<readonly Event[], Map<string, Tally>>();

function talliesOf(events: readonly Event[]): Map<string, Tally> {
  const kept = INVENTORY_CACHE.get(events);
  if (kept) return kept;
  const byKit = new Map<string, Tally>();
  for (const e of events) {
    const isCard = e.event_type === EventType.FEEDBACK_SUBMITTED;
    if (!isCard && !BOOKING_TYPES.has(e.event_type)) continue;
    const name = kitNameOf(e);
    const kit = normalizeKitName(name);
    if (!kit || !name) continue;
    let t = byKit.get(kit);
    if (!t) {
      t = { names: new Map(), stages: new Map(), cards: 0, bookings: 0, cardsWithoutStage: 0, lastSeen: -Infinity, cardCandidates: new Map() };
      byKit.set(kit, t);
    }
    t.names.set(name, (t.names.get(name) ?? 0) + 1);
    const stage = stageOf(e);
    if (stage) t.stages.set(stage, (t.stages.get(stage) ?? 0) + 1);
    const at = e.event_at instanceof Date ? e.event_at : new Date(e.event_at as unknown as string);
    const ms = at.getTime();
    if (Number.isFinite(ms) && ms > t.lastSeen) t.lastSeen = ms;
    if (isCard) {
      t.cards++;
      if (!stage) t.cardsWithoutStage++;
      const before = t.cardCandidates.get(e.candidate_id);
      if (!before || before.getTime() < ms) t.cardCandidates.set(e.candidate_id, at);
    } else {
      t.bookings++;
    }
  }
  INVENTORY_CACHE.set(events, byKit);
  return byKit;
}

const mostCommon = <K,>(counts: Map<K, number>): K | null => {
  let best: K | null = null;
  let bestCount = 0;
  for (const [key, count] of counts) if (count > bestCount) { best = key; bestCount = count; }
  return best;
};

/** Every step in the data plus every step the mapping names, most-carded first. */
export function interviewStepInventory(events: readonly Event[], steps: Readonly<InterviewStepMap> | undefined): InterviewStepRow[] {
  const tallies = talliesOf(events);
  const rows: InterviewStepRow[] = [];
  const kits = new Set<string>([...tallies.keys(), ...Object.keys(steps ?? {})]);
  for (const kit of kits) {
    const t = tallies.get(kit);
    const decision = steps?.[kit] ?? null;
    const greenhouseStage = t ? mostCommon(t.stages) : null;
    const mapped = stepMilestoneOf(kit, steps);
    const cards = t?.cards ?? 0;
    const bookings = t?.bookings ?? 0;
    const cardsWithoutStage = t?.cardsWithoutStage ?? 0;
    rows.push({
      kit,
      label: (t ? mostCommon(t.names) : null) ?? decision?.label ?? kit,
      cards,
      bookings,
      cardsWithoutStage,
      lastSeen: t && Number.isFinite(t.lastSeen) ? new Date(t.lastSeen) : null,
      greenhouseStage,
      decision,
      countsAt: mapped ?? greenhouseStage,
      needsAnswer: !decision && cards > 0 && (bookings === 0 || cardsWithoutStage * 2 > cards),
      cardCandidates: t?.cardCandidates ?? new Map(),
    });
  }
  return rows.sort((a, b) => b.cards - a.cards || b.bookings - a.bookings || a.label.localeCompare(b.label));
}

/** The steps that need an admin's answer. */
export function stepsNeedingAnswer(events: readonly Event[], steps: Readonly<InterviewStepMap> | undefined): InterviewStepRow[] {
  return interviewStepInventory(events, steps).filter(r => r.needsAnswer);
}
