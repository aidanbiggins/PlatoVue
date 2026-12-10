/**
 * RowsAtGlance — a picture of a drawer section's rows, above its table.
 *
 * The rows counted one way at a time (recruiter, stage, source, when): a bar
 * per group, largest first, or a column per day, week or month for "When".
 * A bar is a button that narrows the table below to its rows; pressing it
 * again shows them all. The bars always add up to the section's count.
 *
 * The box keeps one height whichever way the rows are counted, so switching
 * never moves the table. A # / % switch at the end of the "Count by" row shows
 * each bar or column as its share of the section's count instead (the groups
 * never overlap and add up to the count, dates included); the bars and the rows
 * they open stay the same.
 */
import React from 'react';
import { Segmented } from '../../common/controls';
import { CountShareSwitch, countOrShare, formatShare, useCountShare, type CountShareMode } from '../CountShareSwitch';
import { GLANCE_LABEL, OTHER_KEY, type Glance, type GlanceDimension, type GlanceGroup } from './evidenceGlance';

/** A bar row's height: 28px on a desktop, the 44px touch target on a phone. */
const ROW_PX = { desktop: 28, phone: 44 };
/** The column chart's height, labels included. */
const COLUMNS_PX = 132;

/** The box height that fits the tallest of a section's pictures. */
export function glanceHeight(glances: readonly Glance[], phone: boolean): number {
  const row = phone ? ROW_PX.phone : ROW_PX.desktop;
  return Math.max(...glances.map(g => (g.dimension === 'when' && !phone
    ? COLUMNS_PX
    : (g.groups.length + (g.undated ? 1 : 0)) * row)));
}

interface Props {
  sectionLabel: string;
  glances: Glance[];
  dimension: GlanceDimension;
  picked: string | null;
  onDimension: (next: GlanceDimension) => void;
  onPick: (key: string | null) => void;
  phone: boolean;
}

export function RowsAtGlance({ sectionLabel, glances, dimension, picked, onDimension, onPick, phone }: Props) {
  const [mode, setMode] = useCountShare();
  const glance = glances.find(g => g.dimension === dimension) ?? glances[0];
  if (!glance) return null;
  const shareSwitch = (
    <span className="ml-auto shrink-0">
      <CountShareSwitch value={mode} onChange={setMode} ariaLabel={`Show ${sectionLabel} as`} />
    </span>
  );
  const height = glanceHeight(glances, phone);
  const toggle = (key: string) => onPick(picked === key ? null : key);
  return (
    <div data-rows-at-glance="" className="mb-3 rounded-lg border border-border/60 bg-muted/20 p-3">
      {glances.length > 1 && (
        <div className="mb-2 flex items-center gap-2">
          <span className="shrink-0 text-xs font-medium text-muted-foreground">Count by</span>{/* caption-ok: the switch's label */}
          <Segmented
            size="sm"
            ariaLabel={`Count ${sectionLabel} by`}
            value={glance.dimension}
            onChange={onDimension}
            options={glances.map(g => ({ value: g.dimension, label: GLANCE_LABEL[g.dimension] }))}
            className="min-w-0"
          />
          {shareSwitch}
        </div>
      )}
      {glances.length === 1 && (
        <div className="mb-2 flex items-center gap-2">
          <p className="text-xs font-medium text-muted-foreground">By {GLANCE_LABEL[glance.dimension].toLowerCase()}</p>{/* caption-ok: names what the bars count */}
          {shareSwitch}
        </div>
      )}
      <div style={{ height }} className="overflow-hidden">
        {glance.dimension === 'when' && !phone
          ? <Columns glance={glance} picked={picked} onToggle={toggle} mode={mode} />
          : <Bars glance={glance} picked={picked} onToggle={toggle} phone={phone} mode={mode} />}
      </div>
    </div>
  );
}

/** "Onsite: 2 of 6" (the pattern tests and probes read), with the share after it in % mode. */
const said = (group: GlanceGroup, glance: Glance, mode: CountShareMode = 'count') =>
  `${group.label}: ${group.count.toLocaleString()} of ${glance.total.toLocaleString()}${mode === 'share' ? `, ${formatShare(group.count, glance.total)}` : ''}`;

/** A bar's colour is its group's fixed colour (or the plain accent); its strength says what is picked. */
function barFill(group: GlanceGroup, picked: string | null): string {
  if (picked === null) return 'opacity-60 group-hover:opacity-80';
  return picked === group.key ? 'opacity-100' : 'opacity-25 group-hover:opacity-50';
}
const barColor = (group: GlanceGroup): string => group.tone ?? 'hsl(var(--accent))';

