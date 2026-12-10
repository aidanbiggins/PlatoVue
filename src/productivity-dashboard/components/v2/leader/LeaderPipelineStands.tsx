/**
 * Where the pipeline stands: each stage's active applications, split by how
 * long they have sat in that stage. Each bar is its own stage's whole, so the
 * few at Offer read as clearly as the thousands at Review; the count beside
 * it carries the size. The line above says the one thing a leader needs:
 * how much of the pipeline has stopped moving. Every band opens the
 * applications in it (or, on a shared link, the roles holding them).
 *
 * A shared link made before time in stage was measured carries counts only;
 * it draws the counts.
 */
import React from 'react';
import { leaderStageCovers, leaderStageName, PIPELINE_WAIT_BANDS, type LeaderPipelineStage } from '../../../services/leaderViewService';
import { STATUS_COLORS } from '../../../chartColors';
import { useCompactPresentation } from '../../../contexts/CompactPresentationContext';
import { useIsMobile } from '../../../hooks/useIsMobile';

/** Tailwind's xl: above it the bar is the one target per band; below it the count chips are. */
const XL_BREAKPOINT = 1280;

/** Band colours, the charts' status set: fine, slowing, stopped, unknown (hatched, never read as fresh). */
const BAND_FILL = [
  `${STATUS_COLORS.healthy}b3`,
  STATUS_COLORS.warning,
  STATUS_COLORS.critical,
  `repeating-linear-gradient(135deg, ${STATUS_COLORS.neutral}8c 0 4px, ${STATUS_COLORS.neutral}33 4px 8px)`,
];

const share = (part: number, whole: number) => {
  if (!whole || !part) return '0%';
  const pct = (part / whole) * 100;
  return pct < 1 ? '<1%' : `${Math.round(pct)}%`;
};

interface Props {
  stages: LeaderPipelineStage[];
  onStage: (label: string) => void;
  onBand: (label: string, band: number) => void;
}

