'use client';

/**
 * Outreach and screen quality over the last QUALITY_WEEKS weeks, whatever the
 * master range (the FB overview's "Last 12 weeks"): both rates need weeks old
 * enough to judge, which the default "This week" never has. The two rates the
 * data can honestly measure, as insight cards, each with its rate over those
 * weeks. Positive response rate
 * by Juicebox contact week (complete weeks only; a week still collecting
 * replies is drawn and said so), and screen pass-through by week (screens too
 * recent to judge are pending, never misses). Each point opens its rows; a Juicebox week left
 * out (not synced, capped, read while running) is a gap with no rows, and says
 * why instead of opening an empty drawer.
 */

import React, { useCallback, useMemo } from 'react';
import { format } from 'date-fns';
import { useNavigate } from 'react-router-dom';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useAuth } from '../../../../contexts/AuthContext';
import { Button, Disclosure } from '../../common/controls';
import { EmptyStateV2 } from '../EmptyStateV2';
import { JUICEBOX_SETTINGS_PATH } from '../outreach/OutreachStatusNotice';
import { useEvidence } from '../evidence';
import { NA } from '../format';
import { CHART_AXIS_PROPS, CHART_GRID_PROPS, useChartDefaults } from '../../../services/chartTheme';
import type { OutreachSummary } from '../../../types/outreach';
import { QUALITY_WEEKS, type RecruiterProductivityReport } from '../../../types/recruiterProductivityTypes';
import { weekLabel } from '../../../services/outreachService';
import { outreachRowsEvidence, passThroughEvidence, type ProductivityEvidenceContext } from './productivityEvidence';
import { LEFT_OUT_REASON, type OutreachFacts } from './productivityRows';
import { PanelTitle, SectionTitle } from '../HeadingsV2';
import { CHART_PALETTE } from '../../../chartColors';
import { EvidenceStat } from './activityEvidence';
import { PRODUCTIVITY_COPY } from './productivityHelp';

interface Point {
  label: string;
  key: string;
  rate: number | null;
  detail: string;
  /** Set when the week has no rows to open (left out): why, shown in place of a button. */
  noEvidence: string | null;
}

/** The way to Juicebox settings, for an admin when Juicebox is not connected. */
function JuiceboxSettingsAction() {
  const navigate = useNavigate();
  return <Button variant="secondary" onClick={() => navigate(JUICEBOX_SETTINGS_PATH)}>Juicebox settings</Button>;
}

/** An empty card's words: one sentence as the title, or a short title with the reason under it. */
type EmptyWords = string | { title: string; description: string };

