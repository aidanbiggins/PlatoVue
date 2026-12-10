/**
 * Words Open req status and a role's own detail share, so a number that
 * means the same thing says the same thing in both places.
 */

/** Why an openings number opens no candidate rows: Open req status's total and a role's own count say the same thing. */
export const OPENINGS_NO_ROWS = 'Openings are requisition records, not people, so there are no candidate rows behind this number. Unassigned open openings count as demand; unknown is not zero.';

/** A label joined into a phone's state line: its first word lowercased, unless it is an acronym ("HM screen" stays). */
export const lowerFirst = (text: string) => (/^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text);

/**
 * A role sort as a phone's state line says it: the order it puts the roles
 * in ("most at HM screen first", "role name A to Z"), short enough that the
 * longest line still fits its two lines at 360px.
 */
export function openReqSortWords(value: string, label: string): string {
  if (value === 'title') return 'role name A to Z';
  const words = lowerFirst(label);
  return / first$/.test(words) ? words : `${words} first`;
}

/** What the pipeline boxes count, in a phone's state line ("boxes: added 7d"); nothing for the default. */
export function openReqBoxesWords(metric: string, label: string): string {
  if (metric === 'current') return '';
  return `boxes: ${metric === 'recent' ? 'added 7d' : lowerFirst(label)}`;
}