function Bars({ glance, picked, onToggle, phone, mode }: { glance: Glance; picked: string | null; onToggle: (key: string) => void; phone: boolean; mode: CountShareMode }) {
  const groups = glance.undated ? [...glance.groups, glance.undated] : glance.groups;
  const max = groups.reduce((m, g) => Math.max(m, g.count), 0);
  return (
    <ul className="space-y-0">
      {groups.map(group => {
        const row = (
          <>
            <span className={`w-2/5 shrink-0 truncate text-xs ${group.key === OTHER_KEY ? 'italic text-muted-foreground' : 'text-foreground'}`} title={group.label}>{group.label}</span>
            <span className="relative h-2.5 flex-1 rounded-full bg-border/40" aria-hidden="true">
              {group.count > 0 && <span className={`absolute inset-y-0 left-0 rounded-full transition-opacity ${barFill(group, picked)}`} style={{ width: `${Math.max((group.count / max) * 100, 3)}%`, backgroundColor: barColor(group) }} />}
            </span>
            <span className="w-12 shrink-0 text-right text-xs tabular-nums text-foreground">{countOrShare(mode, group.count, glance.total)}</span>
          </>
        );
        const rowClass = `flex w-full items-center gap-3 ${phone ? 'min-h-[44px]' : 'h-7'}`;
        return (
          <li key={group.key}>
            {group.count > 0 ? (
              <button type="button" onClick={() => onToggle(group.key)} aria-pressed={picked === group.key}
                aria-label={`${said(group, glance, mode)}. ${picked === group.key ? 'Show all rows' : 'Show these rows'}`}
                className={`group rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${rowClass}`}>
                {row}
              </button>
            ) : (
              <div className={rowClass} data-no-evidence={`Nothing recorded in ${group.label}`}>{row}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Columns({ glance, picked, onToggle, mode }: { glance: Glance; picked: string | null; onToggle: (key: string) => void; mode: CountShareMode }) {
  const max = glance.groups.reduce((m, g) => Math.max(m, g.count), glance.undated?.count ?? 0);
  // Every column is labelled when they fit; otherwise every nth, the last one always.
  const every = Math.max(1, Math.ceil(glance.groups.length / 10));
  const labelled = (index: number) => index % every === 0 || index === glance.groups.length - 1;
  const showCounts = glance.groups.length <= 16;
  const column = (group: GlanceGroup, index: number | null) => {
    const bar = (
      <>
        <span className="h-4 text-[11px] leading-4 tabular-nums text-muted-foreground">{showCounts || picked === group.key ? (group.count ? countOrShare(mode, group.count, glance.total) : '') : ''}</span>
        <span className="relative w-full flex-1" aria-hidden="true">
          {group.count > 0 && <span className={`absolute inset-x-0 bottom-0 rounded-t-sm transition-opacity ${barFill(group, picked)}`} style={{ height: `${Math.max((group.count / max) * 100, 4)}%`, backgroundColor: barColor(group) }} />}
        </span>
        <span className="h-4 w-full truncate text-center text-[11px] leading-4 text-muted-foreground">{index === null || labelled(index) ? group.label : ''}</span>
      </>
    );
    const cls = 'group flex h-full min-w-0 flex-1 flex-col items-center gap-1';
    return group.count > 0 ? (
      <button key={group.key} type="button" onClick={() => onToggle(group.key)} aria-pressed={picked === group.key}
        aria-label={`${said(group, glance, mode)}. ${picked === group.key ? 'Show all rows' : 'Show these rows'}`}
        title={`${group.label}: ${group.count.toLocaleString()} of ${glance.total.toLocaleString()}, ${formatShare(group.count, glance.total)}`}
        className={`${cls} rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50`}>
        {bar}
      </button>
    ) : (
      <div key={group.key} className={cls} data-no-evidence={`Nothing recorded in ${group.label}`}>{bar}</div>
    );
  };
  return (
    <div className="flex h-full items-stretch gap-3">
      <div className="flex h-full min-w-0 flex-1 items-stretch gap-0.5">
        {glance.groups.map((group, index) => column(group, index))}
      </div>
      {glance.undated && (
        <div className="flex h-full w-16 shrink-0 border-l border-border/50 pl-3">{column(glance.undated, null)}</div>
      )}
    </div>
  );
}
