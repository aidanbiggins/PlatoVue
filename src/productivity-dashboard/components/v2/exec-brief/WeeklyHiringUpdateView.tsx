/**
 * WeeklyHiringUpdateView
 *
 * The hiring update, rendered. Presentational on purpose: it takes a pack
 * whose person names are already whatever they should be (real, or masked by
 * the caller) and reads no context — no `useDashboard`, no `useMask`, no
 * auth, no Supabase. That is what lets the same report render inside the app
 * and on the public `/share/:token` page, where none of those exist.
 *
 * The pack never carries a new hire's name. A signed-in caller that may see
 * names resolves them for the hires on screen and passes them in `names`;
 * the "New hire" column exists only when that prop is present, so `/share`
 * and accounts without the permission see the table without it.
 *
 * Everything on screen comes from the pack. The view adds no arithmetic of
 * its own. Actions (copy, download, share) belong to the caller and arrive
 * through `actions`.
 *
 * Juicebox outreach is one line under last week's activity, with a caption
 * saying what the counts are. When the report has no line, the pack's note
 * says why (in the app only: a shared link never carries a note).
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CHART_AXIS_PROPS, CHART_GRID_PROPS } from '../../../services/chartTheme';
import { STAGE_COLORS } from '../../../chartColors';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { DataTableV2, DataTableColumn } from '../table/DataTableV2';
import { SortDirection } from '../table/SortableHeaderV2';
import { PanelTitle, LabelTitle } from '../HeadingsV2';
import { OverlayEntityLink } from '../OverlayEntityLink';
import { PersonNameText } from '../common/personLine';
import {
  MONTHLY_SERIES_MONTHS,
  PIPELINE_PUSH_WEEKS,
  type RoleFilledRow,
  type WeeklyHiringUpdatePack,
} from '../../../services/weeklyHiringUpdateService';

const NA = '—';

/** What the outreach counts are, and what PlatoVue cannot see. */
export const OUTREACH_CAPTION = 'Counts from Juicebox, Monday to Sunday (UTC); PlatoVue does not see who was contacted.';

const ACCENT = STAGE_COLORS.HIRED;
const MUTED_BAR = 'hsl(var(--muted-foreground) / 0.35)';

export interface WeeklyHiringUpdateViewProps {
  /** Names in this pack are rendered as they are — mask before you pass it. */
  pack: WeeklyHiringUpdatePack;
  /**
   * New-hire names by candidate id, already masked by the caller. Present
   * only when the viewer may see candidate names; absent, the "New hire"
   * column is not rendered at all.
   */
  names?: Map<string, string>;
  /** Buttons for the header row (copy, download, share). */
  actions?: React.ReactNode;
  /**
   * Leave out the "Weekly hiring update" heading, for a container that already
   * titles it (the brief dialog). The public page keeps it.
   */
  hideTitle?: boolean;
  /**
   * Opens the Juicebox rows behind the outreach line. In the app only: the
   * public page has no rows to open, and the line stays text there.
   */
  onOutreachClick?: () => void;
  /**
   * In the brief dialog: closes it as a role's title opens the role page.
   * The public page has no links (EntityLinksOff), and its titles stay text.
   */
  onLeave?: () => void;
}

// ============================================
// SECTION HELPERS
// ============================================

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-6 last:mb-0">
      <LabelTitle className="mb-3 pb-2 border-b border-border/50">{title}</LabelTitle>
      {children}
    </section>
  );
}

function ChartFrame({ label, ariaLabel, children }: { label: string; ariaLabel: string; children: React.ReactElement }) {
  const isMobile = useIsMobile();
  return (
    <figure role="img" aria-label={ariaLabel} className="m-0">
      <p className="text-xs text-muted-foreground mb-1">{label}</p>
      <ResponsiveContainer width="100%" height={isMobile ? 160 : 200}>
        {children}
      </ResponsiveContainer>
    </figure>
  );
}

// ============================================
// COMPONENT
// ============================================

