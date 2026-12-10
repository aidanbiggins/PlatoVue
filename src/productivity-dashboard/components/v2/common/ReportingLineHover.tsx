/**
 * Who a person reports to, on every name in the app.
 *
 * A name marks itself with `usePersonLine(id)` (./personLine) (EntityLink does it for every
 * recruiter, hiring manager and interviewer; the calendar's names and Open req
 * status's owners do it too). One layer, wrapped around the app shell, watches
 * the page: resting the pointer on a marked name for a moment, or moving
 * keyboard focus to it, shows that person's reporting line from the published
 * org chart (ReportingLineCard). One listener for the whole page, so a table
 * of a thousand names costs nothing until someone hovers one.
 *
 * - Names are marked only inside the layer: a shared link and the landing
 *   render no marker and no extra focus stop.
 * - A tap on a touch screen never opens it: a name that opens a page keeps
 *   its tap. A plain name that takes focus (tabIndex) shows it on a tap.
 * - Nothing shows without a published chart. A hiring manager the chart has
 *   no entry for says so (the admin's review covers them); anyone else
 *   unmatched shows nothing.
 * - The chart loads once the app is idle, and the matching runs on the first
 *   hover, so neither competes with the first paint.
 * - The card names the person as the app does (masked); the people above
 *   them are masked the same way.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useDataMasking } from '../../../contexts/DataMaskingContext';
import { reportingLines, type ReportingLines } from '../../../services/orgReportingLine';
import { orgReviewAccounts } from '../../../services/orgReviewAccounts';
import { ReportingLineCard } from './ReportingLineCard';
import { PERSON_LINE_ATTR, ReportingLinesOn } from './personLine';

/** Long enough for a pointer to cross a name without the card covering the line below it. */
export const REPORTING_LINE_DELAY_MS = 400;
export const REPORTING_LINE_CARD_ID = 'reporting-line-card';
const GAP = 6;
const MARGIN = 8;

function personTarget(node: EventTarget | null): HTMLElement | null {
  return node instanceof Element ? (node.closest(`[${PERSON_LINE_ATTR}]`) as HTMLElement | null) : null;
}

function focusVisible(element: Element): boolean {
  try { return element.matches(':focus-visible'); } catch { return true; }
}

type Built = { lines: ReportingLines; reviewed: ReadonlySet<string> } | null;
interface Lines { get: () => Built }
const NO_LINES: Lines = { get: () => null };

/**
 * The chart's lines for every account: published matches for the reviewed
 * hiring managers, the review's own rules for everyone else. Mounted only once
 * the app is idle: useOrgStructure fetches on mount.
 */
function LinesLoader({ onLines }: { onLines: (lines: Lines) => void }) {
  const structure = useOrgStructure();
  const { state, rawDataStore } = useDashboard();
  const users = state.dataStore.users;
  // Settings reviews against every loaded req, not the source-filtered view: the same set here.
  const requisitions = (rawDataStore ?? state.dataStore).requisitions;
  const payload = structure.version?.payload;
  useEffect(() => {
    if (!payload) { onLines(NO_LINES); return; }
    let built: Built | undefined;
    onLines({
      get: () => {
        if (built !== undefined) return built;
        const reviewed = new Set(orgReviewAccounts(users, requisitions).map(user => user.user_id));
        const lines = reportingLines(payload, users, reviewed);
        built = lines ? { lines, reviewed } : null;
        return built;
      },
    });
  }, [payload, users, requisitions, onLines]);
  return null;
}

interface Shown { ids: string[]; anchor: HTMLElement }

