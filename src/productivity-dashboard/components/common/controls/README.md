# Controls kit

One button, one input, one chip. Import from `components/common` (or
`components/common/controls`). Never hand-roll a control that is listed here.

## Which one

| Need | Use | Notes |
|---|---|---|
| An action with a label | `Button` | `variant` primary / secondary / ghost / danger / success / link |
| An action with only an icon | `IconButton` | `aria-label` required; icon `w-5 h-5` close/nav, `w-4 h-4` inline |
| Label + hint + error around a control | `Field` | wraps any control below |
| Text, number, date, search | `Input` | dates stay native `type="date"` (OS picker); `type="number"` gets the right phone keypad and a Done key; spread `VERBATIM_INPUT_PROPS` on keys, ids, hosts and typed confirmations |
| A number that must not be left empty | `NumberInput` | keeps a cleared field empty while typing (no "036"), pulls out-of-range to the limit on blur; `clamp={false}` when the form explains its own limits |
| A value on a continuous range | `Slider` | native range: 44px band and 28px thumb on touch, filled track; `origin={0}` for a lever either side of zero |
| Long text | `Textarea` | 88px minimum, no resize grabber |
| One value from a list | `Select` | = `SelectV2`: combobox + portalled glass popover (safe inside `overflow-*` wrappers), filter box above 8 options, `group?` per option for category headers. On a phone it is a sheet, and on touch the filter box never takes focus by itself |
| Several values from a list | `SelectPopover` | glass popover, `role="listbox"`, arrow keys, counts |
| A boolean in a form | `Checkbox` | pass `label` to get the 44px row |
| A boolean that applies instantly | `Toggle` | no Save button after it |
| 2–4 exclusive values, or the views of a page | `Segmented` | `aria-pressed`, `fill` for tab-style; never wraps (scrolls with a fading edge when crowded); counts go in the labels (`Overview · 12`); no `role="tablist"` underline tabs in V2 |
| A view switch that does not fit a 360px phone | `ViewSwitch` | `Segmented` from `md` up, unchanged; below 768px a filled `Segmented` for up to 3 options of 12 characters or fewer, else a `Select` named by `label`; `phoneAs` forces either |
| An applied filter / a selectable pill | `Chip` | `onRemove` = static filter, `onClick` = toggle |
| A status label | `Badge` | static only; `rounded-md` |
| Explaining a control | `InfoTip` | themed tooltip; keep native `title` on static text |
| Optional detail under a heading, a caveat, a long explanation | `Disclosure` | `bordered` (card) or `inline size="sm"` (footnote); never a native `<details>` |
| A status / success / warning / error row, or a data gap on a page that still has data | `Notice` | `role` defaults to `status`, `alert` for `danger`; `action` slot for Undo / Retry; `tone="info"` for "not recorded" |
| A "nothing here" region | `EmptyStateV2` | in `../../v2`; icon + title + one sentence + up to two `Button`s. `tone`: `neutral` (default), `success` (all-clear), `warning` (empty for a reason — over capacity, uncovered data), `danger` (could not be computed). `size="sm"` inside cards, table cells and drawers |

Tables are already standard: `DataTableV2` / `SortableHeaderV2`. Overlays are
`GlassDrawer` / `GlassModal` / `ConfirmDialog` in `../overlay`.

## Segmented height

One desktop height: `SEGMENTED_OPTION` md, a 28px option on a 32px track.
`size="sm"` is only for a control inside a chart panel's header, where it
shares the row with a title. A caller never overrides the option height
(`[&>button]:h-10` and the like): `npm run ui:style-audit` fails on it, and on
`role="tablist"` anywhere in V2.

## Panel headers

Every panel header outside Command Center is `SectionHeaderV2` (`../../v2`):
`PanelTitle`, an optional 16px muted `icon` (an icon, never a tile), the
`subtitle` under the title, a `badge` beside it, `actions` on the right. A
`PanelTitle` or `SectionTitle` in a hand-built `border-b` header fails the
audit. Page titles are `SubViewHeader` (below).

## Page header

`SubViewHeader` is the title, the ? help, the ⋯ menu and the page's actions,
nothing else (CLAUDE.md "Screens say less"). Its help drawer opens with the
page's question (`pageQuestion(navId)` from `v2/pageMeta.ts`): pass `navId`,
so the sidebar, the page finder and the help describe a page in the same words.
A date range, a time zone, "this week so far" or a scope is a fact, not a
description: it goes in the `notice` prop (or the shell's
`SubViewHeaderNoticeContext`), or is dropped where the filter bar already shows it.

