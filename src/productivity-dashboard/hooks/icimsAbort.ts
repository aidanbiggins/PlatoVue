/**
 * Shared abort flag and types for iCIMS event persistence.
 *
 * Extracted to its own module so useDataLifecycle can import it
 * without pulling in import.meta.url from useIcimsEventSynthesis
 * (which breaks Jest).
 */

/** Progress callback for synthesis sub-phases. */
export type SynthesisProgressCallback = (phase: 'compute' | 'persist', current: number, total: number) => void;

let abortPersistFlag = false;

/** Call to abort in-flight iCIMS persistence (belt-and-suspenders for Clear safety). */
export function abortIcimsPersist() {
  abortPersistFlag = true;
}

/** Read the current abort state. */
export function isIcimsPersistAborted(): boolean {
  return abortPersistFlag;
}

/** Reset the abort flag (call at the start of each synthesis). */
export function resetIcimsPersistAbort() {
  abortPersistFlag = false;
}
