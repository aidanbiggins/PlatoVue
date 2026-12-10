/**
 * Class strings for the shared controls kit.
 *
 * Every string here is lifted from an occurrence that already ships — the
 * DataTableV2 toolbar input, the FilterBar dropdown and chips, the ScaleToggle
 * track. Nothing here invents a new visual language, and nothing here has a
 * runtime dependency, so an audit script or a test can import it.
 *
 * Buttons live in `../buttonStyles` (`BUTTON`, `BUTTON_SIZE`, `ICON_BUTTON`) so
 * the overlay system and the controls kit share one source of truth.
 */

/**
 * Text / number / date / search inputs, and the native `<select>` face.
 *
 * `text-base md:text-sm` is not a style choice: iOS Safari zooms the whole page
 * in when a field with text under 16px takes focus, and it never zooms back
 * out. 16px on phones, 14px from `md` up. A touch screen at `md` and wider (an
 * iPad) still gets 16px: `index.css` holds every field at 16px under
 * `(pointer: coarse)`, whatever size class a caller passes.
 */
export const INPUT =
  'w-full min-h-[44px] px-3 rounded-lg text-base md:text-sm bg-muted text-foreground ' +
  'border border-border placeholder:text-muted-foreground ' +
  'focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors ' +
  'disabled:opacity-50 disabled:cursor-not-allowed';

/** Invalid state, applied on top of `INPUT`. */
export const INPUT_INVALID = 'border-destructive focus-visible:ring-destructive/40';

/** Native `<select>`: `INPUT` minus the browser arrow, plus room for our own. */
export const SELECT = `${INPUT} appearance-none pr-9 cursor-pointer`;

/** Multi-line input. */
export const TEXTAREA = `${INPUT} py-2 min-h-[88px] resize-none`;

/**
 * The one micro-label: the sentence-case caption above a field or a stat.
 *
 * `FIELD_LABEL` and `STAT_LABEL` are the same caption at two weights — a form
 * label sits beside its control and stays quiet, a stat label is the only text
 * naming a number so it carries the weight. Both are margin-free; the caller
 * adds `mb-1` / `mb-2` for its own spacing.
 */
const MICRO_LABEL = 'text-xs text-muted-foreground';

/** Form label above a field (matches the FilterBar dimension labels). */
export const FIELD_LABEL = `block ${MICRO_LABEL} font-medium`;

/**
 * Label above a number in a stat tile or drawer summary. Six drawers each
 * carried this string as a local `STAT_LABEL`, three of them with `mb-1` baked
 * in, so the same caption sat at two heights in one overlay family.
 */
export const STAT_LABEL = `${MICRO_LABEL} font-semibold`;

/** The 16px check box drawn beside a label or inside a listbox option. */
export const CHECKBOX_BOX =
  'flex size-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors';
export const CHECKBOX_BOX_CHECKED = 'bg-primary border-primary text-primary-foreground';
export const CHECKBOX_BOX_IDLE = 'bg-transparent border-border';
/** Same checked look, driven by Radix's `data-state`. Written out in full so
 *  Tailwind's scanner can see every class. */
export const CHECKBOX_BOX_CHECKED_STATE =
  'data-[state=checked]:bg-primary data-[state=checked]:border-primary ' +
  'data-[state=checked]:text-primary-foreground data-[state=indeterminate]:bg-primary ' +
  'data-[state=indeterminate]:border-primary data-[state=indeterminate]:text-primary-foreground';

/** Segmented control: the track, then one option. */
export const SEGMENTED_TRACK = 'inline-flex items-center rounded-full bg-muted/40 p-0.5 ring-1 ring-inset ring-border/60';
export const SEGMENTED_OPTION =
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap min-h-[44px] md:min-h-0 md:h-7 px-3 ' +
  'rounded-full text-xs font-medium leading-none transition-colors outline-none ' +
  'focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 disabled:pointer-events-none';
/**
 * The selected option sits above the track: white with a hairline on light,
 * the lifted muted surface on dark (the page background there is darker than
 * the track, so it read as a hole).
 */
export const SEGMENTED_PILL = 'bg-background shadow-sm ring-1 ring-border/70 dark:bg-muted dark:ring-white/10';
export const SEGMENTED_OPTION_SELECTED = `${SEGMENTED_PILL} text-foreground`;
export const SEGMENTED_OPTION_IDLE = 'text-muted-foreground hover:text-foreground';

/** Status badge. `rounded-md` is the badge radius; `rounded-full` is a chip. */
export const BADGE =
  'inline-flex items-center justify-center min-w-[20px] px-2 py-0.5 rounded-md ' +
  'text-xs font-medium whitespace-nowrap';

/** Chip: removable filter pill (static) and selectable pill (interactive). */
export const CHIP =
  'inline-flex items-center gap-1 rounded-full text-xs font-medium border transition-colors';
export const CHIP_STATIC = 'pl-2.5 pr-1 py-1';
export const CHIP_INTERACTIVE =
  'min-h-[44px] px-3 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ' +
  'disabled:opacity-50 disabled:pointer-events-none';
/**
 * A selected chip wears the app's "on" colour, the brand tint the sidebar uses
 * for the current page, not solid cyan: cyan is the data accent, and a solid
 * fill made a default date preset the loudest thing on the screen.
 */
export const CHIP_SELECTED = 'bg-brand/10 border-brand/40 text-[hsl(var(--brand-text))]';
export const CHIP_IDLE =
  'bg-transparent border-border/70 text-muted-foreground hover:text-foreground hover:bg-muted/50';

/**
 * Status tones shared by `Badge` and the static `Chip`. Token colours only —
 * the same six tones the KPI cards and tables already use.
 */
export const TONE = {
  neutral: 'bg-muted text-muted-foreground border-border',
  accent: 'bg-accent/15 text-accent border-accent/30',
  success: 'bg-success/10 text-success border-success/30',
  warning: 'bg-warning/10 text-warning border-warning/30',
  destructive: 'bg-destructive/10 text-destructive border-destructive/30',
  info: 'bg-info/10 text-info border-info/30',
} as const;

export type ControlTone = keyof typeof TONE;

/**
 * Non-modal floating surface (filter popovers, dropdown menus).
 * `glass-popover` carries the radius, blur and elevation; the Tailwind classes
 * beside it keep the surface readable if the stylesheet is ever unavailable.
 */
export const POPOVER_SURFACE =
  'glass-panel glass-popover rounded-xl shadow-xl bg-popover text-popover-foreground';

/** 150ms fade+scale for a popover driven by `useOverlayTransition`. */
export const POPOVER_MOTION = 'transition-[opacity,transform] duration-150 ease-out';
export const POPOVER_MOTION_OPEN = 'opacity-100 scale-100';
export const POPOVER_MOTION_CLOSED = 'opacity-0 scale-95';
