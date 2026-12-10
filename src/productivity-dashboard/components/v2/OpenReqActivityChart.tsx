import React, { useCallback, useMemo, useState } from 'react';
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { TrendingUp } from 'lucide-react';
import type { ApplicationJourney, ReqPipelineEvidence } from '../../services/openReqPipelineEvidence';
import { PIPELINE_STAGES } from '../../services/openReqPipelineEvidence';
import { openReqWeeklyActivity } from '../../services/openReqWeeklyActivity';
import { openReqActivityCalendar, seriesArrival } from '../../services/openReqActivityCalendar';
import type { CalendarDay } from '../../services/openReqActivityCalendar';
import { linearTrend } from '../../services/trendline';
import { CHART_AXIS_PROPS, CHART_GRID_PROPS, useChartDefaults } from '../../services/chartTheme';
import { evidenceLookup, evidenceRowOf, evidenceSection } from '../../services/evidenceRows';
import { format } from 'date-fns';
import type { EvidenceLookup } from '../../services/evidenceRows';
import { useDashboard } from '../../hooks/dashboardContextObject';
import { useCompactPresentation } from '../../contexts/CompactPresentationContext';
import { useEvidence } from './evidence';
import { LabelTitle, PanelTitle } from './HeadingsV2';
import { OpenReqActivityCalendar } from './OpenReqActivityCalendar';
import { Button, Disclosure, HelpPopoverButton, Segmented, Select } from '../common/controls';
import { ROLE_PANEL_HELP } from '../../help/pageHelp';
import { CHIP, CHIP_INTERACTIVE } from '../common/controls/controlStyles';
import { cn } from '../../../lib/utils';
import { usePrefersReducedMotion } from '../common/overlay/useOverlayTransition';
import { OVERLAY_ENTER_MS } from '../common/overlay/overlayConstants';
import { useIsMobile } from '../../hooks/useIsMobile';

type WeekRow = ReturnType<typeof openReqWeeklyActivity>['rows'][number];

/** Where the application sits now — the answer the week's rows are read against. */
function currentStatus(journey: ApplicationJourney) {
  if (journey.acceptedAt) return 'Offer accepted';
  if (!journey.active) return 'No longer active';
  return PIPELINE_STAGES.find(stage => stage.key === journey.current)?.label || 'Unmapped stage';
}

/**
 * One series toggle. The dot is the only thing that ties a chip to its line on
 * the chart, so the selected state is an outlined pill in the series colour
 * rather than a filled brand pill that would hide it. `Chip` cannot carry an
 * inline border colour, so this is the controls kit's chip class strings with
 * the one colour the chart palette supplies.
 */
function SeriesChip({ label, color, selected, onClick }: { label: string; color: string; selected: boolean; onClick: () => void }) {
  return <button
    type="button"
    aria-pressed={selected}
    onClick={onClick}
    style={{ borderColor: selected ? color : undefined }}
    className={cn(CHIP, CHIP_INTERACTIVE, 'bg-transparent', selected ? 'text-foreground' : 'border-border text-muted-foreground hover:bg-muted/50 hover:text-foreground')}
  >
    <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: color, opacity: selected ? 1 : 0.4 }} />
    {label}
  </button>;
}

/**
 * The store behind the evidence rows — requisition, recruiter, hiring manager.
 * The chart has no other access to it, and tests mock the dashboard here.
 */
function useActivityEvidenceLookup(): EvidenceLookup {
  // The store that keeps review queues: Open Req Status opens their rows too.
  const { state, storeWithReviewQueues } = useDashboard();
  const { requisitions, users } = storeWithReviewQueues ?? state.dataStore;
  return useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
}