function RateChart({ id, title, points, onPick, empty, emptyAction, color }: { id: string; title: string; points: Point[]; onPick: (key: string) => void; empty: EmptyWords | null; /** A next step under the empty sentence. */ emptyAction?: React.ReactNode; color: string }) {
  const chart = useChartDefaults(points.length);
  // Scaled to the rates drawn, so a 4% line is not flat on a 0–100 axis: the
  // smallest round step that reaches the top rate in five ticks or fewer.
  const top = points.reduce((n, p) => (p.rate !== null && p.rate > n ? p.rate : n), 0);
  const step = [1, 2, 5, 10, 20, 25].find(s => Math.ceil(top / s) <= 5) ?? 25;
  const yTicks = Array.from({ length: Math.max(Math.ceil(top / step), 1) + 1 }, (_, i) => i * step);
  const yMax = yTicks[yTicks.length - 1];
  const byLabel = useMemo(() => new Map(points.map(p => [p.label, p])), [points]);
  // A click at a gap (no rate) opens nothing: the gap has no rows to add up.
  const handleClick = useCallback((next: { activeLabel?: string | number } | null) => {
    const label = next?.activeLabel;
    if (typeof label !== 'string') return;
    const point = byLabel.get(label);
    if (point && point.rate !== null && !point.noEvidence) onPick(point.key);
  }, [byLabel, onPick]);

  return (
    <div className="min-w-0" data-testid={id}>
      {empty ? (
        <EmptyStateV2 size="sm" title={typeof empty === 'string' ? empty : empty.title} description={typeof empty === 'string' ? undefined : empty.description} actions={emptyAction} />
      ) : (
        <>
          <div style={{ height: Math.min(chart.height, 220) }} className="w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} onClick={handleClick as never}>
                <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
                <XAxis dataKey="label" {...CHART_AXIS_PROPS} {...chart.xAxisProps} />
                <YAxis {...CHART_AXIS_PROPS} width={36} domain={[0, yMax]} ticks={yTicks} tickFormatter={(v: number) => `${v}%`} />
                <Tooltip
                  cursor={{ stroke: 'hsl(var(--border))' }}
                  contentStyle={{ background: 'hsl(var(--card))', border: '1px solid hsl(var(--border))', borderRadius: 8, fontSize: 12 }}
                  formatter={(value, _name, item) => [typeof value === 'number' ? `${Math.round(value)}%` : NA, (item?.payload as Point | undefined)?.detail ?? '']}
                />
                <Line type="monotone" dataKey="rate" stroke={color} strokeWidth={2} dot={{ r: 3, cursor: 'pointer', fill: color }} activeDot={{ r: 5, cursor: 'pointer' }} connectNulls={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <Disclosure summary="Weeks" size="sm" variant="inline" className="mt-2">
            <ul className="flex flex-wrap gap-x-3">
              {points.map(p => (
                <li key={p.key}>
                  {p.noEvidence ? (
                    <span className="inline-flex min-h-[44px] items-center text-xs" title={p.noEvidence} data-no-evidence={p.noEvidence}>
                      <span className="text-muted-foreground">{p.label}</span>{' '}
                      <span className="ml-1 tabular-nums text-muted-foreground">{NA}</span>
                      <span className="sr-only">, {p.noEvidence}</span>
                    </span>
                  ) : (
                    <EvidenceStat label={`${title}, week of ${p.label}`} onClick={() => onPick(p.key)}>
                      <span className="text-xs">
                        <span className="text-muted-foreground">{p.label}</span>{' '}
                        <span className="tabular-nums text-foreground">{p.rate === null ? NA : `${Math.round(p.rate)}%`}</span>
                      </span>
                    </EvidenceStat>
                  )}
                </li>
              ))}
            </ul>
          </Disclosure>
        </>
      )}
    </div>
  );
}

/**
 * One insight card, as on the FB overview: the title, the rate over the
 * whole range on the right (opening its rows), the weekly line underneath.
 * What each rate measures is in the page's help.
 */
function QualityCard({ id, title, overall, children }: {
  id: string;
  title: string;
  overall: { text: string; detail: string; label: string; onClick: () => void } | null;
  children: React.ReactNode;
}) {
  return (
    <section className="glass-panel min-w-0 p-4" aria-labelledby={`${id}-title`}>
      <div className="mb-3 flex items-start justify-between gap-3">
        <PanelTitle id={`${id}-title`} className="min-w-0">{title}</PanelTitle>
        {overall && (
          <EvidenceStat label={overall.label} onClick={overall.onClick} className="shrink-0 flex-col items-end justify-center">
            <span className="text-2xl font-semibold leading-none tracking-tight text-foreground">{overall.text}</span>
            <span className="mt-1 text-xs text-muted-foreground">{overall.detail}</span>
          </EvidenceStat>
        )}
      </div>
      {children}
    </section>
  );
}

export interface ProductivityQualityProps {
  report: RecruiterProductivityReport;
  /** Juicebox outreach over the last QUALITY_WEEKS weeks (not the range). */
  outreach: OutreachFacts;
  summary: OutreachSummary;
  ctx: ProductivityEvidenceContext;
  /** "Jul 1 – Sep 29, 2026". */
  spanLabel: string;
  /** "the team", or "the selected recruiters". */
  subject: string;
}

export function ProductivityQuality({ report, outreach, summary, ctx, spanLabel, subject }: ProductivityQualityProps) {
  const { openEvidence } = useEvidence();
  const { userRole } = useAuth();
  // Admins connect Juicebox in Settings; members are told it is not connected and nothing more.
  const connectAction = summary.status.kind === 'not_connected' && (userRole === 'admin' || userRole === 'super_admin')
    ? <JuiceboxSettingsAction />
    : undefined;

  // ── Positive response rate, by Juicebox contact week ─────
  const replyWeeks = outreach.weeks.filter(w => !w.current);
  const replyPoints: Point[] = replyWeeks.map(w => {
    const complete = w.completeness === 'complete' && w.contacted !== null && w.contacted > 0;
    const leftOut = w.completeness !== 'complete' ? `Left out: ${LEFT_OUT_REASON[w.completeness as keyof typeof LEFT_OUT_REASON]}` : null;
    return {
      label: weekLabel(w.weekStart),
      key: w.weekStart,
      rate: complete ? ((w.interested ?? 0) / w.contacted!) * 100 : null,
      detail: leftOut ?? `${(w.interested ?? 0).toLocaleString()} of ${(w.contacted ?? 0).toLocaleString()}${(w.stillRunning ?? 0) > 0 ? ' · replies still coming in' : ''}`,
      noEvidence: leftOut ? `${leftOut}, so its replies are not counted and there are no rows to open.` : null,
    };
  });
  const replyEmpty = !outreach.known
    ? (outreach.unknownReason === 'Juicebox is not connected'
      ? PRODUCTIVITY_COPY.connectJuicebox
      // The facts speak of "this range"; here the weeks are the last 12.
      : report.qualityWeeks ? outreach.unknownReason?.replace(/in this range$/, `in the last ${QUALITY_WEEKS} weeks`) ?? null : outreach.unknownReason)
    : replyPoints.length === 0 ? `No complete Juicebox week in the last ${QUALITY_WEEKS} weeks.` : null;
  const stillComing = replyWeeks.filter(w => w.completeness === 'complete' && (w.stillRunning ?? 0) > 0).map(w => weekLabel(w.weekStart));
  const openReplyWeek = useCallback((weekStart: string) => {
    const week = outreach.weeks.find(w => w.weekStart === weekStart);
    if (!week || week.completeness !== 'complete') return;
    openEvidence(outreachRowsEvidence(summary, { rowIds: week.rowIds, measure: 'interested', title: `Positive replies · week of ${weekLabel(weekStart)}`, weeks: [weekStart] }));
  }, [outreach.weeks, summary, openEvidence]);

  // ── Screen pass-through, by week ─────────────────────────
  // The last QUALITY_WEEKS weeks; a report cached before they existed falls back to the range's weeks.
  const screenWeeks = useMemo(
    () => [...(report.qualityWeeks ?? report.weeks)].sort((a, b) => a.start - b.start),
    [report.qualityWeeks, report.weeks],
  );
  const screenPoints: Point[] = screenWeeks.map(w => {
    const pt = w.screenPassThrough;
    return {
      label: format(new Date(w.start), 'MMM d'),
      key: String(w.start),
      rate: pt.matured > 0 && report.maturityDays !== null ? (pt.advanced / pt.matured) * 100 : null,
      detail: `${pt.advanced} of ${pt.matured} judged${pt.pending > 0 ? ` · settling (${pt.pending} pending)` : ''}`,
      noEvidence: null,
    };
  });
  // No recorded screens: the page's notice already says so in a sentence, so
  // the card's headline is the need and the sentence sits under it.
  const screenEmpty: EmptyWords | null = !report.recorded.screens
    ? { title: 'Needs recorded screens', description: report.unknownNote ?? 'The data records no screens, so pass-through cannot be measured.' }
    : report.maturityDays === null ? 'Too early to judge: screens in these weeks have not had time to reach an HM screen.' : null;
  const settling = screenWeeks.reduce((n, w) => n + w.screenPassThrough.pending, 0);
  const openScreenWeek = useCallback((key: string) => {
    const week = screenWeeks.find(w => String(w.start) === key);
    if (!week) return;
    openEvidence(passThroughEvidence(ctx, week.screenPassThrough, { title: `Screen pass-through · week of ${format(new Date(week.start), 'MMM d')}`, subject, spanLabel: `Week of ${format(new Date(week.start), 'MMM d')}` }));
  }, [screenWeeks, ctx, openEvidence, subject]);

  const leftOut = outreach.leftOutWeeks.map(w => `${weekLabel(w.weekStart)} (${LEFT_OUT_REASON[w.reason]})`);

  // ── Over the whole window ────────────────────────────────
  // Replies over the counted weeks, screens judged over the same weeks.
  const team = outreach.team;
  const replyOverall = !replyEmpty && team && team.contacted > 0
    ? {
      text: `${Math.round((team.interested / team.contacted) * 100)}%`,
      detail: `${team.interested.toLocaleString()} of ${team.contacted.toLocaleString()}`,
      label: `Positive response rate over the counted weeks, ${Math.round((team.interested / team.contacted) * 100)}%, ${team.interested.toLocaleString()} of ${team.contacted.toLocaleString()}`,
      onClick: () => openEvidence(outreachRowsEvidence(summary, { rowIds: team.rowIds, measure: 'interested', title: 'Positive replies', weeks: outreach.countedWeeks })),
    }
    : null;
  const pass = screenWeeks.reduce((sum, w) => ({
    matured: sum.matured + w.screenPassThrough.matured,
    advanced: sum.advanced + w.screenPassThrough.advanced,
    pending: sum.pending + w.screenPassThrough.pending,
    advancedIds: [...sum.advancedIds, ...w.screenPassThrough.advancedIds],
    missedIds: [...sum.missedIds, ...w.screenPassThrough.missedIds],
    pendingIds: [...sum.pendingIds, ...w.screenPassThrough.pendingIds],
  }), { matured: 0, advanced: 0, pending: 0, advancedIds: [] as number[], missedIds: [] as number[], pendingIds: [] as number[] });
  const lastWeeks = !!report.qualityWeeks;
  const windowLabel = lastWeeks ? `Last ${QUALITY_WEEKS} weeks` : spanLabel;
  const overWindow = lastWeeks ? `the last ${QUALITY_WEEKS} weeks` : 'the range';
  const passOverall = !screenEmpty && pass.matured > 0
    ? {
      text: `${Math.round((pass.advanced / pass.matured) * 100)}%`,
      detail: `${pass.advanced.toLocaleString()} of ${pass.matured.toLocaleString()} judged`,
      label: `Screen pass-through over ${overWindow}, ${Math.round((pass.advanced / pass.matured) * 100)}%, ${pass.advanced.toLocaleString()} of ${pass.matured.toLocaleString()} judged`,
      onClick: () => openEvidence(passThroughEvidence(ctx, pass, { title: 'Screen pass-through', subject, spanLabel: lastWeeks ? overWindow : spanLabel })),
    }
    : null;

  return (
    <section id="productivity-quality" aria-labelledby="productivity-quality-title" className="space-y-3">
      {/* The window stays: it is not the master range. What Juicebox cannot
          measure is in the page's help. */}
      <div className="flex flex-wrap items-baseline gap-x-2">
        <SectionTitle id="productivity-quality-title">Outreach and screen quality</SectionTitle>
        <span className="text-xs text-muted-foreground tabular-nums">{windowLabel}</span>
      </div>
      <div className={`grid grid-cols-1 gap-3 ${report.recorded.screens ? 'md:grid-cols-2' : ''}`}>
        <QualityCard id="quality-replies-card" title="Positive response rate" overall={replyOverall}>
          <RateChart id="quality-replies" title="Positive response rate" points={replyPoints} onPick={openReplyWeek} empty={replyEmpty} emptyAction={connectAction} color={CHART_PALETTE.PRIMARY} />
          {!replyEmpty && leftOut.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Gaps: {leftOut.join(', ')}.</p>}
          {!replyEmpty && stillComing.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Replies still coming in for {stillComing.join(', ')}.</p>}
        </QualityCard>
        {/* No recorded screens: the page notice says so, and a card that can only say "needs recorded screens" is left out. */}
        {report.recorded.screens && <QualityCard id="quality-screens-card" title="Screen pass-through" overall={passOverall}>
          <RateChart id="quality-screens" title="Screen pass-through" points={screenPoints} onPick={openScreenWeek} empty={screenEmpty} color={CHART_PALETTE.SECONDARY} />
          {!screenEmpty && (
            <p className="mt-1 text-xs text-muted-foreground">
              Judged {report.maturityDays} days after the screen.{settling > 0 ? ` The latest weeks are still settling: ${settling.toLocaleString()} ${settling === 1 ? 'screen is' : 'screens are'} pending.` : ''}
            </p>
          )}
        </QualityCard>}
      </div>
    </section>
  );
}
