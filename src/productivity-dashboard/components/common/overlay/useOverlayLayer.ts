import { useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { OVERLAY_Z } from './overlayConstants';

const activeLayers = new Map<symbol, number>();
const subscribers = new Set<() => void>();
const layerStep = (OVERLAY_Z.panel - OVERLAY_Z.backdrop) * 2;

export function getOverlayPopoverZ(): number {
  return Math.max(OVERLAY_Z.panel, ...Array.from(activeLayers.values()).map(value => value + 1));
}

function subscribe(listener: () => void) {
  subscribers.add(listener);
  return () => { subscribers.delete(listener); };
}

export function useOverlayPopoverZ(): number {
  return useSyncExternalStore(subscribe, getOverlayPopoverZ, () => OVERLAY_Z.panel);
}

export function useOverlayLayer(active: boolean) {
  const [panel, setPanel] = useState<number>(OVERLAY_Z.panel);

  useLayoutEffect(() => {
    if (!active) return;
    const identity = Symbol('overlay');
    const nextPanel = activeLayers.size
      ? Math.max(...Array.from(activeLayers.values())) + layerStep
      : OVERLAY_Z.panel;
    activeLayers.set(identity, nextPanel);
    subscribers.forEach(listener => listener());
    setPanel(nextPanel);
    return () => {
      activeLayers.delete(identity);
      subscribers.forEach(listener => listener());
    };
  }, [active]);

  return { panel, backdrop: panel - (OVERLAY_Z.panel - OVERLAY_Z.backdrop) };
}
