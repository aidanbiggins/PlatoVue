import * as React from 'react'

import { cn } from '../../lib/utils'
import { INPUT } from '../../productivity-dashboard/components/common/controls/controlStyles'

/**
 * The shadcn input, retuned onto the app's field contract: 44px tall, muted
 * surface, token border, `focus-visible` ring. Shares `INPUT` with
 * `productivity-dashboard/components/common/controls/Input`, which is the one
 * to reach for in new code (it adds label/hint/error and icon slots).
 */
function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        INPUT,
        'file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground',
        'selection:bg-primary selection:text-primary-foreground',
        'aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive/40',
        className,
      )}
      {...props}
    />
  )
}

export { Input }