export function WeeklyHiringUpdateView({ pack, names, actions, hideTitle = false, onOutreachClick, onLeave }: WeeklyHiringUpdateViewProps) {
  const [sortColumn, setSortColumn] = useState<string>('reqTitle');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');

  const handleSort = useCallback((column: string, direction: SortDirection) => {
    setSortColumn(column);
    setSortDirection(direction);
  }, []);

  const { narrative, hires, rolesFilled, pipelinePushes } = pack;

  const weeklyData = hires.weekly.map((w) => ({ label: w.label, hires: w.hires, isRecord: w.isRecord }));
  const monthlyRecent = hires.monthly.slice(-MONTHLY_SERIES_MONTHS);
  const longView = hires.monthly;

  const sortedRows = useMemo(() => {
    const rows = [...rolesFilled.rows];
    const dir = sortDirection === 'desc' ? -1 : 1;
    rows.sort((a, b) => {
      const pick = (r: RoleFilledRow): string => {
        switch (sortColumn) {
          case 'kind': return r.kind;
          case 'reqNumber': return r.reqNumber;
          case 'hiringManagerName': return r.hiringManagerName ?? '';
          case 'recruiterName': return r.recruiterName ?? '';
          case 'newHire': return names?.get(r.candidateId) ?? '';
          default: return r.reqTitle;
        }
      };
      return pick(a).localeCompare(pick(b)) * dir;
    });
    return rows;
  }, [rolesFilled.rows, names, sortColumn, sortDirection]);

  // The "New hire" column exists only when the caller resolved names for this
  // viewer. On /share and for accounts without the permission there is no
  // prop, and no column: a hidden name is not shown as a blank.
  const columns: DataTableColumn<RoleFilledRow>[] = useMemo(() => [
    { key: 'reqTitle', header: 'Role', sortable: true, width: '30%', render: (r) => <span className="text-foreground"><OverlayEntityLink kind="role" id={r.reqId} from="Command Center" onLeave={onLeave}>{r.reqTitle}</OverlayEntityLink></span> },
    { key: 'kind', header: 'Kind', sortable: true, width: '14%', render: (r) => <span className="text-muted-foreground">{r.kind}</span> },
    { key: 'reqNumber', header: 'Req', sortable: true, width: '12%', cellClass: 'tabular-nums text-xs' },
    { key: 'hiringManagerName', header: 'Hiring manager', sortable: true, width: '16%', render: (r) => (r.hiringManagerName != null ? <PersonNameText name={r.hiringManagerName}>{r.hiringManagerName}</PersonNameText> : NA) },
    ...(names
      ? [{ key: 'newHire', header: 'New hire', sortable: true, width: '16%', render: (r: RoleFilledRow) => names.get(r.candidateId) ?? NA }]
      : []),
    { key: 'recruiterName', header: 'Recruiter', sortable: true, width: '12%', render: (r) => (r.recruiterName != null ? <PersonNameText name={r.recruiterName}>{r.recruiterName}</PersonNameText> : NA) },
  ], [names, onLeave]);

  return (
    <div className="bg-card border border-border rounded-lg p-4 md:p-6 shadow-sm" data-testid="weekly-hiring-update">
      {/* Header + export */}
      <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3 mb-5">
        <div className="shrink-0">
          {!hideTitle && <PanelTitle className="mb-0">Weekly hiring update</PanelTitle>}
          <p className={`text-xs text-muted-foreground${hideTitle ? '' : ' mt-1'}`}>
            Week of {pack.window.lastWeekLabel} · weeks run Monday to Sunday
          </p>
        </div>
        {actions}
      </div>

      {/* Headline */}
      <div className="mb-6 space-y-1.5" data-testid="hiring-update-headline">
        {narrative.month && <p className="text-base text-foreground leading-relaxed">{narrative.month}</p>}
        {narrative.sinceAnchor && <p className="text-sm text-muted-foreground">{narrative.sinceAnchor}</p>}
        {narrative.recordWeek && <p className="text-sm text-muted-foreground">{narrative.recordWeek}</p>}
        <p className="text-base text-foreground leading-relaxed pt-2">{narrative.week}</p>
        <p className="text-sm text-muted-foreground">{narrative.activity}</p>
        {narrative.outreach ? (
          <div data-testid="hiring-update-outreach">
            {onOutreachClick ? (
              <button
                type="button"
                onClick={onOutreachClick}
                className="-mx-1 w-full min-h-[44px] rounded-md px-1 text-left text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                {narrative.outreach}
              </button>
            ) : (
              <p className="text-sm text-muted-foreground">{narrative.outreach}</p>
            )}
            <p className="text-xs text-muted-foreground mt-0.5">{OUTREACH_CAPTION}</p>
          </div>
        ) : pack.outreach?.note && pack.outreach.state !== 'not_connected' ? (
          <p className="text-xs text-muted-foreground italic" data-testid="hiring-update-outreach-note">{pack.outreach.note}</p>
        ) : null}
      </div>

      {/* Charts */}
      {hires.weekly.length > 0 && (
        <Section title="Hires over time">
          {hires.historyNote && (
            <p className="text-xs text-muted-foreground mb-3">{hires.historyNote}</p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <ChartFrame
              label={`Weekly hires, last ${hires.weekly.length} weeks`}
              ariaLabel={`Weekly hires over the last ${hires.weekly.length} weeks${hires.recordWeek ? `, highest ${hires.recordWeek.hires} in the week of ${hires.recordWeek.label}` : ''}`}
            >
              <BarChart data={weeklyData} barCategoryGap="18%">
                <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
                <XAxis {...CHART_AXIS_PROPS} dataKey="label" interval="preserveStartEnd" minTickGap={28} />
                <YAxis {...CHART_AXIS_PROPS} allowDecimals={false} width={28} axisLine={false} />
                <Tooltip cursor={{ fill: 'hsl(var(--muted) / 0.3)' }} formatter={(v) => [`${v}`, 'Hires']} />
                <Bar dataKey="hires" radius={[2, 2, 0, 0]} maxBarSize={22}>
                  {weeklyData.map((w) => (
                    <Cell key={w.label} fill={w.isRecord ? ACCENT : MUTED_BAR} />
                  ))}
                </Bar>
              </BarChart>
            </ChartFrame>

            <ChartFrame
              label={`Monthly hires, last ${monthlyRecent.length} months`}
              ariaLabel={`Monthly hires over the last ${monthlyRecent.length} months`}
            >
              <BarChart data={monthlyRecent} barCategoryGap="18%">
                <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
                <XAxis {...CHART_AXIS_PROPS} dataKey="label" interval="preserveStartEnd" minTickGap={28} />
                <YAxis {...CHART_AXIS_PROPS} allowDecimals={false} width={28} axisLine={false} />
                <Tooltip cursor={{ fill: 'hsl(var(--muted) / 0.3)' }} formatter={(v, _n, item) => [`${v}`, item?.payload?.soFar ? 'Hires so far' : 'Hires']} />
                <Bar dataKey="hires" fill={ACCENT} radius={[2, 2, 0, 0]} maxBarSize={30} />
              </BarChart>
            </ChartFrame>
          </div>

          {longView.length > monthlyRecent.length && (
            <div className="mt-6">
              <ChartFrame
                label={`Long view: monthly hires, ${longView.length} months on record`}
                ariaLabel={`Monthly hires across all ${longView.length} months on record`}
              >
                <LineChart data={longView}>
                  <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
                  <XAxis {...CHART_AXIS_PROPS} dataKey="label" interval="preserveStartEnd" minTickGap={40} />
                  <YAxis {...CHART_AXIS_PROPS} allowDecimals={false} width={28} axisLine={false} />
                  <Tooltip formatter={(v, _n, item) => [`${v}`, item?.payload?.soFar ? 'Hires so far' : 'Hires']} />
                  {/* Monthly counts are discrete: a spline would draw months that never happened. */}
                  <Line type="linear" dataKey="hires" stroke={ACCENT} strokeWidth={1.5} dot={false} />
                </LineChart>
              </ChartFrame>
            </div>
          )}
        </Section>
      )}

      {/* Roles filled */}
      <Section title={`Roles filled last week (${rolesFilled.total})`}>
        {rolesFilled.total === 0 ? (
          <p className="text-sm text-muted-foreground">No roles were filled last week.</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground mb-3" data-testid="roles-filled-groups">
              {rolesFilled.groups.map((g) => `${g.label} (${g.count})`).join(' · ')}
            </p>
            <DataTableV2
              columns={columns}
              data={sortedRows}
              keyExtractor={(r) => r.candidateId}
              sortColumn={sortColumn}
              sortDirection={sortDirection}
              onSort={handleSort}
              minWidth="720px"
              caption="Roles filled last week"
              rowLabel={(r) => r.reqTitle}
              noEvidence="Each row is one hire made last week, with its requisition, hiring manager and recruiter: the table is the evidence. This report also renders on the public share page, where there is no candidate store to open."
            />
          </>
        )}
      </Section>

      {/* Offers out */}
      <Section title="Offers out">
        <p className="text-sm text-foreground">{narrative.offers}</p>
        {pack.offers.unplaceableOffers > 0 && (
          <p className="text-xs text-muted-foreground mt-1">
            {pack.offers.unplaceableOffers} resolved {pack.offers.unplaceableOffers === 1 ? 'offer has' : 'offers have'} no
            {' '}resolution date, so they are left out of the week-by-week comparison.
          </p>
        )}
      </Section>

      {/* Pipeline pushes */}
      {pipelinePushes.length > 0 && (
        <Section title={`Pipeline pushes (last ${PIPELINE_PUSH_WEEKS} weeks)`}>
          <ul className="space-y-1.5">
            {pipelinePushes.map((push) => (
              <li key={push.title} className="text-sm text-muted-foreground">
                <span className="text-foreground">{push.title}</span>
                {` (${push.activeCandidates} active): recruiter screens ${push.recruiterScreens} → team screens ${push.teamScreens} → offers out ${push.offersExtended}`}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

export default WeeklyHiringUpdateView;
