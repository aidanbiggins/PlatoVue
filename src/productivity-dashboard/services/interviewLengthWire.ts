/**
 * Booked-length medians on the wire (docs/unbooked-interviews-2026-10-11.md,
 * R4/R7). BookedLengthMedians holds Maps and its person-key function, so it
 * cannot cross the metrics Worker boundary (structured clone drops the
 * function; the JSON path drops the Maps). The wire form is plain arrays; the
 * receiver rebuilds the key from the same users (interviewPersonKeyOf), the
 * key the medians were built under.
 */

import type { User } from '../types/entities';
import type { CalendarStage } from './interviewCalendarService';
import { interviewPersonKeyOf, type BookedLengthMedians, type LengthMedian } from './interviewLength';

export interface LengthMediansWire {
  byPerson: Array<[string, Array<[CalendarStage, LengthMedian]>]>;
  byStage: Array<[CalendarStage, LengthMedian]>;
}

export function lengthMediansToWire(medians: BookedLengthMedians): LengthMediansWire {
  return {
    byPerson: [...medians.byPerson].map(([key, stages]) => [key, [...stages]]),
    byStage: [...medians.byStage],
  };
}

export function lengthMediansFromWire(wire: LengthMediansWire, users?: readonly User[] | null): BookedLengthMedians {
  return {
    byPerson: new Map(wire.byPerson.map(([key, stages]) => [key, new Map(stages)])),
    byStage: new Map(wire.byStage),
    keyOf: interviewPersonKeyOf(users),
  };
}
