/**
 * BUTTON — the one button style set for overlay footers and dialog actions.
 *
 *   <button className={BUTTON.primary}>Save</button>
 *
 * Every variant is 44px tall (touch target), uses V2 tokens only, and
 * transitions colours only. Overlay footers use these and nothing else.
 */

const BUTTON_BASE =
  'inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-lg text-sm font-medium ' +
  'transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ' +
  'disabled:opacity-50 disabled:pointer-events-none';

export const BUTTON = {
  primary: `${BUTTON_BASE} brand-action`,
  secondary: `${BUTTON_BASE} bg-muted text-foreground border border-border hover:bg-muted/80`,
  ghost: `${BUTTON_BASE} text-muted-foreground hover:text-foreground hover:bg-muted/50`,
  danger: `${BUTTON_BASE} bg-destructive text-destructive-foreground hover:bg-destructive/90`,
  /** Completes something ("Mark as done"). Filled success, not a status pill. */
  success: `${BUTTON_BASE} bg-success text-success-foreground hover:bg-success/90`,
  /** Text-only action inside prose. Still 44px tall so a finger can hit it. */
  link: `${BUTTON_BASE} px-0 text-primary hover:underline underline-offset-2`,
} as const;

export type ButtonVariant = keyof typeof BUTTON;

/**
 * Size modifiers, applied on top of a `BUTTON.*` string with `cn()` so
 * tailwind-merge drops the base `min-h` / `px` / `text-` they replace.
 *
 * `md` is the default. `sm` is for dense desktop toolbars: 36px from `md` up,
 * but still 44px on a phone, because a toolbar that is dense on a 1440px screen
 * is a row of 36px targets on a 390px one. Call sites therefore never need a
 * `size={isMobile ? 'md' : 'sm'}` ternary or a `min-h-[44px] md:min-h-[36px]`
 * className to get the phone floor back.
 */
export const BUTTON_SIZE = {
  md: '',
  sm: 'min-h-[44px] md:min-h-[36px] px-3 text-xs',
} as const;

export type ButtonSize = keyof typeof BUTTON_SIZE;

/**
 * The one icon-only button style (overlay close buttons, inline affordances).
 * Kept here so `IconButton` and any consumer that needs the bare class string
 * stay in sync.
 */
export const ICON_BUTTON =
  'inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg ' +
  'text-muted-foreground hover:text-foreground hover:bg-muted/50 ' +
  'focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors ' +
  'disabled:opacity-50 disabled:pointer-events-none';
