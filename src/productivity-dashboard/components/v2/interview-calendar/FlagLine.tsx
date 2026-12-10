/**
 * Why a visit needs a look, printed where the visit is: the amber dot, then
 * the card-length reason (`flagLine`) and "+N" for the rest. It wraps to a
 * second line rather than cutting the reason off; the tooltip and the drawer
 * carry the full wording. The same line on the week board, the day view, the
 * phone agenda and the list, so one mark means one thing everywhere.
 *
 * `described` says the element it sits in already tells screen readers the
 * reasons (a block's or row's description): the line is then visual only.
 */
import React from 'react';

export function FlagLine({ text, described = false, className = '' }: { text: string; described?: boolean; className?: string }) {
  return (
    <span className={`flex items-start gap-1.5 text-xs text-warning ${className}`} aria-hidden={described || undefined}>
      <span className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
      <span className="line-clamp-2 break-words">{text}</span>
    </span>
  );
}