export function LeaderPipelineStands({ stages, onStage, onBand }: Props) {
  // The public landing's example: the bars and the bands in them, without the method lines.
  const compact = useCompactPresentation();
  // Below xl every band also has a 44px count chip under the bar, so the 28px
  // bar segments leave the tab order there: one target per band, not two.
  const belowXl = useIsMobile(XL_BREAKPOINT);
  // A phone (below 768): the bar is drawn, not tapped (a finger cannot tell a
  // 6px band from its neighbour). How time in stage is measured is in the page's help.
  const phone = useIsMobile() && !compact;
  const total = stages.reduce((sum, stage) => sum + stage.count, 0);
  // Other shows only when something sits in an unmapped stage.
  const shown = stages.filter(stage => stage.label !== 'Other' || stage.count > 0);
  const measured = shown.every(stage => Array.isArray(stage.wait) && stage.wait.length === PIPELINE_WAIT_BANDS.length);
  const bandTotal = (band: number) => shown.reduce((sum, stage) => sum + (stage.wait?.[band] ?? 0), 0);

  if (!measured) {
    return (
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {shown.map(stage => (
          <button
            key={stage.label}
            type="button"
            onClick={() => onStage(stage.label)}
            title={`Open what sits at ${leaderStageName(stage.label)}${leaderStageCovers(stage.label) ? ` (${leaderStageCovers(stage.label)})` : ''}`}
            className="min-h-[44px] text-left rounded-md px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-muted/30 transition-colors"
          >
            <div className="text-xs font-medium text-muted-foreground truncate">{leaderStageName(stage.label)}</div>
            <div className=" text-2xl text-foreground tabular-nums">{stage.count.toLocaleString()}</div>
            <div className="text-xs text-muted-foreground">{share(stage.count, total)} of pipeline</div>
          </button>
        ))}
      </div>
    );
  }

  const stuck = bandTotal(2);
  const waiting = bandTotal(1);
  const unknown = bandTotal(3);
  const measuredTotal = total - unknown;
  const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

  // What each stage's line says: its longest wait that has anyone in it.
  // "All …" only when every application in the stage is in that band.
  const headlineOf = (stage: LeaderPipelineStage) => {
    const wait = stage.wait as number[];
    const band = wait[2] > 0 ? 2 : wait[1] > 0 ? 1 : wait[0] > 0 ? 0 : 3;
    const all = wait[band] === stage.count;
    const text = band === 3
      ? `${all ? 'None has a verified stage date' : `${wait[3].toLocaleString()} ${PIPELINE_WAIT_BANDS[3].phrase}`}`
      : `${all ? 'All' : wait[band].toLocaleString()} ${PIPELINE_WAIT_BANDS[band].phrase}`;
    const note = band !== 3 && wait[3] > 0 ? `${wait[3].toLocaleString()} unverified` : null;
    return { band, text, note };
  };

  return (
    <div className="space-y-4">
      {!compact && <p className="text-sm text-foreground">
        {measuredTotal === 0 ? (
          <>None of the {total.toLocaleString()} active {plural(total, 'application has', 'applications has')} a verified stage date, so how long they have waited is unknown.</>
        ) : (
          <>
            {stuck === 0 ? (
              // "0 … and 47 more" dangles: with nothing stuck, the waiting count stands on its own.
              <>
                None of the {measuredTotal.toLocaleString()} active {plural(measuredTotal, 'application', 'applications')} with a verified stage date has waited {PIPELINE_WAIT_BANDS[2].label} in its stage
                {waiting > 0 && <span className="text-muted-foreground">; {waiting.toLocaleString()} {plural(waiting, 'has', 'have')} waited {PIPELINE_WAIT_BANDS[1].label}</span>}.
              </>
            ) : (
              <>
                <span className="font-semibold tabular-nums">{stuck.toLocaleString()}</span> of the {measuredTotal.toLocaleString()} active {plural(measuredTotal, 'application', 'applications')} with a verified stage date {plural(stuck, 'has', 'have')} waited {PIPELINE_WAIT_BANDS[2].label} in {plural(stuck, 'its', 'their')} stage
                {waiting > 0 && <span className="text-muted-foreground">, and {waiting.toLocaleString()} more {PIPELINE_WAIT_BANDS[1].label}</span>}.
              </>
            )}
            {unknown > 0 && <span className="text-muted-foreground"> {unknown.toLocaleString()} more {plural(unknown, 'has', 'have')} no verified stage date, so how long {plural(unknown, 'it has', 'they have')} waited is unknown.</span>}
          </>
        )}
      </p>}

      {/* The key comes before the bars it explains; below xl it is also the
          only place the band names are written. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {PIPELINE_WAIT_BANDS.map((band, index) => (compact && bandTotal(index) === 0 ? null :
          <span key={band.key} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-3.5 rounded-sm" style={{ background: BAND_FILL[index] }} aria-hidden="true" />
            {band.label}
          </span>
        ))}
      </div>

      <ul className="space-y-4 xl:space-y-2" aria-label="Active applications by stage and time in stage">
        {shown.map(stage => {
          const wait = stage.wait as number[];
          const headline = headlineOf(stage);
          return (
            // Three columns only where the bar keeps a real width beside the sidebar; stacked below that.
            <li key={stage.label} className="grid grid-cols-1 items-center gap-x-4 gap-y-1.5 xl:grid-cols-[12rem_minmax(0,1fr)_14rem]">
              <button
                type="button"
                onClick={() => onStage(stage.label)}
                aria-label={`${leaderStageName(stage.label)}: ${stage.count.toLocaleString()} active ${plural(stage.count, 'application', 'applications')}, ${share(stage.count, total)} of the pipeline. Show them.`}
                title={leaderStageCovers(stage.label) ? `Covers ${leaderStageCovers(stage.label)}` : undefined}
                className="flex min-h-[44px] items-baseline justify-between gap-3 rounded-md px-2 py-1 text-left outline-none hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors"
              >
                <span className="min-w-0">
                  <span className="block text-xs font-medium text-muted-foreground">{leaderStageName(stage.label)}</span>
                  <span className="block text-xs text-muted-foreground">{share(stage.count, total)} of pipeline</span>
                </span>
                <span className=" text-2xl tabular-nums text-foreground">{stage.count.toLocaleString()}</span>
              </button>

              {/* The bar: each band opens its applications. On narrower screens the band list below carries the full-size taps. */}
              <div className="flex h-7 w-full overflow-hidden rounded-md bg-muted" role="group" aria-label={`${stage.label}: time in stage`}>
                {stage.count === 0 ? null : wait.map((count, band) => (count > 0 ? (phone ? (
                  <span key={band} aria-hidden="true" className="h-full min-w-[6px]" style={{ width: `${(count / stage.count) * 100}%`, background: BAND_FILL[band] }} />
                ) : (
                  <button
                    key={band}
                    type="button"
                    onClick={() => onBand(stage.label, band)}
                    tabIndex={belowXl ? -1 : undefined}
                    title={`${count.toLocaleString()} ${PIPELINE_WAIT_BANDS[band].phrase} (${share(count, stage.count)})`}
                    aria-label={`${stage.label}: ${count.toLocaleString()} ${PIPELINE_WAIT_BANDS[band].phrase}, ${share(count, stage.count)} of the stage. Show them.`}
                    className="h-full min-w-[6px] outline-none hover:brightness-110 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 transition-[filter]"
                    style={{ width: `${(count / stage.count) * 100}%`, background: BAND_FILL[band] }}
                  />
                )) : null))}
              </div>

              {stage.count === 0 ? (
                <span className="px-2 text-xs text-muted-foreground">No active applications</span>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onBand(stage.label, headline.band)}
                    aria-label={`${stage.label}: ${headline.text}${headline.note ? `, ${headline.note}` : ''}. Show them.`}
                    className="hidden xl:flex min-h-[32px] items-start gap-2 rounded-md px-2 py-1 text-left text-sm outline-none hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors"
                  >
                    <span className="mt-1.5 h-2 w-2 shrink-0 rounded-sm" style={{ background: BAND_FILL[headline.band] }} aria-hidden="true" />
                    {/* The wait on one line, the unverified count under it:
                        two deliberate lines, not one sentence broken wherever
                        the column runs out. */}
                    <span className="min-w-0">
                      <span className={`block ${headline.band === 0 || headline.band === 3 ? 'text-muted-foreground' : 'text-foreground'}`}>{headline.text}</span>
                      {headline.note && <span className="block text-xs text-muted-foreground">{headline.note}</span>}
                    </span>
                  </button>
                  {/* Below xl: one column per band, in the legend's order, so
                      the counts line up down the stages and the band names are
                      said once, in the legend. */}
                  <div className="grid grid-cols-4 gap-1 xl:hidden" role="group" aria-label={`${stage.label}: bands`}>
                    {wait.map((count, band) => (count > 0 ? (
                      <button
                        key={band}
                        type="button"
                        onClick={() => onBand(stage.label, band)}
                        aria-label={`${stage.label}: ${count.toLocaleString()} ${PIPELINE_WAIT_BANDS[band].phrase}. Show them.`}
                        className="inline-flex min-h-[44px] md:min-h-[32px] items-center gap-1.5 rounded-md px-2 text-xs outline-none hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors"
                      >
                        <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: BAND_FILL[band] }} aria-hidden="true" />
                        <span className="font-semibold tabular-nums text-foreground">{count.toLocaleString()}</span>
                      </button>
                    ) : (
                      <span key={band} className="inline-flex min-h-[44px] md:min-h-[32px] items-center gap-1.5 px-2 text-xs tabular-nums text-muted-foreground">
                        <span className="h-2 w-2 shrink-0 rounded-sm opacity-40" style={{ background: BAND_FILL[band] }} aria-hidden="true" />
                        <span aria-hidden="true">0</span>
                        <span className="sr-only">{stage.label}: 0 {PIPELINE_WAIT_BANDS[band].phrase}</span>
                      </span>
                    )))}
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
