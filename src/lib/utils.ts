import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

/**
 * tailwind-merge only knows Tailwind's stock scales. `text-micro` and
 * `text-caption` are ours (tailwind.config.js → theme.extend.fontSize), so out
 * of the box it filed them under `text-color` and let a colour utility in the
 * same string delete them: `cn('text-micro …', 'text-muted-foreground')`
 * shipped without any font size at all, which is how every `<TinyLabel>`
 * rendered at the inherited size instead of 10px. Registering them as font
 * sizes puts them back in the right conflict group.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': [{ text: ['micro', 'caption'] }],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
