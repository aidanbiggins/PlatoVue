/**
 * Overlay design tokens.
 *
 * ONE z-index stack for every overlay in the app. `useOverlayLayer` allocates
 * successive panels above the preceding panel and backdrop; Escape ordering
 * is handled by the focus-trap stack in `hooks/useFocusTrap`.
 */
export const OVERLAY_Z = {
  backdrop: 1040,
  panel: 1050,
} as const;

/** Enter / exit motion budget, in milliseconds. */
export const OVERLAY_ENTER_MS = 220;
export const OVERLAY_EXIT_MS = 180;

export type OverlaySize = 'sm' | 'md' | 'lg' | 'xl';

/** Drawer widths (px), bounded by the viewport with floating edge gutters. */
export const DRAWER_WIDTHS: Record<OverlaySize, number> = {
  sm: 420,
  md: 560,
  lg: 720,
  xl: 960,
};

/** Modal widths (px), bounded by the viewport with floating edge gutters. */
export const MODAL_WIDTHS: Record<OverlaySize, number> = {
  sm: 448,
  md: 640,
  lg: 896,
  xl: 1152,
};