export function OpenReqActivityChart({ evidence, cutoff, openedAt }: { evidence: ReqPipelineEvidence; cutoff: Date; openedAt?: Date | null }) {
  const reducedMotion = usePrefersReducedMotion();
  const { openEvidence } = useEvidence();
  const lookup = useActivityEvidenceLookup();
  // The public landing's example: the weekly chart alone, without its ? or
  // the daily squares, over the last eight weeks.
  const compact = useCompactPresentation();
  // A phone in the app (below 768; the landing's example is unchanged): the
  // stage chips in one row that swipes and the daily squares folded, a full
  // finger wide each.
  const phone = useIsMobile() && !compact;
  const [weeks, setWeeks] = useState(compact ? '8' : '12');
  const [selected, setSelected] = useState<string[] | null>(null);
  const [trend, setTrend] = useState(false);
  const [weekKey, setWeekKey] = useState('');
  const activity = useMemo(() => openReqWeeklyActivity(evidence, cutoff, Number(weeks), openedAt), [evidence, cutoff, weeks, openedAt]);
  // The landing's example starts on three stages whose colours read apart
  // (HM screen's violet sits too close to Onsite's purple); the others are a tap away.
  const startKeys = compact ? ['SCREEN', 'ONSITE', 'FINAL'] : null;
  const defaultKeys = activity.series.filter(item => item.key !== 'APPLIED' && item.key !== 'declined' && item.key !== 'withdrew' && (!startKeys || startKeys.includes(item.key)) && activity.rows.some(row => row.counts[item.key] > 0)).slice(0, 4).map(item => item.key);
  const keys = selected || (defaultKeys.length ? defaultKeys : activity.series.slice(0, 1).map(item => item.key));
  const geometry = useChartDefaults(activity.rows.length, { series: keys.length });
  const drawn = activity.series.filter(item => keys.includes(item.key)).slice(0, geometry.maxSeries);
  const chartData = useMemo(() => {
    const trends = new Map(activity.series.map(item => [item.key, linearTrend(activity.rows.flatMap((row, index) => row.partial ? [] : [{ x: index, y: row.counts[item.key] }]))]));
    return activity.rows.map((row, index) => ({ week: row.label, key: row.key, ...row.counts, ...Object.fromEntries(activity.series.map(item => {
      const fit = trends.get(item.key);
      return [`${item.key}Trend`, fit && !row.partial ? Math.max(0, fit.intercept + fit.slope * index) : null];
    })) }));
  }, [activity]);
  const total = activity.rows.reduce((count, row) => count + drawn.reduce((sum, item) => sum + row.counts[item.key], 0), 0);
  // Every application in this evidence belongs to this requisition, so its
  // recorded title names the role. No title means the sentence omits it.
  const roleTitle = useMemo(() => {
    const journey = evidence.stages.flatMap(stage => stage.ever)[0] || evidence.accepted[0];
    return journey ? lookup.reqById.get(journey.candidate.req_id)?.req_title || null : null;
  }, [evidence, lookup]);
  // A week opens the shared evidence drawer over the rows it plotted: one
  // section per series the chart draws, its row count equal to the number on the chart.
  const openWeek = useCallback((row: WeekRow) => {
    setWeekKey(row.key);
    openEvidence({
      title: `Week of ${row.label}`,
      subtitle: 'Weekly pipeline activity',
      description: `Applications first recorded in each stage during the week of ${row.label} – ${row.endLabel}${roleTitle ? `, for ${roleTitle}` : ''}.`,
      sections: drawn.flatMap(item => {
        const people = row.people[item.key] || [];
        if (!people.length) return [];
        return [evidenceSection(item.key, item.label, people.map(journey => evidenceRowOf(journey.candidate, lookup, {
          at: seriesArrival(journey, item.key),
          stage: currentStatus(journey),
        })), 'Arrived', 'source')];
      }),
      note: 'Names stay in Greenhouse unless the ATS supplied them. A person appears once per stage they entered that week.',
    });
  }, [drawn, lookup, openEvidence, roleTitle]);
  // The calendar counts the series the chart draws, so a week's squares add up
  // to the chart's week and a day opens the same series a week does.
  const drawnKeys = drawn.map(item => item.key).join(',');
  const calendar = useMemo(() => openReqActivityCalendar(activity, drawnKeys ? drawnKeys.split(',') : [], cutoff, openedAt), [activity, drawnKeys, cutoff, openedAt]);
  // A day selects its week in the week picker, and a day with arrivals opens
  // those rows: one section per series, its row count equal to the tooltip's.
  const openDay = useCallback((day: CalendarDay) => {
    setWeekKey(day.weekKey);
    if (!day.count) return;
    const dayLabel = format(day.date, 'EEE MMM d');
    openEvidence({
      title: dayLabel,
      subtitle: 'Daily pipeline activity',
      description: `Applications first recorded in each stage on ${format(day.date, 'EEEE, MMM d')}${roleTitle ? `, for ${roleTitle}` : ''}.`,
      sections: day.bySeries.map(item => evidenceSection(item.key, item.label, day.people[item.key].map(journey => evidenceRowOf(journey.candidate, lookup, {
        at: seriesArrival(journey, item.key),
        stage: currentStatus(journey),
      })), 'Arrived', 'source')),
      note: 'Names stay in Greenhouse unless the ATS supplied them. A person appears once per stage they entered that day.',
    });
  }, [lookup, openEvidence, roleTitle]);
  // How the chart counts is behind the title's ?, one wording shared with the
  // role page's help drawer and its Help article.
  const titleBlock = <div>
    <div className="flex flex-wrap items-center gap-2"><PanelTitle id="req-activity-title">Weekly pipeline activity</PanelTitle>{!compact && <HelpPopoverButton help={ROLE_PANEL_HELP.activity} label="About Weekly pipeline activity" />}</div>
    <p className="mt-1 text-xs text-muted-foreground">{activity.rows[0]?.label} – {cutoff.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</p>
  </div>;
  const windowSwitch = <Segmented ariaLabel="Activity history window" value={weeks} onChange={value => { setWeeks(value); setWeekKey(''); }} options={[{ value: '8', label: '8 weeks' }, { value: '12', label: '12 weeks' }]} />;
  const trendButton = <Button variant="ghost" aria-pressed={trend} onClick={() => setTrend(!trend)}><TrendingUp className="h-4 w-4" aria-hidden="true" />{/* As wide as its longer word either way, so flipping it never shifts the window switch beside it. */}<span className="inline-grid"><span aria-hidden="true" className="invisible col-start-1 row-start-1">Trend off</span><span className="col-start-1 row-start-1">Trend {trend ? 'on' : 'off'}</span></span></Button>;
  const chips = activity.series.map(item => <SeriesChip key={item.key} label={item.label} color={item.color} selected={keys.includes(item.key)} onClick={() => setSelected(keys.includes(item.key) ? keys.filter(key => key !== item.key) : [...keys, item.key])} />);
  // States, not method, under the chart beside the last week they describe:
  // the partial week, and the stage records with no date the chart cannot place.
  const notes = <div className="flex flex-wrap justify-end gap-x-3 gap-y-1 text-right text-xs text-muted-foreground">
    {activity.undated > 0 && <p>{activity.undated.toLocaleString()} undated stage {activity.undated === 1 ? 'record' : 'records'} left out{/* caption-ok: state, records the chart cannot place */}</p>}
    <p>Current week is partial</p>
  </div>;
  const seriesCap = keys.length > drawn.length && <p className="text-xs text-muted-foreground">Showing the first {drawn.length} of {keys.length} selected series on this screen. Deselect a series to compare another.</p>;
  const explore = <div><label id="req-activity-week-label" className="mb-2 block text-xs font-medium text-muted-foreground">Explore a week</label><Select id="req-activity-week" labelledBy="req-activity-week-label" placeholder="Select a week" value={weekKey} onChange={key => { const row = activity.rows.find(item => item.key === key); if (row) openWeek(row); }} options={activity.rows.map(row => ({ value: row.key, label: `Week of ${row.label}`, ...(row.partial ? { hint: 'Partial week' } : {}) }))} /></div>;
  return <section className="glass-chart space-y-4 rounded-2xl" aria-labelledby="req-activity-title">
    {compact ? <>
      <div className="flex flex-wrap items-center justify-between gap-3">{titleBlock}{windowSwitch}</div>
      <div role="group" aria-label="Visible role activity series" className="flex flex-wrap gap-2">{chips}</div>
      <div className="flex flex-wrap items-center justify-end gap-2">{trendButton}</div>
      {seriesCap}
    </> : <>
      {/* One header row: the title and its ? on the left, the window and Trend on the right. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">{titleBlock}<div className="flex items-center gap-1">{windowSwitch}{trendButton}</div></div>
      {/* Every chip stays: they are the legend (the dot ties a chip to its line) and the series switches. On a phone they swipe in one row. */}
      {phone
        ? <div role="group" aria-label="Visible role activity series" className="scroll-fade-x -mx-3 flex gap-2 overflow-x-auto whitespace-nowrap px-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0">{chips}</div>
        : <div role="group" aria-label="Visible role activity series" className="flex flex-wrap gap-2">{chips}</div>}
    </>}
    {/* The empty state takes the chart's own height, so clearing every series never moves what is below. */}
    {!drawn.length ? <p role="status" className="flex items-center justify-center text-center text-sm text-muted-foreground" style={{ height: geometry.height }}>Choose a series to see its weekly activity.{/* caption-ok: empty state, one sentence */}</p> : <div role="group" className="w-full" style={{ height: geometry.height }} aria-label="Weekly recorded arrivals chart">
      {/* A fixed height on the landing, where the frame mounts before its box has one (Recharts warned of a 0 height); the app keeps 100%. */}
      <ResponsiveContainer width="100%" height={compact ? geometry.height : '100%'}><ComposedChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 8 }} onClick={state => { const row = activity.rows.find(item => item.label === state.activeLabel); if (row) openWeek(row); }}>
        <CartesianGrid {...CHART_GRID_PROPS} vertical={false} /><XAxis {...CHART_AXIS_PROPS} {...geometry.xAxisProps} dataKey="week" /><YAxis {...CHART_AXIS_PROPS} allowDecimals={false} width={30} domain={[0, 'auto']} />
        <Tooltip filterNull formatter={(value, name) => [Number(value).toLocaleString(undefined, { maximumFractionDigits: 1 }), name]} />
        {drawn.map(item => <Area key={item.key} type="linear" dataKey={item.key} name={item.label} stroke={item.color} fill={item.color} fillOpacity={0.12} strokeWidth={2} isAnimationActive={!reducedMotion} animationBegin={reducedMotion ? 0 : OVERLAY_ENTER_MS} animationDuration={1500} animationEasing="ease" dot={{ r: 2 }} activeDot={{ r: 5 }} />)}
        {trend && drawn.map(item => <Line key={`${item.key}-trend`} type="linear" dataKey={`${item.key}Trend`} name={`${item.label} trend`} stroke={item.color} strokeDasharray="4 4" strokeOpacity={0.7} dot={false} activeDot={false} isAnimationActive={false} />)}
      </ComposedChart></ResponsiveContainer>
    </div>}
    {!!drawn.length && total === 0 && <p role="status" className="text-sm text-muted-foreground">No dated activity recorded for the selected series in this window.</p>}
    {/* The series cap follows the chart at every width, so choosing a fifth series never pushes the chart down. */}
    {!compact && seriesCap}
    {!compact && notes}
    {!compact && <div className="space-y-3 border-t border-border pt-3">
      {phone
        // Twelve weeks of full-size days is about 600px, so it is folded; opened, each week is a row of seven.
        ? <>
          <Disclosure variant="inline" summary={`Daily activity · ${calendar.total.toLocaleString()} recorded ${calendar.total === 1 ? 'arrival' : 'arrivals'}`}>
            <div className="space-y-3">
              <p className="text-xs text-muted-foreground">{calendar.total ? `Busiest day ${calendar.max.toLocaleString()}` : 'No dated arrivals in the selected series'}</p>
              <OpenReqActivityCalendar calendar={calendar} selectedWeek={weekKey} onDay={openDay} layout="rows" />
            </div>
          </Disclosure>
          {explore}
        </>
        // From lg up the week picker sits in a fixed column on the right of the
        // Daily activity header, with the squares below at full width, so switching
        // 8 and 12 weeks never moves it; below lg they stack. In the markup it still follows the
        // squares, so the keyboard reaches the days first and the picker after.
        : <div className="space-y-3 lg:grid lg:grid-cols-[minmax(0,1fr)_16rem] lg:items-start lg:gap-x-6 lg:gap-y-3 lg:space-y-0">
          <div className="min-w-0 lg:col-start-1 lg:row-start-1"><LabelTitle>Daily activity</LabelTitle><p className="mt-1 text-xs text-muted-foreground">{calendar.total ? `${calendar.total.toLocaleString()} recorded ${calendar.total === 1 ? 'arrival' : 'arrivals'} in the selected series · busiest day ${calendar.max.toLocaleString()}` : 'No dated arrivals in the selected series'}</p></div>
          <div className="min-w-0 lg:col-span-2 lg:row-start-2"><OpenReqActivityCalendar calendar={calendar} selectedWeek={weekKey} onDay={openDay} /></div>
          <div className="lg:col-start-2 lg:row-start-1">{explore}</div>
        </div>}
    </div>}
  </section>;
}
