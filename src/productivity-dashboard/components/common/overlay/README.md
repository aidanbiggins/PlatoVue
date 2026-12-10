# Overlay system

One family for every popup, modal and drawer. Import from `components/common`.

## Which shell for what

| Shell | Use for | Size |
|---|---|---|
| `GlassDrawer` (right) | Detail, evidence, citations, help, week explanations, forecast reliability, So What, and scenario executive summaries | `md`; `lg` for fitted tables; `xl` for genuinely wide evidence or column mapping |
| `GlassDrawer side="left"` | Mobile nav sheet only | — |
| `GlassModal` (center) | Decisions and short documents: confirmations, PII warnings, import progress, demo picker, meeting pack | `sm` action detail, `md` all-actions / velocity form |
| `GlassModal align="top"` | Document-like content: exec brief, drill-down record lists | `lg` |
| `ConfirmDialog` | Any yes/no decision | fixed `sm` |
| Popover (filters, multi-select) | Shared `PopoverContent` or `SelectV2`; glass surface, 150ms motion, no backdrop, positioned above the active overlay | Bounded by the available viewport |

## API

- `GlassDrawer` — `title`, `subtitle?` (eyebrow), `description?`, `onClose`, `size?: 'sm'|'md'|'lg'|'xl'` (420/560/720/960px, default `md`), `width?` (legacy px override), `footer?`, `side?: 'right'|'left'`, `open?`, `bodyClassName?`, `children`. Floating 8px phone / 12px desktop gutters. Always pass controlled `open` in new code.
- `GlassModal` — same header props plus `icon?`, `size?` (448/640/896/1152px, default `md`), `align?: 'center'|'top'`, `hideClose?`, `bodyClassName?`, `footer?`, `open?`. Locks body scroll (refcounted, so stacked modals are safe).
- `ConfirmDialog` — `title`, `children`, `confirmLabel`, `cancelLabel='Cancel'`, `tone?: 'default'|'danger'`, `onConfirm`, `onCancel`, `busy?`, `open?`.
- `IconButton` — the one icon/close button (44×44, `aria-label` required).
- `BUTTON` (`components/common/buttonStyles.ts`) — `primary` / `secondary` / `ghost` / `danger` / `success` / `link`. `success` is the "this is now done" action (Mark as done). Overlay footers use these and nothing else.
- Both shells also take `toolbar?` (pinned under the title: section tabs, a report switch). `GlassModal` takes `fullScreenOnPhone?` for editors with many fields.
- `useDiscardGuard({ dirty, onDiscard, title?, message? })` → `{ requestClose, dialog }`: route every way out of an editor through `requestClose` and render `dialog`; with unsaved changes it asks "Discard?" in the shared `ConfirmDialog`.
- `useSheetMode()` — true when overlays render as phone sheets. `useShortScreen()` — true under 500px tall (a phone on its side). `useKeyboardInset(enabled)` — how much the on-screen keyboard covers. `useOverlayHistory(active, onClose)` — the Back step both shells already hold.
- `OverlayBackdrop` — `visible`, `onClick?`. `useOverlayTransition(open, { durationMs })` → `{ mounted, visible }`. `OVERLAY_Z = { backdrop: 1040, panel: 1050 }`.

## Phones: sheets and Back

- **Sheets.** Below `md`, and on a phone held sideways (coarse pointer, under 500px tall), `GlassDrawer` (right) and `GlassModal` render through `OverlaySheet`: a bottom sheet with a grabber, rounded top, up to 92dvh (full screen with `fullScreenOnPhone`), pinned title row only (eyebrow and description scroll with the body), footer actions in one row, safe-area padding. Pull down on the header, or on the body when it is scrolled to the top, to dismiss (a third of the sheet or 160px, or a 0.5px/ms flick); a refused close springs back; reduced motion snaps. The sheet sits on the on-screen keyboard (`visualViewport`), and a full-screen editor hides its footer while typing. Inside a sheet the body is the only scroller: capped `max-h-* overflow-y-auto` lists are uncapped (opt out with `data-own-scroll`). A search box above such a list belongs in a sticky block, not in a capped list of its own. With the keyboard up or on a short screen, pinned chrome inside the body should shrink to one line (see the goals editor). The left nav sheet stays a side sheet. Tablets and desktops are unchanged.
- **Back.** Every open shell holds one history step (`overlayHistory.ts`): Android Back, the iOS swipe and browser Back close the top overlay first; closing any other way removes the step; a route push from on top of an overlay takes its step; router calls made while our own Back is in flight wait for it. The router never sees these steps. A step no overlay owns any more (left in the forward list by Back, or under a reloaded page) is skipped, so Back and Forward are never dead presses; step ids are unique per page load. In-overlay jump links must scroll, not navigate to a `#fragment`.

