/**
 * useOverlayHistory — while `active`, the overlay holds one history step, so
 * Android Back, the iOS back swipe and the browser's Back close it before
 * they leave the page. See `overlayHistory.ts` for how the step is kept out
 * of the router's way.
 */

import { useEffect, useRef } from 'react';
import { pushOverlayEntry } from './overlayHistory';

export function useOverlayHistory(active: boolean, onClose: () => void): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!active) return undefined;
    return pushOverlayEntry(() => onCloseRef.current());
  }, [active]);
}

export default useOverlayHistory;