## Data not recorded

Two states, no third:

- A whole panel with nothing to show because the data was never recorded:
  `EmptyStateV2` (`tone="warning"`, saying what is missing and how it gets
  recorded).
- A gap inside a page that still has data: `Notice tone="info"`, with a "See
  which records" action where rows exist. Unknown is never drawn as 0, and
  never as an inline caption of its own.

## Duration format

Waits in a days column use `formatWaitDays` / `formatWaitHours` (`../../v2/format`):
`<1d` under a day, one decimal under ten days (`3.5d`), whole days from ten
up. Never hours inside a days column; unknown is the dash.

## Help glyph

One glyph means "what is this number or panel, and how is it counted":
`HelpCircle` (the question mark in a circle). It is what `SubViewHeader`,
`KPICardV2` and `InfoTip`'s default trigger draw. Lucide's `Info` (the (i) in
a circle) is kept for `Notice` rows and data-caveat callouts only, so a reader
can tell an explanation from a warning about the data.

## Action weight

The same action carries the same weight on every page.

- Page header actions: `secondary` by default, `ghost` only for icon-led
  utilities (Copy link), `primary` only for the page's one creative action
  (Command Center's Generate brief).
- Empty states: the first action is `primary`, the second `secondary`.
- A `Notice` action is `secondary`, unless it unblocks the whole page
  (Set up org structure on Leader View and the Funnel report), then `primary`.

## Rules every control follows

`min-h-[44px]` touch target, V2 tokens only, `focus-visible:ring-2
focus-visible:ring-ring/50`, `transition-colors` (never `transition-all`),
`forwardRef`, no emojis.

## The class strings

From `../buttonStyles` (shared with `src/components/ui/button`):

```
BUTTON base   inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-lg
              text-sm font-medium transition-colors outline-none
              focus-visible:ring-2 focus-visible:ring-ring/50
              disabled:opacity-50 disabled:pointer-events-none
  primary     bg-primary text-primary-foreground hover:bg-primary/90
  secondary   bg-muted text-foreground border border-border hover:bg-muted/80
  ghost       text-muted-foreground hover:text-foreground hover:bg-muted/50
  danger      bg-destructive text-destructive-foreground hover:bg-destructive/90
  success     bg-success text-success-foreground hover:bg-success/90   ("Mark as done")
  link        px-0 text-primary hover:underline underline-offset-2
BUTTON_SIZE   md '' | sm 'min-h-[44px] md:min-h-[36px] px-3 text-xs'  (sm = dense
              desktop toolbars; still 44px on a phone, so no size ternary is needed)
ICON_BUTTON   inline-flex items-center justify-center min-w-[44px] min-h-[44px] rounded-lg
              text-muted-foreground hover:text-foreground hover:bg-muted/50 …
```

Field text is `text-base md:text-sm` on purpose: iOS Safari zooms the page in
when a focused field's text is under 16px and never zooms back out. Under
`(pointer: coarse)` `index.css` holds every keyboard field at 16px whatever its
classes say, so an iPad at `md` and a hand-built compact field are covered too.

From `./controlStyles` (shared with `src/components/ui/input` and `ui/checkbox`):

```
INPUT             w-full min-h-[44px] px-3 rounded-lg text-base md:text-sm bg-muted text-foreground
                  border border-border placeholder:text-muted-foreground
                  focus-visible:ring-2 focus-visible:ring-ring/50 outline-none transition-colors
TEXTAREA          INPUT + py-2 min-h-[88px] resize-none
FIELD_LABEL       block text-micro uppercase tracking-wider text-muted-foreground font-medium
STAT_LABEL        text-micro uppercase tracking-wider text-muted-foreground font-semibold
                  (same caption, two weights; both margin-free — the caller adds mb-*)
CHECKBOX_BOX      flex size-4 shrink-0 items-center justify-center rounded-[4px] border
SEGMENTED_TRACK   inline-flex items-center rounded-full bg-muted/50 p-0.5
BADGE             inline-flex items-center justify-center min-w-[20px] px-2 py-0.5 rounded-md text-micro font-medium
CHIP              inline-flex items-center gap-1 rounded-full text-xs font-medium border
POPOVER_SURFACE   glass-panel glass-popover rounded-xl shadow-xl bg-popover text-popover-foreground
TONE              neutral | accent | success | warning | destructive | info
```

Radius: `rounded-lg` for buttons and fields, `rounded-md` for badges,
`rounded-full` for chips and segmented tracks, `rounded-xl` for popovers.
