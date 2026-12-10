/**
 * The sidebar's edit mode: drag sections and pages into the order you want,
 * move a page into another section or out to the top level, and put away
 * what you do not use. Nothing is deleted: a removed page waits under
 * Removed and comes back where it was. Loaded only when someone edits, so
 * the drag library stays out of the main bundle.
 *
 * Drag by the handle with a mouse or a finger: the list reorders under the
 * pointer as it moves, measured against the rows as they are drawn right
 * now, so the row lands where it is shown. With the keyboard, focus a handle
 * and press Space to pick the row up; each arrow press moves it one place
 * (into and out of sections as it passes their edges); Space drops it and
 * Escape puts it back.
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useSensor,
  useSensors,
  type Announcements,
  type DragStartEvent,
} from '@dnd-kit/core';
import { EyeOff, GripVertical, RotateCcw } from 'lucide-react';
import { Button } from '../common/controls';
import { OVERLAY_Z } from '../common/overlay';
import {
  containerOf,
  isGroupId,
  moveNavEntry,
  removeNavEntry,
  resolveNav,
  restoreNavEntry,
  stepNavEntry,
  type NavLayout,
} from '../../services/navLayout';

export interface NavItemMeta {
  label: string;
  icon: React.ReactNode;
  /** The question the page answers (pageMeta.ts); a row's tooltip. */
  description?: string;
}

interface NavCustomizerProps {
  layout: NavLayout;
  /** Pages this organization has; the rest are neither shown nor listed. */
  available: (id: string) => boolean;
  describe: (id: string) => NavItemMeta;
  /** The arrangement is already the app's own. */
  isDefault: boolean;
  onChange: (next: NavLayout) => void;
  onReset: () => void;
  onDone: () => void;
}

const TOP = 'top';
const HANDLE = 'flex shrink-0 items-center justify-center rounded-md min-h-[44px] min-w-[44px] md:min-h-[32px] md:min-w-[32px] text-muted-foreground hover:text-foreground hover:bg-sidebar-accent outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors';

/** The sidebar top to bottom, sections followed by their pages. */
const flatten = (l: NavLayout) => l.top.flatMap(id => (isGroupId(id) ? [id, ...(l.groups[id] ?? [])] : [id]));
const sameOrder = (a: NavLayout, b: NavLayout) => JSON.stringify(flatten(a)) === JSON.stringify(flatten(b)) && JSON.stringify(a.top) === JSON.stringify(b.top);

/** Where to put `id` in `container`'s full list so it sits just before `before` (the end when null). */
function insertionIndex(l: NavLayout, container: string, before: string | null, id: string): number {
  const full = (container === TOP ? l.top : l.groups[container] ?? []).filter(x => x !== id);
  const at = before ? full.indexOf(before) : -1;
  return at >= 0 ? at : full.length;
}

const inside = (y: number, r: DOMRect) => y >= r.top && y <= r.bottom;
const distance = (y: number, r: DOMRect) => (y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0);

