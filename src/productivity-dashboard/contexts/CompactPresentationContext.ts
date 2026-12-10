/**
 * How much of its method a screen prints. False everywhere in the app: every
 * note, caveat, legend and fallback line shows. True only around the public
 * landing's example screens, which keep the numbers, the marks and the one
 * line a reader needs, and leave the footnotes out. The numbers and what each
 * one opens are the same either way.
 */
import { createContext, useContext } from 'react';

export const CompactPresentationContext = createContext(false);

export function useCompactPresentation(): boolean {
  return useContext(CompactPresentationContext);
}
