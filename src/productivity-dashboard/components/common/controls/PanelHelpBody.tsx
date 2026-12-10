/**
 * PanelHelpBody — one panel's help (help/panelHelp.ts) in the one short
 * format: the lead, the points as a list, and the fine print folded under
 * "How it's counted". The page's help drawer shows it with the fine print
 * open (`detailsOpen`).
 *
 * HelpPopoverButton — the panel's "?" for that help: a click opens it in a
 * popover at every width (a hover tooltip cannot hold a list or scroll). Esc
 * and a click outside close it. Long help scrolls inside the popover.
 */

import React from 'react';
import { HelpCircle } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../../../../components/ui/popover';
import { cn } from '../../../../lib/utils';
import type { PanelHelp } from '../../../help/panelHelp';
import { IconButton } from './IconButton';
import { Disclosure } from './Disclosure';

export function PanelHelpBody({ help, detailsOpen = false }: { help: PanelHelp; detailsOpen?: boolean }) {
  return (
    <div>
      <p className="text-sm font-medium text-foreground">{help.lead}</p>
      {help.points.length > 0 && (
        <ul className="mt-2 list-disc space-y-1 pl-4 text-sm text-foreground">
          {help.points.map(point => <li key={point}>{point}</li>)}
        </ul>
      )}
      {help.details && help.details.length > 0 && (
        <Disclosure variant="inline" size="sm" summary="How it's counted" defaultOpen={detailsOpen} className="mt-2">
          <ul className="space-y-1 text-xs text-muted-foreground">
            {help.details.map(detail => <li key={detail}>{detail}</li>)}
          </ul>
        </Disclosure>
      )}
    </div>
  );
}

export function HelpPopoverButton({ help, label, className }: { help: PanelHelp; label: string; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton aria-label={label} className={cn('-ml-1 md:-my-2', className)}>
          <HelpCircle className="h-4 w-4" aria-hidden="true" />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent
        collisionPadding={16}
        aria-label={label}
        className="w-[22rem] max-w-[calc(100vw-2rem)] max-h-[min(70vh,var(--radix-popover-content-available-height))] overflow-y-auto overscroll-contain rounded-xl p-4"
      >
        <PanelHelpBody help={help} />
      </PopoverContent>
    </Popover>
  );
}
