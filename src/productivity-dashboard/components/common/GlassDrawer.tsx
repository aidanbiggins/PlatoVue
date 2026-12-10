/**
 * GlassDrawer now lives in the overlay design system
 * (`components/common/overlay/GlassDrawer.tsx`). This module stays as a
 * re-export so existing deep imports keep resolving.
 */
export { GlassDrawer, default } from './overlay/GlassDrawer';
export type { GlassDrawerProps } from './overlay/GlassDrawer';