## Rules

- **One z stack.** `useOverlayLayer` allocates a new layer 20 above the last panel, starting at `OVERLAY_Z.panel`. Its backdrop sits 10 below it; shared popovers and tooltips subscribe through `useOverlayPopoverZ` so already-mounted content follows later layer changes. Do not add local z-indexes. `useFocusTrap` gives Tab and Escape to the topmost layer, accounts for owned portalled pickers, and restores the trigger without scrolling. Tab moves through visible controls explicitly across browser keyboard preferences and lets long forms scroll the focused control into view.
- **Motion.** Enter 220ms ease-out, exit 180ms ease-in; `prefers-reduced-motion` disables both. Never `transition-all` on a shell — transform and opacity only.
- **Mobile viewport.** Drawers subtract their gutters from `100dvh`; modals are capped at `90dvh`. Headers and footers do not shrink; only the `min-h-0` body scrolls. The body is a named, focusable group so prose-only content remains keyboard-scrollable on short screens. Footers respect safe areas. Visual action order follows DOM order. Both shells lock body scroll through the refcounted `useBodyScrollLock`.
- **Surface.** `.glass-drawer` / `.glass-modal` in `src/index.css` own the glass (alpha 0.78, `blur(20px) saturate(140%)`, inner highlight, glass border). The underlying application root also blurs while a direct body portal marked `data-overlay-root` is mounted, protecting readability in WebKit without blurring legacy inline shells themselves. Shells portal outside that root. Do not add `bg-card`, `bg-card/95` or local blur overrides.
- **Typography.** Shared `OverlayHeader` uses `SectionTitle` (18px), a 10px eyebrow, readable 14px description, and a round 44px close button. Titles wrap rather than truncate. Internal hierarchy uses `HeadingsV2`: Page > Section > Panel > Label > Tiny. Do not introduce raw headings, hard-coded colors, or heading-size overrides.
- **Content.** Stat labels `text-micro font-semibold uppercase tracking-wider text-muted-foreground`, values `font-mono`. Tables via `DataTableV2` / `SortableHeaderV2` inside `overflow-x-auto`. Body `text-sm`, secondary `text-xs text-muted-foreground`, nothing below `text-micro`. Empty states use `EmptyStateTitle`; loading uses `animate-pulse` skeletons, never a bare spinner. NA is `—`. No emojis.

## Migrating an overlay

1. Delete the hand-rolled portal, backdrop, z-index, `<style>` block, close button and header markup.
2. Wrap the remaining body in the shell from the table above; move actions into `footer` using `BUTTON`.
3. Keep the component's public props unchanged; map `isOpen` → `open`.
4. Replace hard-coded colours with tokens and raw headings with `HeadingsV2`.
5. Keep the shell mounted with `open={false}` during exit. Do not gate it with `open &&` or return early solely because it closed.
6. For nullable selections, keep the last non-null data through `useRetainedOverlayValue`; pass the live selection's presence as `open`. Reset editable child state when the selected record changes.
7. Test phone and desktop geometry, both themes, reduced motion, nested picker focus, Escape restoration, busy state, and failed async requests. Promise results must not restore a closed panel or replace a newer record's content.

## Verification

Run `npm run ui:overlay-audit`, focused overlay/control tests, typecheck and lint.
The read-only browser scripts `scripts/ui-review-matrix.js`,
`scripts/ui-review-accessibility.js`, and `scripts/ui-review-soak.js` accept
`UI_REVIEW_ORIGIN` for a local synthetic-data perf build. They block external
requests and keep screenshots/results in `/tmp/proddash-ui-review`; set
`UI_REVIEW_OUTPUT_DIR` to preserve artifacts from a separate review pass.
Use `UI_REVIEW_BROWSER=webkit` and a separate `UI_REVIEW_SOAK_FILE` for a Safari-engine soak.

The separately routed `_legacy` interface is not evidence that a new V2 overlay
may invent its own shell. Remaining legacy exceptions are explicitly visible in
the audit script and the refinement report.
