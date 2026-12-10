/**
 * The role, folded to one line on a phone once a role is set: every input
 * that shapes the plan in a few words, a Change button that opens them in a
 * sheet, and a fixed two-line state line saying which date the page plans at
 * and the start date. The answer is the next thing on the page.
 */

import React, { forwardRef } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { Button } from '../../common/controls';
import { ViewStateLine } from '../common/ViewSheet';

interface Props {
  /** The role in words ("Engineering · Senior · 1 hire"). */
  role: string;
  /** How the page plans it ("Planning at the 75% date · no start date"). */
  plan: string;
  onChange: () => void;
}

export const BlueprintRoleLine = forwardRef<HTMLElement, Props>(function BlueprintRoleLine({ role, plan, onChange }, ref) {
  return (
    <section ref={ref} aria-label="The role" className="glass-panel p-4">
      <div className="flex items-start gap-3">
        <p className="min-w-0 flex-1 pt-2.5 text-sm font-medium text-foreground">{role}</p>
        <Button variant="secondary" icon={SlidersHorizontal} onClick={onChange} aria-label={`Change the role and plan: ${role}`} className="shrink-0">
          Change
        </Button>
      </div>
      <ViewStateLine className="mt-1">{plan}</ViewStateLine>
    </section>
  );
});

export default BlueprintRoleLine;
