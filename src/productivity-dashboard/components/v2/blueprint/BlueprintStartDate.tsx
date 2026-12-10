/**
 * The start date, without ever showing an empty date field. Safari greys
 * today's date into an empty date input, which reads as a date already set,
 * so the field stays hidden: the button opens the browser's own picker
 * (showPicker, called inside the click so the gesture counts), and a chosen
 * date shows in the page's own words with a clear button beside it. A
 * browser without showPicker falls back to the visible field.
 */

import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { CalendarDays, CalendarPlus, X } from 'lucide-react';
import { Button, Input } from '../../common/controls';
import { formatDay, parseDay } from './blueprintParams';

export interface StartDateHandle {
  /** Open the picker; call it from a click handler. */
  open: () => void;
}

interface Props {
  id: string;
  /** YYYY-MM-DD, or null. */
  value: string | null;
  min?: string;
  onChange: (value: string | null) => void;
}

export const BlueprintStartDate = forwardRef<StartDateHandle, Props>(function BlueprintStartDate({ id, value, min, onChange }, ref) {
  const input = useRef<HTMLInputElement>(null);
  const [fallback, setFallback] = useState(false);
  const open = () => {
    const el = input.current;
    if (!el) return;
    try {
      if (typeof el.showPicker === 'function') { el.showPicker(); return; }
    } catch { /* not allowed here: fall back to the visible field */ }
    setFallback(true);
  };
  useImperativeHandle(ref, () => ({ open }));
  const date = parseDay(value);

  if (fallback && !date) {
    return <Input id={id} type="date" value="" min={min} onChange={e => { setFallback(false); onChange(e.target.value || null); }} autoFocus />;
  }
  return (
    <div className="relative flex items-center gap-1">
      <Button
        id={id}
        variant="secondary"
        icon={date ? CalendarDays : CalendarPlus}
        className="w-full justify-start tabular-nums"
        onClick={open}
        aria-label={date ? `Start by ${formatDay(date)}. Change the date` : 'Add a start date'}
      >
        {date ? formatDay(date) : 'Add a start date'}
      </Button>
      {date && <Button variant="ghost" icon={X} aria-label="Clear the start date" onClick={() => onChange(null)} />}
      {/* Rendered (not display:none) so showPicker can open it; never seen. */}
      <input
        ref={input}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        data-testid="start-date-picker"
        className="pointer-events-none absolute bottom-0 left-0 h-px w-px opacity-0"
        value={value ?? ''}
        min={min}
        onChange={e => onChange(e.target.value || null)}
      />
    </div>
  );
});
