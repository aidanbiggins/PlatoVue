/**
 * LeaderCharts — the three pictures on the Leader view.
 *
 * Presentational, like LeaderViewReport: everything comes from the pack, and
 * interaction arrives through callbacks that are absent on the public
 * snapshot. The org tiles stay navigable there (they only need counts);
 * opening rows and re-scoping the page are app-only, and so is a tile's
 * person linking to their team's page (off inside EntityLinksOff).
 */

import React, { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronRight, Crosshair, Rows3 } from 'lucide-react';
import { CHART_AXIS_PROPS, CHART_GRID_PROPS, getOrderedRamp, useChartDefaults } from '../../../services/chartTheme';
import { ScaleToggle, useChartScale } from '../../../hooks/useChartScale';
import { STAGE_COLORS, STATUS_COLORS } from '../../../chartColors';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { EmptyStateV2 } from '../EmptyStateV2';
import type { LeaderOrgNode, LeaderTeamRow, LeaderWeek } from '../../../services/leaderViewService';
import { EntityLink, useEntityLinksOn } from '../common/EntityLink';

/** Leader View's name on the pages its links open ("Back to Leader View"). */
export const LEADER_VIEW_LINK_FROM = 'Leader View';

const SNAPSHOT = 'A snapshot: the rows behind this number stay in the workspace.';

/** Tile width on a 12-column grid, by share of open roles. Literal classes so Tailwind generates them. */
const SPAN_CLASS: Record<number, string> = {
  3: 'md:col-span-3', 4: 'md:col-span-4', 5: 'md:col-span-5', 6: 'md:col-span-6', 7: 'md:col-span-7', 8: 'md:col-span-8',
  9: 'md:col-span-9', 10: 'md:col-span-10', 11: 'md:col-span-11', 12: 'md:col-span-12',
};

// ============================================
// 1. THE ORG, AS TILES OF OPEN ROLES
// ============================================

export interface LeaderOrgTilesProps {
  rootId: string | null;
  nodes: LeaderOrgNode[];
  hiresDays: number;
  /** Open the roles under a person. App only. */
  onOpen?: (node: LeaderOrgNode) => void;
  /** Re-scope the whole page to a person. App only. */
  onScope?: (node: LeaderOrgNode) => void;
}

