/**
 * PageFinder — the finder, opened by Cmd/Ctrl+K anywhere in the shell, by
 * the row at the top of the sidebar and by the search icon in the phone's app
 * bar. Type a word ("declin", "response target", "timezone") or a name (a
 * role, its req number, a recruiter, a hiring manager, a department, a team);
 * arrow keys move through the results, Enter opens one, Esc closes and focus
 * goes back to where it was.
 *
 * The pages come first (pageFinderIndex.ts: the sidebar catalog, the page
 * questions and the Settings map, so it never lists a page under an old
 * name), then the things by name (entityFinderIndex.ts), each saying what it
 * is and opening its own page, then the same words searched in Help.
 * Navigation itself is the shell's (onGo), the same calls the sidebar makes.
 */
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { GlassModal } from '../common/overlay/GlassModal';
import { cn } from '../../../lib/utils';
import { KEYBOARD_SHORTCUTS, matchFinder, type FinderItem, type FinderTarget } from './pageFinderIndex';
import { entityFinderItem, matchEntityFinder, type EntityFinderEntry } from './entityFinderIndex';
import { handHelpQuery } from './help/helpQueryHandoff';
import { trackEvent } from '../../services/analyticsService';
import { finderPickKind, markNavVia } from '../../services/tabViewPayload';

interface PageFinderProps {
  open: boolean;
  onClose: () => void;
  index: readonly FinderItem[];
  /** Roles, people, departments and teams by name (entityFinderIndex.ts), listed below the pages. */
  entities?: readonly EntityFinderEntry[];
  /** Opens a result: the shell turns the target into its own navigation call. */
  onGo: (target: FinderTarget) => void;
  /** The finder opens on the shortcuts list (from a "Keyboard shortcuts" link). */
  initialView?: 'search' | 'shortcuts';
}

export function PageFinder({ open, onClose, index, entities, onGo, initialView = 'search' }: PageFinderProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [view, setView] = useState<'search' | 'shortcuts'>(initialView);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listId = useId();

  // Each opening starts fresh: an empty query, the first result, the search.
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    setView(initialView);
  }, [open, initialView]);

  // The query box takes focus as the finder opens, from a key or a tap.
  useEffect(() => {
    if (open && view === 'search') inputRef.current?.focus({ preventScroll: true });
  }, [open, view]);

  // Pages, then things by name (a few of each kind), then one more line: the
  // same words searched in Help.
  const results = useMemo(() => {
    const found = matchFinder(index, query);
    const q = query.trim();
    if (!q) return found;
    const things = entities ? matchEntityFinder(entities, q).map(entityFinderItem) : [];
    const helpSearch: FinderItem = {
      key: 'help-search',
      name: `Search help for “${q}”`,
      section: 'Help',
      question: 'Guides to every page, setting and number',
      // The words go to Help in memory, never in the address (a name typed here would sit in the history).
      target: { kind: 'path', path: '/help' },
      haystack: '',
    };
    return [...found, ...things, helpSearch];
  }, [index, entities, query]);
  useEffect(() => { setActiveIndex(0); }, [query]);

  // The highlighted result stays in view as the arrows move it.
  useEffect(() => {
    const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  const choose = (item: FinderItem | undefined) => {
    if (!item) return;
    if (item.target.kind === 'shortcuts') { setView('shortcuts'); return; }
    if (item.key === 'help-search') handHelpQuery(query);
    // The kind of result only: never the query, never the address (services/tabViewPayload).
    trackEvent('finder_pick', { kind: finderPickKind(item) });
    markNavVia('finder');
    onClose();
    onGo(item.target);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex(i => (results.length ? (i + 1) % results.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(i => (results.length ? (i - 1 + results.length) % results.length : 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(results[activeIndex]);
    }
  };

  const optionId = (i: number) => `${listId}-option-${i}`;

  const searchBox = view === 'search' ? (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <input
        ref={inputRef}
        type="search"
        value={query}
        onChange={event => setQuery(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Type a page, a role or a person"
        aria-label="Find a page, role or person"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={results.length ? optionId(activeIndex) : undefined}
        autoComplete="off"
        spellCheck={false}
        data-initial-focus=""
        className="min-h-[44px] w-full rounded-lg border border-border bg-muted pl-9 pr-3 text-base md:text-sm text-foreground placeholder:text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      />
    </div>
  ) : (
    <button
      type="button"
      onClick={() => setView('search')}
      className="min-h-[44px] rounded-md px-2 text-sm text-muted-foreground hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      Back to search
    </button>
  );

  return (
    <GlassModal
      open={open}
      onClose={onClose}
      title={view === 'search' ? 'Find' : 'Keyboard shortcuts'}
      size="md"
      align="top"
      toolbar={searchBox}
      bodyClassName="p-2 md:p-2 space-y-0"
    >
      {view === 'shortcuts' ? (
        <dl className="divide-y divide-border/60" data-testid="finder-shortcuts">
          {KEYBOARD_SHORTCUTS.map(shortcut => (
            <div key={`${shortcut.where}-${shortcut.keys}-${shortcut.action}`} className="flex flex-col gap-0.5 px-3 py-2 md:flex-row md:items-baseline md:gap-4">
              <dt className="shrink-0 md:w-36">
                <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">{shortcut.keys}</kbd>
              </dt>
              <dd className="min-w-0 flex-1 text-sm text-foreground">
                {shortcut.action}
                <span className="text-muted-foreground"> · {shortcut.where}</span>
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <>
        {/* Only the Help line left: nothing matched. */}
        {results.length === 1 && results[0].key === 'help-search' && (
          <p className="px-3 pt-3 pb-1 text-sm text-muted-foreground" role="status">
            Nothing matches “{query.trim()}”. Try one word or a name, or search Help.{/* caption-ok: empty state */}
          </p>
        )}
        <ul ref={listRef} id={listId} role="listbox" aria-label="Results" className="space-y-0.5">
          {results.map((item, i) => {
            const active = i === activeIndex;
            return (
              <li
                key={item.key}
                id={optionId(i)}
                role="option"
                aria-selected={active}
                data-index={i}
                onMouseMove={() => { if (!active) setActiveIndex(i); }}
                onClick={() => choose(item)}
                className={cn(
                  'flex min-h-[44px] cursor-pointer flex-col justify-center rounded-md px-3 py-2',
                  active ? 'bg-muted' : 'hover:bg-muted/50',
                )}
              >
                <span className="text-sm text-foreground">
                  <span className="font-medium">{item.name}</span>
                  <span className="text-muted-foreground"> · {item.section}{item.note ? ` · ${item.note}` : ''}</span>
                </span>
                {item.question && <span className="text-xs text-muted-foreground">{item.question}</span>}
              </li>
            );
          })}
        </ul>
        </>
      )}
    </GlassModal>
  );
}

export default PageFinder;