export function NavCustomizer({ layout, available, describe, isDefault, onChange, onReset, onDone }: NavCustomizerProps) {
  const [draft, setDraft] = useState(layout);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [lifted, setLifted] = useState<{ id: string; before: NavLayout } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [said, setSaid] = useState('');
  const [focusKey, setFocusKey] = useState<string | null>('done');
  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const pointerY = useRef<number | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  // Outside a move, the editor shows the saved arrangement.
  useEffect(() => { if (!activeId && !lifted) setDraft(layout); }, [layout, activeId, lifted]);

  // Focus goes where the person's next step is, never to the top of the page;
  // the target may only appear once the saved arrangement comes back.
  useLayoutEffect(() => {
    if (!focusKey) return;
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-focus-key="${focusKey}"]`);
    if (el) { el.focus(); setFocusKey(null); }
  }, [focusKey, layout, draft, confirmReset]);

  const shownIn = (l: NavLayout, container: string) => (container === TOP ? l.top : l.groups[container] ?? [])
    .filter(id => !l.removed.includes(id) && (isGroupId(id) || available(id)));
  const visible = (container: string) => shownIn(draft, container);
  const { removed } = resolveNav(draft, available);

  const place = (l: NavLayout, id: string) => {
    const c = containerOf(l, id);
    const list = c ? shownIn(l, c) : [];
    return `${describe(id).label}, ${!c || c === TOP ? 'top level' : `in ${describe(c).label}`}, ${list.indexOf(id) + 1} of ${list.length}`;
  };

  /** The saved arrangement with any keyboard move in progress kept; ends the move. */
  const settle = (): NavLayout => {
    if (!lifted) return layout;
    setLifted(null);
    if (!sameOrder(draft, layout)) { onChange(draft); return draft; }
    return layout;
  };

  // ---- Pointer drags ----------------------------------------------------------

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  /** Where the dragged row belongs for a pointer at `y`, from the rows as drawn now. Null: stay. */
  const placeAt = (pointer: number, id: string): NavLayout | null => {
    const root = rootRef.current;
    const l = draftRef.current;
    if (!root) return null;
    // Over the pinned Done bar reads as just below it: the rows scrolled under it are out of reach.
    const bar = barRef.current?.getBoundingClientRect();
    const y = bar ? Math.max(pointer, bar.bottom + 1) : pointer;
    const pick = (selector: string, own: (el: HTMLElement) => boolean) => {
      const all = [...root.querySelectorAll<HTMLElement>(selector)];
      const self = all.find(own);
      if (self && inside(y, self.getBoundingClientRect())) return null;
      const others = all.filter(el => el !== self);
      return others.find(el => inside(y, el.getBoundingClientRect()))
        ?? others.reduce<HTMLElement | null>((best, el) => (!best || distance(y, el.getBoundingClientRect()) < distance(y, best.getBoundingClientRect()) ? el : best), null);
    };
    const lower = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return y > r.top + r.height / 2; };

    if (isGroupId(id)) {
      // A section moves among the top-level entries, each measured whole.
      const hit = pick('[data-nav-top]', el => el.dataset.navTop === id);
      if (!hit) return null;
      const list = shownIn(l, TOP).filter(x => x !== id);
      const at = list.indexOf(hit.dataset.navTop as string);
      const before = lower(hit) ? list[at + 1] ?? null : list[at];
      return moveNavEntry(l, id, TOP, insertionIndex(l, TOP, before, id));
    }
    const hit = pick('[data-nav-row],[data-nav-header],[data-nav-empty],[data-nav-end]', el => el.dataset.navRow === id);
    if (!hit) return null;
    if (hit.dataset.navEmpty) return moveNavEntry(l, id, hit.dataset.navEmpty, insertionIndex(l, hit.dataset.navEmpty, null, id));
    if (hit.dataset.navEnd !== undefined) return moveNavEntry(l, id, TOP, insertionIndex(l, TOP, null, id));
    if (hit.dataset.navHeader) {
      // A section's name: above the section, or first inside it past the name's middle.
      const group = hit.dataset.navHeader;
      return lower(hit)
        ? moveNavEntry(l, id, group, insertionIndex(l, group, shownIn(l, group).find(x => x !== id) ?? null, id))
        : moveNavEntry(l, id, TOP, insertionIndex(l, TOP, group, id));
    }
    const container = hit.dataset.navContainer as string;
    const list = shownIn(l, container).filter(x => x !== id);
    const at = list.indexOf(hit.dataset.navRow as string);
    const before = lower(hit) ? list[at + 1] ?? null : list[at];
    return moveNavEntry(l, id, container, insertionIndex(l, container, before, id));
  };

  // While a row is dragged, follow the pointer, and the rows as they scroll under it.
  useEffect(() => {
    if (!activeId) return;
    let frame = 0;
    const run = () => {
      frame = 0;
      if (pointerY.current === null) return;
      const next = placeAt(pointerY.current, activeId);
      if (next && !sameOrder(next, draftRef.current)) {
        setDraft(next);
        setSaid(place(next, activeId));
      }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(run); };
    const onMove = (event: PointerEvent) => { pointerY.current = event.clientY; schedule(); };
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('scroll', schedule, true);
    return () => {
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('scroll', schedule, true);
      if (frame) cancelAnimationFrame(frame);
    };
    // placeAt and place read the latest draft through refs and props.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  const onDragStart = ({ active, activatorEvent }: DragStartEvent) => {
    const base = settle();
    setDraft(base);
    pointerY.current = activatorEvent instanceof PointerEvent ? activatorEvent.clientY : null;
    setActiveId(String(active.id));
  };
  const onDragEnd = () => {
    const id = activeId;
    setActiveId(null);
    if (!sameOrder(draftRef.current, layout)) onChange(draftRef.current);
    if (id) { setSaid(`Dropped. ${place(draftRef.current, id)}.`); setFocusKey(`move:${id}`); }
  };
  const onDragCancel = () => {
    const id = activeId;
    setActiveId(null);
    setDraft(layout);
    if (id) { setSaid(`Put ${describe(id).label} back where it was.`); setFocusKey(`move:${id}`); }
  };

  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${describe(String(active.id)).label}.`,
    onDragOver: () => undefined,
    onDragEnd: () => undefined,
    onDragCancel: () => undefined,
  };

  // ---- The keyboard -------------------------------------------------------------

  const onHandleKey = (id: string) => (event: React.KeyboardEvent) => {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      if (lifted?.id === id) {
        setLifted(null);
        if (!sameOrder(draft, layout)) onChange(draft);
        setSaid(`Dropped. ${place(draft, id)}.`);
      } else {
        const base = settle();
        setDraft(base);
        setLifted({ id, before: base });
        setSaid(`Picked up ${place(base, id)}. Arrow keys move it, Space drops it, Escape puts it back.`);
      }
    } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && lifted?.id === id) {
      event.preventDefault();
      const next = stepNavEntry(draft, id, event.key === 'ArrowUp' ? -1 : 1, available);
      setDraft(next);
      setSaid(place(next, id));
    } else if (event.key === 'Escape' && lifted?.id === id) {
      // The phone's menu sheet also closes on Escape; this one is ours.
      event.preventDefault();
      event.stopPropagation();
      setDraft(lifted.before);
      setLifted(null);
      setSaid(`Put back. ${place(lifted.before, id)}.`);
      // The row may have left its list and come back as a new element.
      setFocusKey(`move:${id}`);
    }
  };

  // A row that moved into another list is a new element: keep focus on its handle.
  useLayoutEffect(() => {
    if (!lifted) return;
    const handle = rootRef.current?.querySelector<HTMLElement>(`[data-focus-key="move:${lifted.id}"]`);
    if (handle && document.activeElement !== handle) handle.focus();
  }, [lifted, draft]);

  // ---- Remove, put back, reset, done ---------------------------------------------

  const remove = (id: string) => {
    const base = settle();
    // The rows as drawn (a removed section's pages are not), so focus lands on one that exists.
    const flat = shownIn(base, TOP).flatMap(x => (isGroupId(x) ? [x, ...shownIn(base, x)] : [x]));
    const at = flat.indexOf(id);
    const skip = isGroupId(id) ? new Set([id, ...(base.groups[id] ?? [])]) : new Set([id]);
    const neighbour = flat.slice(at + 1).find(x => !skip.has(x)) ?? flat.slice(0, at).reverse().find(x => !skip.has(x));
    onChange(removeNavEntry(base, id));
    setSaid(`Removed ${describe(id).label}. It waits under Removed.`);
    setFocusKey(neighbour ? `move:${neighbour}` : 'done');
  };
  const restore = (id: string) => {
    onChange(restoreNavEntry(settle(), id));
    setSaid(`Put ${describe(id).label} back.`);
    setFocusKey(`move:${id}`);
  };
  const done = () => { settle(); onDone(); };

  const top = visible(TOP);
  const draggingPage = activeId !== null && !isGroupId(activeId);

  return (
    <div ref={rootRef} className="space-y-3 px-2 pb-2" data-testid="nav-customizer">
      <p className="sr-only" aria-live="assertive">{said}</p>
      {/* Done stays in reach however long the list is; the bar is opaque so rows never show through. */}
      <div ref={barRef} className="sticky top-0 z-10 -mx-2 flex items-start gap-2 border-b border-sidebar-border bg-background px-3 py-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          Drag to reorder, or into another section. Remove what you do not use: it waits under Removed, nothing is deleted.
        </p>
        <Button size="sm" onClick={done} data-focus-key="done">Done</Button>
      </div>
      <DndContext
        sensors={sensors}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
        // Scroll near the edges (the top edge clears the pinned bar), and slowly, so a row near the bottom can move one place.
        autoScroll={{ threshold: { x: 0, y: 0.14 }, acceleration: 1 }}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: 'To move this, press Space, then use the arrow keys, and Space again to drop. Escape puts it back.' },
        }}
      >
        <ul className="space-y-0.5" aria-label="Navigation, in order">
          {top.map(id => (isGroupId(id) ? (
            <SectionRow key={id} id={id} meta={describe(id)} lifted={lifted?.id === id} onHandleKey={onHandleKey(id)} onRemove={() => remove(id)}>
              <ul className="ml-4 border-l border-sidebar-border pl-1 space-y-0.5" aria-label={`${describe(id).label} pages`}>
                {visible(id).map(child => (
                  <PageRow key={child} id={child} container={id} meta={describe(child)} lifted={lifted?.id === child} onHandleKey={onHandleKey(child)} onRemove={() => remove(child)} />
                ))}
                {visible(id).length === 0 && (
                  <li data-nav-empty={id} className="rounded-md border border-dashed border-sidebar-border px-2 py-2 text-xs text-muted-foreground">
                    No pages here. Drag one in.
                  </li>
                )}
              </ul>
            </SectionRow>
          ) : (
            <PageRow key={id} id={id} container={TOP} topLevel meta={describe(id)} lifted={lifted?.id === id} onHandleKey={onHandleKey(id)} onRemove={() => remove(id)} />
          )))}
          {/* Past the last entry: the end of the top level. */}
          {draggingPage && <li data-nav-end="" aria-hidden="true" className="h-8" />}
        </ul>
        {createPortal(
          // Above the phone's menu sheet, which is itself an overlay.
          <DragOverlay zIndex={OVERLAY_Z.panel + 10}>
            {activeId ? (
              <div className="flex items-center gap-2 rounded-md border border-border bg-card px-2 py-1.5 text-sm text-foreground shadow-lg">
                <GripVertical className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                {describe(activeId).icon}
                <span className="truncate">{describe(activeId).label}</span>
              </div>
            ) : null}
          </DragOverlay>,
          document.body,
        )}
      </DndContext>

      <div className="space-y-1 border-t border-sidebar-border pt-2">
        <p className="px-1 text-xs font-medium text-muted-foreground">Removed</p>
        {removed.length === 0 ? (
          <p className="px-1 text-xs text-muted-foreground">Nothing removed.</p>
        ) : (
          <ul className="space-y-0.5" aria-label="Removed">
            {removed.map(entry => (
              <li key={entry.id} className="flex items-center gap-2 rounded-md pl-2 text-sm text-muted-foreground">
                <span className="shrink-0" aria-hidden="true">{describe(entry.id).icon}</span>
                <span className="min-w-0 flex-1 truncate" title={describe(entry.id).label}>
                  {describe(entry.id).label}
                  {entry.kind === 'group' && <span className="text-xs"> · {entry.items.length} {entry.items.length === 1 ? 'page' : 'pages'}</span>}
                </span>
                <button type="button" onClick={() => restore(entry.id)} aria-label={`Put ${describe(entry.id).label} back`} title="Put back" className={HANDLE}>
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="flex flex-col gap-2 border-t border-sidebar-border pt-2">
        {confirmReset ? (
          <div className="space-y-2 rounded-md bg-muted/40 p-2" role="group" aria-label="Reset the navigation">
            <p className="text-xs text-foreground">Put every section and page back in the default order, with nothing removed?</p>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" data-focus-key="reset-confirm" onClick={() => { settle(); onReset(); setConfirmReset(false); setSaid('Reset to the default order.'); setFocusKey('done'); }}>Reset</Button>
              <Button size="sm" variant="ghost" onClick={() => { setConfirmReset(false); setFocusKey('reset'); }}>Keep mine</Button>
            </div>
          </div>
        ) : (
          <Button size="sm" variant="ghost" data-focus-key="reset" onClick={() => { setConfirmReset(true); setFocusKey('reset-confirm'); }} disabled={isDefault}>Reset to default</Button>
        )}
      </div>
    </div>
  );
}

export default NavCustomizer;

interface RowProps { lifted: boolean; onHandleKey: (event: React.KeyboardEvent) => void; onRemove: () => void }

function Handle({ id, label, lifted, onHandleKey }: { id: string; label: string; lifted: boolean; onHandleKey: (event: React.KeyboardEvent) => void }) {
  const { attributes, listeners, setActivatorNodeRef } = useDraggable({ id });
  return (
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      onKeyDown={onHandleKey}
      data-focus-key={`move:${id}`}
      aria-pressed={lifted}
      aria-label={label}
      className={`${HANDLE} cursor-grab touch-none active:cursor-grabbing`}
    >
      <GripVertical className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

function PageRow({ id, container, topLevel, meta, lifted, onHandleKey, onRemove }: { id: string; container: string; topLevel?: boolean; meta: NavItemMeta } & RowProps) {
  const { setNodeRef, isDragging } = useDraggable({ id });
  return (
    <li
      ref={setNodeRef}
      data-nav-row={id}
      data-nav-container={container}
      {...(topLevel ? { 'data-nav-top': id } : {})}
      className={`flex items-center gap-1 rounded-md text-sm text-sidebar-foreground ${isDragging ? 'opacity-40' : ''} ${lifted ? 'bg-sidebar-accent ring-2 ring-primary/60' : ''}`}
    >
      <Handle id={id} label={`Move ${meta.label}`} lifted={lifted} onHandleKey={onHandleKey} />
      <span className="shrink-0" aria-hidden="true">{meta.icon}</span>
      <span className="min-w-0 flex-1 truncate" title={meta.description ? `${meta.label} — ${meta.description}` : meta.label}>{meta.label}</span>
      <button type="button" onClick={onRemove} aria-label={`Remove ${meta.label} from the navigation`} title="Remove" className={HANDLE}>
        <EyeOff className="h-4 w-4" aria-hidden="true" />
      </button>
    </li>
  );
}

/** A section: measured whole when it moves; its name row is what a dragged page lands on to go above it or first in it. */
function SectionRow({ id, meta, lifted, onHandleKey, onRemove, children }: { id: string; meta: NavItemMeta; children: React.ReactNode } & RowProps) {
  const { setNodeRef, isDragging } = useDraggable({ id });
  return (
    <li ref={setNodeRef} data-nav-top={id} className={`rounded-md ${isDragging ? 'opacity-40' : ''}`}>
      <div data-nav-header={id} className={`flex items-center gap-1 rounded-md text-sm font-medium text-sidebar-foreground ${lifted ? 'bg-sidebar-accent ring-2 ring-primary/60' : ''}`}>
        <Handle id={id} label={`Move the ${meta.label} section`} lifted={lifted} onHandleKey={onHandleKey} />
        <span className="shrink-0" aria-hidden="true">{meta.icon}</span>
        <span className="min-w-0 flex-1 truncate" title={meta.description ? `${meta.label} — ${meta.description}` : meta.label}>{meta.label}</span>
        <button type="button" onClick={onRemove} aria-label={`Remove the ${meta.label} section and its pages from the navigation`} title="Remove section" className={HANDLE}>
          <EyeOff className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {children}
    </li>
  );
}