export function LeaderOrgTiles({ rootId, nodes, hiresDays, onOpen, onScope }: LeaderOrgTilesProps) {
  const [currentId, setCurrentId] = useState<string | null>(rootId);
  const byId = useMemo(() => new Map(nodes.map(node => [node.id, node])), [nodes]);
  const current = (currentId && byId.get(currentId)) || (rootId ? byId.get(rootId) : undefined) || null;
  const children = useMemo(() => nodes.filter(node => node.parentId === current?.id), [nodes, current]);
  const withRoles = children.filter(node => node.openRoles > 0);
  const without = children.length - withRoles.length;
  const trail = useMemo(() => {
    const path: LeaderOrgNode[] = [];
    let node = current;
    let guard = 0;
    while (node && guard++ < 100) { path.unshift(node); node = node.parentId ? byId.get(node.parentId) ?? null : null; }
    return path;
  }, [current, byId]);
  const total = withRoles.reduce((sum, node) => sum + node.openRoles, 0);
  // A tile's person links to their team's page in the app; the tile's own button keeps its click.
  const linksOn = useEntityLinksOn();

  if (!current) {
    return <EmptyStateV2 size="sm" title="Choose a leader to see their org" description="Pick a person in the Hiring manager filter; their reporting chain is drawn here with open roles rolled up per branch." />;
  }

  return (
    <div className="p-4 space-y-3">
      <nav aria-label="Reporting chain" className="flex flex-wrap items-center gap-1 text-sm">
        {trail.map((node, index) => (
          <React.Fragment key={node.id}>
            {index > 0 && <ChevronRight className="w-3.5 h-3.5 text-muted-foreground" aria-hidden="true" />}
            {index < trail.length - 1 ? (
              <button type="button" onClick={() => setCurrentId(node.id)} className="min-h-[44px] md:min-h-[32px] px-1 rounded text-primary hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50">{node.name}</button>
            ) : (
              <span className="px-1 text-sm text-foreground font-medium">{node.name}</span>
            )}
          </React.Fragment>
        ))}
        <span className="ml-auto text-xs text-muted-foreground">
          {current.openRoles.toLocaleString()} open {current.openRoles === 1 ? 'role' : 'roles'} in this branch
          {current.needsAttention > 0 ? ` · ${current.needsAttention} need attention` : ''}
        </span>
      </nav>

      {withRoles.length === 0 ? (
        <div className="rounded-md border border-border/60 p-4">
          <p className="text-sm text-foreground">{current.openRoles > 0 ? `All ${current.openRoles.toLocaleString()} open roles here sit with ${current.name} directly.` : `No open roles under ${current.name}.`}</p>
          {current.openRoles > 0 && onOpen && (
            <button type="button" onClick={() => onOpen(current)} className="mt-2 min-h-[44px] inline-flex items-center gap-1.5 text-sm text-primary hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rounded px-1">
              <Rows3 className="w-4 h-4" aria-hidden="true" /> Open the roles
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-12 gap-2" role="list" aria-label={`Open roles under ${current.name}, by direct report`}>
          {withRoles.map(node => {
            // Width follows share of the branch's open roles on a two-row
            // scale (24 columns), so the biggest branches read bigger without
            // any one tile taking a whole row on a broad org.
            const span = Math.min(12, Math.max(3, Math.round((node.openRoles / total) * 24)));
            const descend = node.children > 0 && nodes.some(child => child.parentId === node.id && child.openRoles > 0);
            const tone = node.needsAttention > 0 ? STATUS_COLORS.warning : STATUS_COLORS.good;
            return (
              <div key={node.id} role="listitem" className={`min-w-0 col-span-12 sm:col-span-6 ${SPAN_CLASS[span]}`}>
                <div className="h-full rounded-md border border-border/60 bg-muted/20 p-3 flex flex-col gap-2" style={{ borderLeftWidth: 4, borderLeftColor: tone }}>
                  {/* A link cannot sit inside the tile's button: in the app the name stands above it. */}
                  {linksOn ? (
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-foreground truncate">
                        <EntityLink kind="team" id={node.id} from={LEADER_VIEW_LINK_FROM}><span className="min-w-0 truncate">{node.name}</span></EntityLink>
                      </div>
                      <TileButton node={node} descend={descend} hiresDays={hiresDays} onOpen={onOpen} onDescend={setCurrentId} />
                    </div>
                  ) : (
                    <TileButton node={node} descend={descend} hiresDays={hiresDays} onOpen={onOpen} onDescend={setCurrentId}>
                      <div className="text-sm font-medium text-foreground truncate">{node.name}</div>
                    </TileButton>
                  )}
                  {(onOpen || onScope) && (
                    <div className="mt-auto flex flex-wrap gap-x-3 gap-y-1 text-xs">
                      {onOpen && <button type="button" onClick={() => onOpen(node)} className="min-h-[44px] md:min-h-[32px] inline-flex items-center gap-1 text-primary hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rounded px-1"><Rows3 className="w-3.5 h-3.5" aria-hidden="true" /> Roles</button>}
                      {onScope && <button type="button" onClick={() => onScope(node)} className="min-h-[44px] md:min-h-[32px] inline-flex items-center gap-1 text-primary hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rounded px-1"><Crosshair className="w-3.5 h-3.5" aria-hidden="true" /> Scope page here</button>}
                      {descend && <button type="button" onClick={() => setCurrentId(node.id)} className="min-h-[44px] md:min-h-[32px] inline-flex items-center gap-1 text-muted-foreground hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rounded px-1">Reports <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" /></button>}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {without > 0 && (
        <p className="text-xs text-muted-foreground">{without.toLocaleString()} more direct {without === 1 ? 'report has' : 'reports have'} no open roles in their branch.</p>
      )}
    </div>
  );
}

/** A tile's own button: its title and numbers (and its person, when the name is not a link), stepping down or opening the roles. */
function TileButton({ node, descend, hiresDays, onOpen, onDescend, children }: { node: LeaderOrgNode; descend: boolean; hiresDays: number; onOpen?: (node: LeaderOrgNode) => void; onDescend: (id: string) => void; children?: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={() => (descend ? onDescend(node.id) : onOpen?.(node))}
      disabled={!descend && !onOpen}
      title={descend ? `Show ${node.name}'s reports` : onOpen ? `Open the ${node.openRoles} roles under ${node.name}` : SNAPSHOT}
      className={`text-left min-h-[44px] rounded outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default${children ? '' : ' block w-full'}`}
    >
      {children}
      {node.title && <div className="text-micro text-muted-foreground truncate">{node.title}</div>}
      <div className="mt-1 flex items-baseline gap-2">
        <span className=" text-2xl text-foreground tabular-nums">{node.openRoles.toLocaleString()}</span>
        <span className="text-xs text-muted-foreground">open {node.openRoles === 1 ? 'role' : 'roles'}{node.remaining != null ? ` · ${node.remaining.toLocaleString()} to fill` : ''}</span>
      </div>
      <div className="text-xs text-muted-foreground truncate">
        {node.needsAttention > 0 ? <span className="text-warning">{node.needsAttention} need attention · </span> : null}
        {node.active.toLocaleString()} in pipeline · {node.hires.toLocaleString()} {node.hires === 1 ? 'hire' : 'hires'} in {hiresDays}d
      </div>
    </button>
  );
}

// ============================================
// 2. PIPELINE BY DEPARTMENT
// ============================================

/**
 * The four stage groups are an order, not four categories, so they share one
 * hue that strengthens down the funnel. A green Offer read as "good" beside
 * the status colours above it; a ramp reads as "further along". The colours
 * come from the theme's ramp at render (`getOrderedRamp`).
 */
const GROUPS = [
  { key: 'review', label: 'Review' },
  { key: 'screen', label: 'Recruiter screen' },
  { key: 'interview', label: 'Interviews (HM screen–final)' },
  { key: 'offer', label: 'Offer' },
] as const;

export interface LeaderPipelineByTeamProps {
  teams: LeaderTeamRow[];
  onTeam?: (team: LeaderTeamRow) => void;
}

export function LeaderPipelineByTeam({ teams, onTeam }: LeaderPipelineByTeamProps) {
  const chart = useChartDefaults(teams.length);
  const ramp = getOrderedRamp();
  // Linear stacks the four stages into one bar per department. A log axis
  // cannot stack honestly (segments stop adding up), so log mode draws the
  // four stages side by side, which is what makes a handful of offers
  // readable next to hundreds in review.
  const [scale, setScale] = useChartScale('platovue.leader.pipelineScale', 'linear');
  const rows = useMemo(() => teams
    .filter(team => team.active > 0)
    .slice(0, chart.isMobile ? 6 : 10)
    .map(team => ({ name: team.team, review: team.pipeline[0], screen: team.pipeline[1], interview: team.pipeline[2], offer: team.pipeline[3], other: team.pipeline[4], total: team.active, team })), [teams, chart.isMobile]);
  const grouped = scale === 'log';
  const height = Math.max(160, Math.min(chart.isMobile ? 280 : 420, 48 + rows.length * (grouped ? 56 : 30)));
  if (rows.length === 0) return <div className="p-4"><EmptyStateV2 size="sm" title="No active applications" description="No department in this scope has an application in play." /></div>;
  return (
    <div className="p-4">
      <div className="flex justify-end mb-2">
        <ScaleToggle scale={scale} onChange={setScale} logHint="Log axis, one bar per stage, so a few offers stay visible beside hundreds in review" />
      </div>
      <figure role="img" aria-label="Active applications per department, split by stage group" className="m-0">
        <ResponsiveContainer width="100%" height={height}>
          <BarChart data={rows} layout="vertical" barSize={grouped ? 9 : 16} barGap={1} margin={{ top: 4, right: 24, left: 0, bottom: 4 }}>
            <CartesianGrid {...CHART_GRID_PROPS} horizontal={false} />
            {grouped
              ? <XAxis {...CHART_AXIS_PROPS} type="number" scale="log" domain={[1, 'auto']} allowDataOverflow allowDecimals={false} axisLine={false} />
              : <XAxis {...CHART_AXIS_PROPS} type="number" allowDecimals={false} axisLine={false} />}
            <YAxis {...CHART_AXIS_PROPS} tick={chart.xAxisProps.tick} type="category" dataKey="name" width={chart.isMobile ? 92 : 140} axisLine={false} />
            <Tooltip
              cursor={{ fill: 'hsl(var(--muted) / 0.3)' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload as (typeof rows)[number];
                return (
                  <div className="recharts-default-tooltip" style={{ padding: '8px 12px' }}>
                    <div className="text-xs font-semibold text-foreground mb-1">{d.name}</div>
                    <div className="text-xs text-foreground">{d.total.toLocaleString()} active applications</div>
                    <div className="text-micro text-muted-foreground">{GROUPS.map(group => `${group.label} ${d[group.key]}`).join(' · ')}{d.other ? ` · Other ${d.other}` : ''}</div>
                  </div>
                );
              }}
            />
            {/* Recharts sorts the legend by label unless told the order; the funnel order is the only one that reads right. */}
            <Legend {...chart.legendProps} itemSorter={item => GROUPS.findIndex(group => group.label === item.value)} />
            {GROUPS.map((group, index) => (
              <Bar key={group.key} dataKey={group.key} name={group.label} stackId={grouped ? undefined : 'pipeline'} fill={ramp[index]} minPointSize={grouped ? 2 : 0} radius={grouped || index === GROUPS.length - 1 ? [0, 4, 4, 0] : 0} className={onTeam ? 'cursor-pointer' : undefined} onClick={(bar) => { const team = (bar?.payload as { team?: LeaderTeamRow } | undefined)?.team; if (team) onTeam?.(team); }} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </figure>
    </div>
  );
}

// ============================================
// 3. MOMENTUM
// ============================================

export interface LeaderMomentumProps {
  weeks: LeaderWeek[];
  onWeek?: (week: LeaderWeek) => void;
  /** Offers extended on the roles in scope with no answer yet; a different count from the weekly offers out. */
  offersPending?: number;
  /** Opens those offers. Absent on the login-free page. */
  onOffersPending?: () => void;
}

function weekLabel(date: Date): string {
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function LeaderMomentum({ weeks, onWeek, offersPending, onOffersPending }: LeaderMomentumProps) {
  // Weeks before the loaded data starts are not drawn as zeros: the series
  // starts at the first week the data covers.
  const covered = useMemo(() => weeks.filter(week => week.covered !== false), [weeks]);
  const partial = covered.length < weeks.length;
  const chart = useChartDefaults(covered.length);
  const shown = chart.isMobile ? covered.slice(-13) : covered;
  const rows = useMemo(() => shown.map(week => ({ label: weekLabel(week.weekStart), hires: week.hires, offersOut: week.offersOut, week })), [shown]);
  const totalHires = rows.reduce((sum, row) => sum + row.hires, 0);
  const totalOffers = rows.reduce((sum, row) => sum + row.offersOut, 0);
  if (totalHires === 0 && totalOffers === 0) return <div className="p-4"><EmptyStateV2 size="sm" title="No hires or offers in this period" description={partial && !chart.isMobile ? `Nothing was hired or offered on a role in this scope in the ${shown.length} ${shown.length === 1 ? 'week' : 'weeks'} with data.` : `Nothing was hired or offered on a role in this scope in the last ${shown.length} weeks.`} /></div>;
  return (
    <div className="p-4">
      <figure role="img" aria-label="Hires and offers out per week" className="m-0">
        <ResponsiveContainer width="100%" height={chart.isMobile ? 220 : 260}>
          <ComposedChart data={rows} margin={{ top: 8, right: 16, left: 0, bottom: 4 }} onClick={(state) => { const index = (state as { activeTooltipIndex?: number } | null)?.activeTooltipIndex; if (index != null && rows[index]) onWeek?.(rows[index].week); }} className={onWeek ? 'cursor-pointer' : undefined}>
            <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
            <XAxis {...chart.xAxisProps} dataKey="label" interval={chart.isMobile ? 3 : 4} />
            <YAxis {...CHART_AXIS_PROPS} allowDecimals={false} axisLine={false} width={32} />
            <Tooltip
              cursor={{ fill: 'hsl(var(--muted) / 0.3)' }}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload as (typeof rows)[number];
                return (
                  <div className="recharts-default-tooltip" style={{ padding: '8px 12px' }}>
                    <div className="text-xs font-semibold text-foreground mb-1">Week of {d.label}</div>
                    <div className="text-xs text-foreground">{d.hires} {d.hires === 1 ? 'hire' : 'hires'} · {d.offersOut} {d.offersOut === 1 ? 'offer' : 'offers'} out</div>
                  </div>
                );
              }}
            />
            <Legend {...chart.legendProps} />
            {/* Hires and offers take their stage colours (HIRED green, OFFER
                amber), as every other hires and offers chart does. Offers are
                weekly counts: straight segments between dots, never a spline
                that invents peaks between weeks. */}
            <Bar dataKey="hires" name="Hires" fill={STAGE_COLORS.HIRED} radius={[3, 3, 0, 0]} maxBarSize={22} />
            <Line type="linear" dataKey="offersOut" name="Offers out" stroke={STAGE_COLORS.OFFER} strokeWidth={1.5} dot={{ r: 2, strokeWidth: 0, fill: STAGE_COLORS.OFFER }} activeDot={{ r: 4 }} />
          </ComposedChart>
        </ResponsiveContainer>
      </figure>
      <p className="text-xs text-muted-foreground mt-2">
        {totalHires.toLocaleString()} hires and {totalOffers.toLocaleString()} offers out over {partial && !chart.isMobile ? <>the {shown.length} {shown.length === 1 ? 'week' : 'weeks'} with data</> : <>the last {shown.length} weeks</>}, Monday to Sunday.{partial && !chart.isMobile ? ' Earlier weeks are before the loaded data starts.' : ''}
        {/* The offers still waiting on an answer, as of now: the number the
            Hires tile used to carry as its subtitle. It opens those offers. */}
        {offersPending != null && (onOffersPending ? (
          <>
            {' '}
            <button
              type="button"
              onClick={onOffersPending}
              className="inline-flex min-h-[44px] items-center rounded-md px-1 -mx-1 text-xs text-muted-foreground underline-offset-2 hover:underline hover:text-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              aria-label={`${offersPending.toLocaleString()} ${offersPending === 1 ? 'offer' : 'offers'} out now, awaiting an answer. Show them.`}
            >
              <span className="tabular-nums text-foreground">{offersPending.toLocaleString()}</span>
              <span className="ml-1">{offersPending === 1 ? 'offer' : 'offers'} out now, awaiting an answer.</span>
            </button>
          </>
        ) : (
          <> {offersPending.toLocaleString()} {offersPending === 1 ? 'offer' : 'offers'} out now, awaiting an answer.</>
        ))}
      </p>
    </div>
  );
}

/** A chart's panel: its title, and what the chart counts behind its "?" (the page help's sentence, LEADER_PANEL_HELP). */
export function ChartPanel({ title, help, children }: { title: string; help?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="glass-panel glass-chart min-w-0 overflow-hidden">
      <div className="px-4 pt-3">
        <SectionHeaderV2 title={title} help={help} />
      </div>
      {children}
    </section>
  );
}
