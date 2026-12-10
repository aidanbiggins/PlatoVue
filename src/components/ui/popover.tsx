import * as React from 'react'
import * as PopoverPrimitive from '@radix-ui/react-popover'

import { cn } from '../../lib/utils'
import { useOverlayPopoverZ } from '../../productivity-dashboard/components/common/overlay/useOverlayLayer'
// `POPOVER_SURFACE` — the glass popover surface — is owned by the controls kit
// so this shared `PopoverContent`, the multi-select `SelectPopover` and the
// hiring-manager picker cannot drift apart: translucent glass, elevated
// shadow, `rounded-xl`, with `bg-popover` as the opaque fallback if the glass
// stylesheet is unavailable. Re-exported below for callers already importing
// it from here.
import { POPOVER_SURFACE } from '../../productivity-dashboard/components/common/controls/controlStyles'

/** Radix-driven enter/exit. 150ms fade + scale, matching the overlay family. */
const POPOVER_MOTION =
  'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 duration-150'

function Popover({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Root>) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />
}

function PopoverTrigger({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Trigger>) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />
}

function PopoverContent({
  className,
  align = 'center',
  sideOffset = 4,
  motion = 'auto',
  style,
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Content> & {
  /**
   * `auto` (default) uses the Radix data-state animation. `manual` drops it so
   * a caller driving its own transition (e.g. `useOverlayTransition` with
   * `forceMount`) is not animated twice.
   */
  motion?: 'auto' | 'manual'
}) {
  const overlayZ = useOverlayPopoverZ()
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        className={cn(
          POPOVER_SURFACE,
          motion === 'auto' && POPOVER_MOTION,
          'z-50 w-72 origin-center p-4 outline-none',
          className,
        )}
        {...props}
        style={{ ...style, zIndex: Math.max(Number(style?.zIndex) || 0, overlayZ) }}
      />
    </PopoverPrimitive.Portal>
  )
}

function PopoverAnchor({
  ...props
}: React.ComponentProps<typeof PopoverPrimitive.Anchor>) {
  return <PopoverPrimitive.Anchor data-slot="popover-anchor" {...props} />
}

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor, POPOVER_SURFACE }
