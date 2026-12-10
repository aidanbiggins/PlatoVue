/**
 * Saved org-chart node ids, matched to the published chart.
 *
 * A node id is the chart export's own "node ID" column, and the export builds
 * it from the person's row and name: "21_Odile_Whitfield". Publishing a re-exported
 * chart renumbers everyone below an added row (2026-10-12: two rows added above
 * her moved Odile Whitfield to "23_Odile_Whitfield"), so every link that saved an
 * id (a Funnel report group, a Leader View `orgRoot`, a live leader link)
 * stopped finding its leader. The name part is what survives: an id the chart
 * no longer holds resolves to the ONE node whose id carries the same name.
 * Two or more (the export's "(Unfilled)" placeholders, namesakes) resolve to
 * nothing rather than to a guess.
 */
import type { OrgStructureNode } from '../types/orgStructure';

/** The name part of a node id: "21_Odile_Whitfield" → "Odile_Whitfield". An id with no row prefix is its own key. */
export function orgNodeNameKey(id: string): string {
  return id.replace(/^\d+_/, '');
}

/** The id as a person's name, for a leader the chart no longer holds: "18_Wendell_Tisdale" → "Wendell Tisdale". */
export function orgNodeDisplayName(id: string): string {
  return orgNodeNameKey(id).replace(/_/g, ' ').trim() || id;
}

/** The current id for a saved one: itself when the chart holds it, else the one node with its name, else null. */
export function resolveOrgNodeId(nodes: ReadonlyArray<Pick<OrgStructureNode, 'id'>>, id: string): string | null {
  if (nodes.some(node => node.id === id)) return id;
  const key = orgNodeNameKey(id);
  if (!key) return null;
  const matches = nodes.filter(node => orgNodeNameKey(node.id) === key);
  return matches.length === 1 ? matches[0].id : null;
}
