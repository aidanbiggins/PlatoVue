import * as React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'

import { cn } from '../../lib/utils'
import {
  BUTTON,
  BUTTON_SIZE,
} from '../../productivity-dashboard/components/common/buttonStyles'

/**
 * The shadcn button, retuned onto the app's own button contract:
 *  - colours come from `BUTTON.*` (V2 tokens, not `bg-secondary` / `bg-accent`)
 *  - every size clears the 44px touch target
 *  - `transition-colors`, never `transition-all`
 *
 * `productivity-dashboard/components/common/controls/Button` reads the same
 * constants, so the two can never drift. Prefer that one in new code — this
 * file exists for the shadcn import sites that already use it.
 */
const buttonVariants = cva(
  "whitespace-nowrap [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default: BUTTON.primary,
        destructive: BUTTON.danger,
        outline: BUTTON.secondary,
        secondary: BUTTON.secondary,
        ghost: BUTTON.ghost,
        link: BUTTON.link,
      },
      size: {
        default: BUTTON_SIZE.md,
        sm: BUTTON_SIZE.sm,
        lg: 'px-6',
        icon: 'min-w-[44px] min-h-[44px] px-0',
        'icon-sm': 'min-w-[44px] min-h-[44px] px-0',
        'icon-lg': 'min-w-[44px] min-h-[44px] px-0',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot : 'button'

  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
