/**
 * usePhoneFold — a reference panel on the role page starts folded on a phone
 * (below 768): its header row alone, with a chevron that opens the body in
 * place. From 768 up the panel is always open and there is no chevron. The
 * owner's actions sit higher on the page; these panels are for looking up.
 */
import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { IconButton } from '../../common/controls';
import { useIsMobile } from '../../../hooks/useIsMobile';

export function usePhoneFold(title: string) {
  const phone = useIsMobile();
  const [opened, setOpened] = useState(false);
  const open = !phone || opened;
  const toggle = phone ? (
    <IconButton aria-expanded={opened} aria-label={`${opened ? 'Hide' : 'Show'} ${title}`} onClick={() => setOpened(value => !value)}>
      <ChevronDown className={`h-4 w-4 transition-transform motion-reduce:transition-none ${opened ? 'rotate-180' : ''}`} aria-hidden="true" />
    </IconButton>
  ) : undefined;
  /** Folded, the header loses its rule and margin, so the panel is one row. */
  const headerClass = open ? '' : '[&>div]:mb-0 [&>div]:border-0 [&>div]:pb-0';
  return { open, toggle, headerClass };
}
