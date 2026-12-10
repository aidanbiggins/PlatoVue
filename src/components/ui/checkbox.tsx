import * as React from 'react'
import * as CheckboxPrimitive from '@radix-ui/react-checkbox'
import { CheckIcon, MinusIcon } from 'lucide-react'

import { cn } from '../../lib/utils'
import {
  CHECKBOX_BOX,
  CHECKBOX_BOX_CHECKED_STATE,
  CHECKBOX_BOX_IDLE,
} from '../../productivity-dashboard/components/common/controls/controlStyles'

/**
 * The one check box. Retuned onto `CHECKBOX_BOX` so the interactive box and
 * the decorative `CheckboxIndicator` inside listbox rows look identical.
 *
 * The box is 16px on purpose; the 44px touch target comes from the label row
 * around it — use `common/controls/Checkbox` with a `label` and you get it.
 */
function Checkbox({
  className,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        CHECKBOX_BOX,
        CHECKBOX_BOX_IDLE,
        CHECKBOX_BOX_CHECKED_STATE,
        'peer outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
        'aria-invalid:border-destructive disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="group/indicator flex items-center justify-center text-current"
      >
        {/* A part-checked box (a team with some of its people) shows a dash. */}
        <CheckIcon className="size-3.5 group-data-[state=indeterminate]/indicator:hidden" />
        <MinusIcon className="hidden size-3.5 group-data-[state=indeterminate]/indicator:block" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )
}

export { Checkbox }
