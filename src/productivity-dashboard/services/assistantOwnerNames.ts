/**
 * Owner names on Ask PlatoVue answers.
 *
 * The workspace fact pack replaces recruiter and hiring manager names with
 * "Recruiter 12" / "Manager 342" before anything reaches a model provider
 * (`buildAnonymizationMaps`). The labels are deterministic from the users and
 * requisitions the pack was built from, so the screen can turn them back into
 * names after the answer returns. Nothing sent to the provider changes.
 *
 * Only answers built from the workspace pack may be restored: other screens
 * number people their own way ("Recruiter 3" on the capacity table is a
 * different person), and a stale answer may predate a reload that renumbered
 * everyone.
 */

import type { Requisition, User } from '../types/entities';
import { buildAnonymizationMaps } from './askFactPackService';

/** Pseudonym → display name, for every pack label whose person has a name. */
export function ownerNamesForPack(
  users: User[],
  requisitions: Requisition[],
  display: (name: string) => string = (name) => name,
): Map<string, string> {
  const maps = buildAnonymizationMaps(users, requisitions);
  const nameById = new Map<string, string>();
  for (const user of users) {
    const name = user.name?.trim();
    if (name) nameById.set(user.user_id, name);
  }
  const names = new Map<string, string>();
  for (const [label, id] of maps.reverse) {
    const name = nameById.get(id);
    if (name) names.set(label, display(name));
  }
  return names;
}

const LABEL = /\b(?:Recruiter|Manager) \d+\b/g;
/**
 * "Hiring for Engineering Manager 2": a capitalised word mid-sentence before
 * the label makes it part of a job title. The first word of a sentence ("Ask
 * Manager 2 today") does not.
 */
const TITLE_WORD_BEFORE = /[^.!?:;\n\s]\s+[A-Z][A-Za-z]*\s$/;
/** Requisition titles are job titles; a label-shaped phrase in one is not a person. */
const TITLE_FIELD = /title/i;

export function restoreOwnerNamesInText(text: string, names: ReadonlyMap<string, string>): string {
  if (names.size === 0 || !text) return text;
  return text.replace(LABEL, (label: string, offset: number) => {
    const name = names.get(label);
    if (!name) return label;
    if (TITLE_WORD_BEFORE.test(text.slice(Math.max(0, offset - 40), offset))) return label;
    return name;
  });
}

/** A copy of any answer-shaped value with every pack label swapped for its name. */
export function restoreOwnerNames<T>(value: T, names: ReadonlyMap<string, string>): T {
  if (names.size === 0) return value;
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') return restoreOwnerNamesInText(node, names);
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === 'object' && Object.getPrototypeOf(node) === Object.prototype) {
      const out: Record<string, unknown> = {};
      for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
        out[key] = TITLE_FIELD.test(key) ? child : walk(child);
      }
      return out;
    }
    return node;
  };
  return walk(value) as T;
}
