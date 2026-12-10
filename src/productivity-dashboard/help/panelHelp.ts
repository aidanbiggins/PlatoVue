/**
 * The one short help format for a panel's "?": a lead, a few points, and fine
 * print folded away. The panel's ? (HelpPopoverButton), the page's help
 * drawer ("Panel by panel") and the Help article (helpSection) all read the
 * same constant, so there is one wording. No React here, so the help center's
 * bundle can read it.
 */
import type { HelpSection } from './types';

export interface PanelHelp {
  /** One line: what the panel tells you. At most 20 words, ends with a period. */
  lead: string;
  /** 1 to 5 ways to read it. Each at most 25 words, full sentences ending with a period. */
  points: readonly string[];
  /** Fine print that keeps the number honest. Folded away in a popover, open in the drawer and article. */
  details?: readonly string[];
}

export const isPanelHelp = (h: unknown): h is PanelHelp =>
  typeof h === 'object' && h !== null && typeof (h as PanelHelp).lead === 'string' && Array.isArray((h as PanelHelp).points);

/** Flattened, for every place that splices help into a longer string (page help drawers, articles, evidence drawer descriptions). */
export const helpText = (h: PanelHelp | string): string =>
  typeof h === 'string' ? h : [h.lead, ...h.points, ...(h.details ?? [])].join(' ');

/** One Help-article section. */
export const helpSection = (heading: string, h: PanelHelp): HelpSection =>
  ({ heading, paragraphs: [h.lead, ...(h.details ?? [])], bullets: [...h.points] });
