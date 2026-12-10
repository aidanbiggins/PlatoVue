import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Segmented, ViewSwitch } from '../common/controls';
import { useIsMobile } from '../../hooks/useIsMobile';

/** The fold's switch, handed to the view it holds (see `phonePicker`). */
export interface FoldedViewContextValue<T extends string = string> {
  view: T;
  views: Array<{ value: T; label: string }>;
  /** Switches the view and writes it to the address, as the fold's own switch does. */
  setView: (next: T) => void;
  ariaLabel: string;
}

const FoldedViewContext = React.createContext<FoldedViewContextValue | null>(null);

/**
 * The fold's switch when the view inside draws it, else null. Non-null only
 * with `phonePicker`, below 768px, and more than one view, so a view can
 * render `folded && <ViewSwitch …/>` under its own question and never draw a
 * second switch on a wide screen.
 */
export function useFoldedView<T extends string = string>(): FoldedViewContextValue<T> | null {
  return React.useContext(FoldedViewContext) as FoldedViewContextValue<T> | null;
}

/**
 * A page that holds two views (2026-10-16): Hiring managers with HM friction,
 * Capacity with the Rebalancer. The switch sits at the top; the view is the
 * `?view=` of the address (replace, so Back leaves the page), the first view
 * being the page itself with no parameter. A link names a view once per
 * distinct value, so it never fights the reader's own choice afterwards.
 * Other parameters on the address (dates, recruiters, ...) are kept.
 *
 * On a phone a switch above the page's header pushes the question down a
 * row. With `phonePicker` the fold draws no switch there below 768px and
 * hands it to the view through `useFoldedView()`, which draws one picker
 * under its own question. Wider screens keep the switch at the top.
 */
export function FoldedViews<T extends string>({ ariaLabel, views, initial, phonePicker = false, children }: {
  ariaLabel: string;
  /** The first is the page's own view and the default. */
  views: Array<{ value: T; label: string }>;
  /** Opens on this view when the address names none (a sub-view link from inside the app). */
  initial?: T;
  /** Below 768px the view draws the switch itself (`useFoldedView`). Default false. */
  phonePicker?: boolean;
  children: (view: T) => React.ReactNode;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const isMobile = useIsMobile();
  const known = (value: string | null): value is T => !!value && views.some(v => v.value === value);
  const viewParam = searchParams.get('view');
  const [view, setView] = useState<T>(() => (known(viewParam) ? viewParam : initial ?? views[0].value));

  const applied = useRef(viewParam);
  useEffect(() => {
    if (viewParam === applied.current) return;
    applied.current = viewParam;
    setView(known(viewParam) ? viewParam : views[0].value);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `views` is a literal per render
  }, [viewParam]);

  const change = (next: T) => {
    setView(next);
    setSearchParams(prev => {
      const params = new URLSearchParams(prev);
      if (next === views[0].value) params.delete('view'); else params.set('view', next);
      return params;
    }, { replace: true });
  };

  const handedOver = phonePicker && isMobile && views.length > 1;
  const folded: FoldedViewContextValue | null = handedOver
    ? { view, views, setView: next => change(next as T), ariaLabel }
    : null;

  return (
    <div className="space-y-4 md:space-y-6">
      {/* One view left (the others need data this workspace lacks): no switch. */}
      {views.length > 1 && !handedOver && <Segmented ariaLabel={ariaLabel} options={views} value={view} onChange={change} />}
      <FoldedViewContext.Provider value={folded}>{children(view)}</FoldedViewContext.Provider>
    </div>
  );
}

/** A route fold's switch, for the page header to draw on a phone (see `RouteFoldedViews`). */
interface RouteFoldValue {
  view: string;
  views: Array<{ value: string; label: string }>;
  onChange: (next: string) => void;
  ariaLabel: string;
}

const RouteFoldContext = React.createContext<RouteFoldValue | null>(null);

/**
 * Pages folded into one page with each view at its own address
 * (components/v2/pageFolds.ts): the switch changes the address, so a view's
 * link, access, question and usage key stay its own. From 768px up the
 * switch sits above the view's header, as `FoldedViews` draws it; below,
 * the header draws one picker under its question (`RouteFoldPicker`), and a
 * view still loading draws it above its placeholder. One view: no switch.
 */
export function RouteFoldedViews({ ariaLabel, views, view, onChange, children }: {
  ariaLabel: string;
  views: Array<{ value: string; label: string }>;
  view: string;
  onChange: (next: string) => void;
  children: React.ReactNode;
}) {
  const isMobile = useIsMobile();
  const value = React.useMemo<RouteFoldValue | null>(
    () => (views.length > 1 ? { view, views, onChange, ariaLabel } : null),
    [view, views, onChange, ariaLabel],
  );
  return (
    <div className="space-y-4 md:space-y-6">
      {value && !isMobile && <Segmented ariaLabel={ariaLabel} options={views} value={view} onChange={next => { if (next !== view) onChange(next); }} />}
      <RouteFoldContext.Provider value={value}>{children}</RouteFoldContext.Provider>
    </div>
  );
}

/** Whether this page is a view of a folded page with more than one view open (a switch is drawn). */
export function useInRouteFold(): boolean {
  return React.useContext(RouteFoldContext) !== null;
}

/** The route fold's picker below 768px; nothing on wider screens or outside a fold. */
export function RouteFoldPicker() {
  const fold = React.useContext(RouteFoldContext);
  const isMobile = useIsMobile();
  if (!fold || !isMobile) return null;
  return (
    <ViewSwitch
      ariaLabel={fold.ariaLabel}
      label="View"
      phoneAs="select"
      options={fold.views}
      value={fold.view}
      onChange={next => { if (next !== fold.view) fold.onChange(next); }}
    />
  );
}