export function ReportingLineLayer({ children }: { children?: React.ReactNode }) {
  const [load, setLoad] = useState(false);
  const [lines, setLines] = useState<Lines>(NO_LINES);
  const [shown, setShown] = useState<Shown | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const lastPointer = useRef<string>('mouse');
  const { mask } = useDataMasking();
  const { state } = useDashboard();
  const users = state.dataStore.users;
  const nameById = useMemo(() => new Map(users.map(user => [user.user_id, user.name || user.user_id])), [users]);
  const context = useMemo(() => {
    let byName: Map<string, string[]> | null = null;
    return {
      idsForName: (name: string) => {
        if (!byName) {
          byName = new Map();
          for (const user of users) {
            const key = (user.name || '').trim().toLocaleLowerCase('en-US');
            if (key) byName.set(key, [...(byName.get(key) ?? []), user.user_id]);
          }
        }
        return byName.get(name.trim().toLocaleLowerCase('en-US')) ?? [];
      },
    };
  }, [users]);
  const ready = lines !== NO_LINES;

  useEffect(() => {
    const idle = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (handle: number) => void };
    if (idle.requestIdleCallback) {
      const handle = idle.requestIdleCallback(() => setLoad(true), { timeout: 5000 });
      return () => idle.cancelIdleCallback?.(handle);
    }
    const fallback = window.setTimeout(() => setLoad(true), 3000);
    return () => window.clearTimeout(fallback);
  }, []);

  const hide = useCallback(() => { window.clearTimeout(timer.current); setShown(null); }, []);

  useEffect(() => {
    if (!ready) return undefined;
    const show = (anchor: HTMLElement, delay: number) => {
      window.clearTimeout(timer.current);
      const ids = (anchor.getAttribute(PERSON_LINE_ATTR) || '').split(' ').filter(Boolean);
      if (!ids.length) return;
      timer.current = window.setTimeout(() => setShown({ ids, anchor }), delay);
    };
    const onPointerDown = (event: PointerEvent) => { lastPointer.current = event.pointerType || 'mouse'; hide(); };
    const onOver = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      const anchor = personTarget(event.target);
      if (anchor) show(anchor, REPORTING_LINE_DELAY_MS);
    };
    const onOut = (event: PointerEvent) => {
      const anchor = personTarget(event.target);
      if (anchor && !anchor.contains(event.relatedTarget as Node | null)) hide();
    };
    const onFocusIn = (event: FocusEvent) => {
      const anchor = personTarget(event.target);
      if (!anchor) return;
      // A tap on a name that opens a page goes there; it does not also pop a card.
      const tapped = lastPointer.current === 'touch';
      if (tapped ? event.target instanceof HTMLButtonElement : !focusVisible(event.target as Element)) return;
      show(anchor, 0);
    };
    const onFocusOut = (event: FocusEvent) => { if (personTarget(event.target)) hide(); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') hide(); else lastPointer.current = 'keyboard'; };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerout', onOut);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.clearTimeout(timer.current);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', onOut);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [ready, hide]);

  // A name re-rendered away (a sync, a closed drawer) takes its card with it.
  const anchorGone = !!shown && !shown.anchor.isConnected;
  useEffect(() => { if (anchorGone) hide(); }, [anchorGone, hide]);

  let card: React.ReactNode = null;
  const built = shown && !anchorGone ? lines.get() : null;
  if (shown && built) {
    const { lines: all, reviewed } = built;
    const selfId = shown.ids.find(id => all.lineFor(id)) ?? null;
    const line = selfId ? all.lineFor(selfId) : null;
    const name = selfId ? nameById.get(selfId) ?? line?.person.name : nameById.get(shown.ids[0]);
    // "Not matched" only for someone the admin's review covers; anyone else unmatched shows nothing.
    if (name && (line || shown.ids.some(id => reviewed.has(id)))) {
      card = <ReportingLineCard line={line} selfName={mask(name, 'name')} asOf={all.asOf} mask={value => mask(value, 'name')} />;
    }
  }

  return (
    <ReportingLinesOn.Provider value={context}>
      {children}
      {load && <LinesLoader onLines={setLines} />}
      {card && shown && <FloatingCard anchor={shown.anchor}>{card}</FloatingCard>}
    </ReportingLinesOn.Provider>
  );
}

function FloatingCard({ anchor, children }: { anchor: HTMLElement; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const card = ref.current;
    if (!card) return;
    const rect = anchor.getBoundingClientRect();
    const width = card.offsetWidth;
    const height = card.offsetHeight;
    const below = rect.bottom + GAP;
    const top = below + height + MARGIN > window.innerHeight && rect.top - GAP - height >= MARGIN ? rect.top - GAP - height : below;
    const left = Math.min(Math.max(MARGIN, rect.left), Math.max(MARGIN, window.innerWidth - width - MARGIN));
    setPosition({ top, left });
  }, [anchor]);
  useEffect(() => {
    // The card describes the name it sits under while it is open.
    const previous = anchor.getAttribute('aria-describedby');
    anchor.setAttribute('aria-describedby', [previous, REPORTING_LINE_CARD_ID].filter(Boolean).join(' '));
    return () => { if (previous) anchor.setAttribute('aria-describedby', previous); else anchor.removeAttribute('aria-describedby'); };
  }, [anchor]);
  return createPortal(
    <div
      ref={ref}
      id={REPORTING_LINE_CARD_ID}
      role="tooltip"
      className="glass-popover pointer-events-none fixed z-[1100] w-fit max-w-[min(320px,calc(100vw-2rem))] rounded-xl border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg"
      style={position ? { top: position.top, left: position.left } : { top: 0, left: 0, visibility: 'hidden' }}
    >
      {children}
    </div>,
    document.body,
  );
}

export default ReportingLineLayer;
