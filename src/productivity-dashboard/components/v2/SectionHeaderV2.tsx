import React from 'react';
import { HelpCircle } from 'lucide-react';
import { PanelTitle } from './HeadingsV2';
import { HelpPopoverButton, IconButton, InfoTip } from '../common/controls';
import { isPanelHelp, type PanelHelp } from '../../help/panelHelp';

/**
 * The one section header for a panel or chart section.
 *
 * A card title, so `PanelTitle` (one heading step for every card title) over a
 * `mb-3 pb-2 border-b border-border/50` rule. Local copies of this component
 * had drifted to `mb-4 pb-3 border-b border-border`, so the same header
 * changed shape between two tabs of the same screen.
 *
 * Every panel header outside Command Center is this one: the title, an
 * optional 16px muted `icon` (an icon, never a tile), a `badge` beside it, a
 * "?" with the panel's `help` (how it counts, as CommandCenterSectionHeader
 * does), and `actions` (controls) on the right. A `subtitle` under the title
 * is for a figure or a scope only (CLAUDE.md "Screens say less"). The help is
 * the same sentence the page's help drawer and its Help article carry: pass a
 * constant from help/pageHelp, never a second wording. A structured
 * `PanelHelp` (help/panelHelp.ts: a lead, points, folded details) opens in a
 * click popover at every width; a plain node keeps the hover tip.
 * `npm run ui:style-audit` flags a hand-built `border-b` header around a
 * PanelTitle in the files listed there.
 *
 * Inline actions share the title's row at every width: on a phone a small
 * control ("Export", a "?") sits beside the title and drops under it only
 * when the two do not fit. `actionsPlacement="below"` gives crowded controls
 * a full-width row of their own.
 */
export function SectionHeaderV2({
  title,
  subtitle,
  badge,
  actions,
  actionsPlacement = 'inline',
  icon,
  titleId,
  help,
  helpLabel,
}: {
  title: string;
  subtitle?: React.ReactNode;
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  actionsPlacement?: 'inline' | 'below';
  icon?: React.ReactNode;
  /** The title's id, for a section's aria-labelledby. */
  titleId?: string;
  /** How the panel counts, behind a "?" beside the title: a PanelHelp opens a click popover, anything else a hover tip. */
  help?: React.ReactNode | PanelHelp;
  /** The "?"'s name for screen readers; "About <title>" when omitted. */
  helpLabel?: string;
}) {
  return (
    <div className={`flex ${actionsPlacement === 'inline' ? 'flex-row flex-wrap items-center md:flex-row md:flex-wrap md:items-center' : 'flex-col items-stretch'} justify-between gap-3 mb-3 pb-2 border-b border-border/50`}>
      {/* The subtitle belongs to the title: under it, left-aligned, not
          pushed to the far edge where it read as a stray caption. */}
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {icon && (
            <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center text-muted-foreground [&>svg]:h-4 [&>svg]:w-4" aria-hidden="true">
              {icon}
            </span>
          )}
          <PanelTitle id={titleId}>{title}</PanelTitle>
          {badge}
          {isPanelHelp(help) ? (
            <HelpPopoverButton help={help} label={helpLabel ?? `About ${title}`} />
          ) : help && (
            <InfoTip side="top" content={<div className="text-xs">{help}</div>}>
              <IconButton aria-label={helpLabel ?? `About ${title}`} className="-my-2 -ml-1">
                <HelpCircle className="h-4 w-4" aria-hidden="true" />
              </IconButton>
            </InfoTip>
          )}
        </div>
        {subtitle && <div className="mt-0.5 text-xs text-muted-foreground">{subtitle}</div>}
      </div>
      {actions && (
        <div className={`flex min-w-0 max-w-full items-center gap-2 ${actionsPlacement === 'below' ? 'w-full' : 'md:flex-shrink-0'}`}>
          {actions}
        </div>
      )}
    </div>
  );
}

export default SectionHeaderV2;
