/**
 * A number that becomes its own field in what-if mode, without moving: the
 * figure and the field share one box (same height, width and type), so
 * flipping between Your data and What if changes how the number looks, never
 * where anything sits. Typing applies as you go; arrow keys step by one;
 * leaving an empty or out-of-range entry puts the current value back.
 */

import React, { useEffect, useState } from 'react';

interface Props {
  value: number;
  min: number;
  max: number;
  suffix: string;
  ariaLabel: string;
  edited: boolean;
  onCommit: (value: number) => void;
  /** Width of the digits, so the box is the same size in both modes. */
  digits?: number;
}

/** The shared box: what the read-only figure also uses, so both modes line up. */
export const INLINE_FIELD_BOX = 'inline-flex h-9 items-center justify-center rounded-md px-1.5 text-sm font-medium tabular-nums';

export function BlueprintInlineField({ value, min, max, suffix, ariaLabel, edited, onCommit, digits = 3 }: Props) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => { setDraft(String(value)); }, [value]);
  const commit = (raw: string) => {
    const n = Number(raw);
    if (raw.trim() !== '' && Number.isFinite(n) && n >= min && n <= max) onCommit(Math.round(n));
  };
  return (
    <label className={`${INLINE_FIELD_BOX} bp-fade cursor-text bg-muted/70 ring-1 ring-border transition-shadow focus-within:ring-2 focus-within:ring-ring/60 ${edited ? 'text-info' : 'text-foreground'}`}>
      <input
        type="text"
        inputMode="numeric"
        aria-label={ariaLabel}
        value={draft}
        onChange={e => { const v = e.target.value.replace(/[^0-9]/g, '').slice(0, digits); setDraft(v); commit(v); }}
        onBlur={() => setDraft(String(value))}
        onFocus={e => e.target.select()}
        onKeyDown={e => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          const next = Math.min(max, Math.max(min, value + (e.key === 'ArrowUp' ? 1 : -1)));
          setDraft(String(next));
          onCommit(next);
        }}
        className="min-w-0 appearance-none border-0 bg-transparent p-0 text-right shadow-none outline-none ring-0 focus:outline-none focus:ring-0 focus-visible:ring-0"
        style={{ width: `${Math.max(2, draft.length || 1)}ch` }}
      />
      <span aria-hidden="true" className={/^\w/.test(suffix) ? 'ml-1' : undefined}>{suffix}</span>
    </label>
  );
}
