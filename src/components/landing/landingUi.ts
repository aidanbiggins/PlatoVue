/**
 * The app's own control class strings, for the landing page.
 *
 * The landing may not import app code (landingTruth (d)), so these are copies
 * of `components/common/buttonStyles.ts` and `components/common/controls/
 * controlStyles.ts`, character for character. `landingUi.test.ts` fails the
 * moment either side changes, so the page cannot drift from the product.
 * Only strings: nothing here adds to the bundle beyond the text itself.
 */

const BUTTON_BASE =
  'inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-lg text-sm font-medium ' +
  'transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ' +
  'disabled:opacity-50 disabled:pointer-events-none';

/** `BUTTON` in buttonStyles.ts: primary is the gold `.brand-action` ("Generate brief"). */
export const BUTTON = {
  primary: `${BUTTON_BASE} brand-action`,
  secondary: `${BUTTON_BASE} bg-muted text-foreground border border-border hover:bg-muted/80`,
  ghost: `${BUTTON_BASE} text-muted-foreground hover:text-foreground hover:bg-muted/50`,
} as const;

/** `ICON_BUTTON` in buttonStyles.ts. */
export const ICON_BUTTON =
  'inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg ' +
  'text-muted-foreground hover:text-foreground hover:bg-muted/50 ' +
  'focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors ' +
  'disabled:opacity-50 disabled:pointer-events-none';

/**
 * The overlay close button (OverlayHeader.tsx): ICON_BUTTON with the round,
 * hairlined face, as `cn()` (tailwind-merge) resolves it. Written out because
 * here the classes are joined without tailwind-merge, and `rounded-lg` would
 * beat `rounded-full`.
 */
export const CLOSE_BUTTON =
  'inline-flex items-center justify-center min-w-[44px] min-h-[44px] text-muted-foreground hover:text-foreground ' +
  'focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors disabled:opacity-50 disabled:pointer-events-none ' +
  'shrink-0 rounded-full border border-border/60 bg-background/35 hover:bg-background/65';

/** The segmented control (controlStyles.ts): the track, then one option. */
export const SEGMENTED_TRACK = 'inline-flex items-center rounded-full bg-muted/40 p-0.5 ring-1 ring-inset ring-border/60';
/** The same track stretched to its row (Segmented `fill`). */
export const SEGMENTED_TRACK_FILL = SEGMENTED_TRACK.replace('inline-flex', 'flex w-full');
export const SEGMENTED_OPTION =
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap min-h-[44px] md:min-h-0 md:h-7 px-3 ' +
  'rounded-full text-xs font-medium leading-none transition-colors outline-none ' +
  'focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 disabled:pointer-events-none';
export const SEGMENTED_PILL = 'bg-background shadow-sm ring-1 ring-border/70 dark:bg-muted dark:ring-white/10';
export const SEGMENTED_OPTION_SELECTED = `${SEGMENTED_PILL} text-foreground`;
export const SEGMENTED_OPTION_IDLE = 'text-muted-foreground hover:text-foreground';

/** Status badge (controlStyles.ts `BADGE` + `TONE`). */
export const BADGE =
  'inline-flex items-center justify-center min-w-[20px] px-2 py-0.5 rounded-md ' +
  'text-xs font-medium whitespace-nowrap';

/** The status tones `Badge` adds to BADGE (controlStyles.ts `TONE`); `Badge` then drops the border (`border-0`). */
export const TONE = {
  neutral: 'bg-muted text-muted-foreground border-border',
  accent: 'bg-accent/15 text-accent border-accent/30',
  success: 'bg-success/10 text-success border-success/30',
  warning: 'bg-warning/10 text-warning border-warning/30',
  destructive: 'bg-destructive/10 text-destructive border-destructive/30',
  info: 'bg-info/10 text-info border-info/30',
} as const;

/** Selectable chip (controlStyles.ts `CHIP` + `CHIP_INTERACTIVE`, selected / idle). */
export const CHIP =
  'inline-flex items-center gap-1 rounded-full text-xs font-medium border transition-colors';
export const CHIP_SELECTED = 'bg-brand/10 border-brand/40 text-[hsl(var(--brand-text))]';
export const CHIP_IDLE =
  'bg-transparent border-border/70 text-muted-foreground hover:text-foreground hover:bg-muted/50';

/** A panel's section header (EvidenceDrawer / HeadingsV2 LabelTitle + SECTION_HEADER). */
export const LABEL_TITLE = 'text-sm font-semibold tracking-wide';
export const SECTION_HEADER = 'mb-3 pb-2 border-b border-border/50';
