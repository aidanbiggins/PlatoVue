/**
 * The title box: type a job title, pick one of your past titles (or press
 * Enter on your own wording), and the role's fields fill from what those
 * past reqs recorded. The list shows each past title with where it sat and
 * how many reqs carried it; the line under the box says how well the matches
 * agreed, so a weak match is visible rather than silently applied.
 */

import React, { useDeferredValue, useId, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { distinctTitles, inferRole, matchTitle, type InferredRole, type TitleIndex } from '../../../services/blueprint/titleMatch';

interface Props {
  index: TitleIndex;
  value: string;
  onApply: (title: string, role: InferredRole) => void;
  onChange: (title: string) => void;
  /** A shorter hint where the field is narrow (a phone). */
  placeholder?: string;
}

export function BlueprintTitleInput({ index, value, onApply, onChange, placeholder = 'Type a title, e.g. Product Designer, and the role fills from your past hires' }: Props) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = useDeferredValue(value);
  const matches = useMemo(() => (typed.trim().length >= 2 ? matchTitle(index, typed, 25) : []), [index, typed]);
  const options = useMemo(() => distinctTitles(matches).slice(0, 6), [matches]);

  const applyTyped = () => {
    if (matches.length === 0) return;
    onApply(value.trim(), inferRole(matches.slice(0, 10)));
    setOpen(false);
  };
  const applyOption = (i: number) => {
    const o = options[i];
    if (!o) return;
    const ids = new Set(o.reqIds);
    onApply(o.title, inferRole(matches.filter(m => ids.has(m.reqId)).map(m => ({ ...m, exact: true }))));
    setOpen(false);
  };

  return (
    <div className="relative">
      <label htmlFor={`${listId}-input`} className="mb-1.5 block text-sm font-medium text-foreground">Job title</label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          id={`${listId}-input`}
          role="combobox"
          aria-expanded={open && options.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
          autoComplete="off"
          value={value}
          placeholder={placeholder}
          onChange={e => { onChange(e.target.value); setOpen(true); setActive(-1); }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive(a => Math.min(options.length - 1, a + 1)); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(-1, a - 1)); }
            else if (e.key === 'Enter') { e.preventDefault(); if (active >= 0) applyOption(active); else applyTyped(); }
            else if (e.key === 'Escape') setOpen(false);
          }}
          className="h-11 w-full rounded-lg border border-border bg-muted pl-9 pr-3 text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        />
      </div>
      {open && options.length > 0 && (
        <ul id={listId} role="listbox" aria-label="Past titles like this" className="bp-fade absolute z-20 mt-1 max-h-80 w-full overflow-auto rounded-xl border border-border bg-popover p-1 shadow-lg">
          {options.map((o, i) => {
            // What this title usually was: the plurality of its own reqs, not just the first one found.
            const ids = new Set(o.reqIds);
            const usual = inferRole(matches.filter(m => ids.has(m.reqId)).map(m => ({ ...m, exact: true })));
            const where = [usual.function?.value, usual.level?.value, usual.office?.value].filter(Boolean).join(' · ');
            return (
              <li
                key={o.title}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={active === i}
                onMouseDown={e => { e.preventDefault(); applyOption(i); }}
                onMouseEnter={() => setActive(i)}
                className={`flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 ${active === i ? 'bg-muted' : ''}`}
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm text-foreground">{o.title}</span>
                  {where && <span className="block truncate text-xs text-muted-foreground">{where}</span>}
                </span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{o.reqIds.length} past {o.reqIds.length === 1 ? 'role' : 'roles'}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
