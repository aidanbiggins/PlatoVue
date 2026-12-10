/**
 * A blueprint as it was saved or sent: the read-only page a hiring manager
 * opens from a link (no PlatoVue login), and the frozen plan beside a saved
 * blueprint in the app. It draws only the BlueprintSummary, so it shows
 * exactly what left the app: aggregates, no candidates, no names.
 */

import React from 'react';
import type { BlueprintSummary } from '../../../../shared/blueprintSummary';
import { PlanVerdict } from '../plan/PlanVerdict';
import { PanelTitle, TinyLabel } from '../HeadingsV2';
import { NA } from '../format';
import { Badge } from '../../common/controls';
import { formatDay, formatShortDay, parseDay, summaryShortHeadline } from '../../../services/blueprint/blueprintSummary';
import { BlueprintFunnelFlow } from './BlueprintFunnelFlow';
import { RiseIn } from '../RiseIn';
import { channelColors } from './BlueprintSources';

const TIER_WORDS: Record<string, string> = {
  functionLevelFamily: 'same function, level and job family',
  functionLevel: 'same function and level',
  functionFamily: 'same function and job family, any level',
  function: 'same function, any level',
  jobFamily: 'same job family',
  location: 'same location type',
  level: 'same level',
  global: 'every role',
};

const short = (day: string | null) => { const d = parseDay(day); return d ? formatShortDay(d) : NA; };
const long = (day: string | null) => { const d = parseDay(day); return d ? formatDay(d) : NA; };
const hours = (h: number | null) => h === null ? NA : h >= 10 ? `${Math.round(h)}` : `${Math.round(h * 10) / 10}`;
const hoursWord = (h: number | null) => `${hours(h)} ${h !== null && Math.round(h * 10) / 10 === 1 ? 'hour' : 'hours'}`;

export function blueprintRoleLabel(s: Pick<BlueprintSummary, 'role'>): string {
  const role = s.role.title || [s.role.function, s.role.level].filter(Boolean).join(' · ');
  return s.role.office ? `${role} · ${s.role.office}` : role;
}

export function BlueprintSummaryView({ summary, audience = 'app' }: { summary: BlueprintSummary; audience?: 'app' | 'shared' }) {
  const s = summary;
  const screens = s.funnel.find(f => f.key === 'SCREEN');
  const totalHires = Math.max(1, s.sources.reduce((n, x) => n + x.pastHires, 0));
  const sourceColors = channelColors(s.sources.slice(0, 5).map(x => x.source));
  const loadKnown = s.load.filter(l => l.totalHours !== null);
  return (
    <RiseIn className="space-y-6">
      <PlanVerdict
        className="mb-0"
        status={s.status}
        statusLabel={s.target ? undefined : 'No start date set'}
        headline={summaryShortHeadline(s)}
        detail={s.edited ? 'Includes what-if edits to the measured rates or step lengths.' : undefined}
        figures={(
          <div className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-3">
            {s.target && (
              <Fact label={`Odds of ${short(s.target)}`} value={s.likelihood === null ? NA : `${Math.round(s.likelihood * 100)}%`} sub="of past hires like this filled that fast" tone={s.status === 'on-track' ? 'success' : 'warning'} />
            )}
            <Fact
              label={s.target && s.status === 'on-track' ? `Started today, lands by the ${s.confidence}% date` : `Lands by the ${s.confidence}% date`}
              value={long(s.timing.date)}
              sub={s.target ? (s.status === 'on-track' ? `kick off by ${short(s.latestKickoff)}` : `${s.daysLate ?? 0} days after the start date`) : `${s.timing.days} days from ${short(s.asOf)}`}
            />
            {!s.target && <Fact label="Half of past hires filled within" value={`${s.timing.p50} days`} sub={`${s.cohort.hires} past hires like this`} />}
            <div className="min-w-0">
              <TinyLabel>What it takes</TinyLabel>
              <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
                {screens?.mustEnter != null && <li><span className="font-semibold tabular-nums text-foreground">{screens.mustEnter.toLocaleString()}</span> recruiter screens{screens.perWeek != null ? `, ${screens.perWeek} a week` : ''}</li>}
                {loadKnown.length > 0 && <li><span className="font-semibold tabular-nums text-foreground">{Math.round(loadKnown.reduce((n, l) => n + (l.totalHours ?? 0), 0)).toLocaleString()}</span> interview hours</li>}
                {s.sources[0] && <li>mostly from <span className="text-sm font-medium text-foreground">{s.sources[0].source}</span> ({Math.round(s.sources[0].share * 100)}%)</li>}
              </ul>
            </div>
          </div>
        )}
        trust={`From ${s.cohort.hires.toLocaleString()} past hires in ${s.cohort.description} (${TIER_WORDS[s.cohort.tier] ?? 'matched roles'}), as of ${long(s.asOf)}.`}
      />

      <section aria-label="When" className="glass-panel p-5 md:p-6">
        <PanelTitle>When each step should happen</PanelTitle>
        <p className="mt-1 text-sm text-muted-foreground">Counted back from {s.target && s.status === 'on-track' ? 'the start date' : `the ${s.confidence}% date`}, using the days between steps on past hires' own paths.</p>
        <ol className="mt-4 flex flex-col gap-1 md:flex-row md:items-stretch">
          {s.milestones.map((m, i) => (
            <React.Fragment key={m.step}>
              <li className={`min-w-0 flex-1 rounded-xl border p-3 ${m.step === 'HIRED' ? 'border-success/40 bg-success/5' : 'border-border bg-background/25'}`}>
                <p className="text-xs text-muted-foreground">{m.label}</p>
                <p className="mt-1 text-lg font-semibold tabular-nums text-foreground">{short(m.date)}</p>
              </li>
              {i < s.milestones.length - 1 && (
                <li className="flex shrink-0 items-center justify-center px-1 text-[11px] tabular-nums text-muted-foreground md:w-16 md:flex-col">
                  {m.gapDays !== null ? <>{m.gapDays} days{m.edited && <Badge tone="info">edited</Badge>}</> : NA}
                </li>
              )}
            </React.Fragment>
          ))}
        </ol>
      </section>

      <section aria-label="How many" className="glass-panel space-y-4 p-5 md:p-6">
        <div>
          <PanelTitle>How many</PanelTitle>
          <p className="mt-1 text-sm text-muted-foreground">Worked back from {s.hires} {s.hires === 1 ? 'hire' : 'hires'} with each step's measured pass rate.</p>
        </div>
        <BlueprintFunnelFlow
          hires={s.hires}
          steps={s.funnel.map(f => ({
            key: f.key, label: f.label, mustEnter: f.mustEnter, perWeek: f.perWeek, completeBy: parseDay(f.completeBy),
            rate: f.rate === null ? null : { value: f.rate, measured: f.edited ? null : f.rate, n: f.rateN, edited: f.edited },
          }))}
        />
        {s.outreach && (
          <p className="border-t border-border pt-3 text-sm text-muted-foreground">
            <span className="font-semibold tabular-nums text-foreground">{s.outreach.contactsNeeded.toLocaleString()}</span> people into outreach{s.outreach.perWeek !== null ? ` (${s.outreach.perWeek} a week)` : ''}, at about {Math.round(s.outreach.addsPerContact * 100)} sourced candidates per 100 contacted over the last {s.outreach.weeks} weeks.
          </p>
        )}
      </section>

      <div className={`grid grid-cols-1 gap-6 ${loadKnown.length > 0 ? 'xl:grid-cols-2' : ''}`}>
        <section aria-label="From where" className="glass-panel p-5 md:p-6">
          <PanelTitle>From where</PanelTitle>
          <p className="mt-1 text-sm text-muted-foreground">Where past hires for roles like this came from.</p>
          {s.sources.length === 0 ? <p className="mt-4 text-sm text-muted-foreground">No past hire has a channel on record.</p> : (
            <ul className="mt-4 divide-y divide-border/60">
              {s.sources.slice(0, 5).map((x, i) => (
                <li key={x.source} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-2.5">
                  <span className={`h-2.5 w-2.5 rounded-full ${sourceColors[i].className ?? ''}`} style={sourceColors[i].style} aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium text-foreground">{x.source}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums">{x.pastHires} of {totalHires} hires ({Math.round(x.share * 100)}%)</span>
                  </span>
                  <span className="text-right text-sm tabular-nums">{x.candidatesNeeded !== null ? `${x.candidatesNeeded.toLocaleString()} candidates` : <span className="text-xs text-muted-foreground">too few to size</span>}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
          {loadKnown.length > 0 && (
            <section aria-label="Team hours" className="glass-panel p-5 md:p-6">
              <PanelTitle>Team hours</PanelTitle>
              <p className="mt-1 text-sm text-muted-foreground">Booked interview time this plan needs. Prep and scheduling aren't counted.</p>
              <ul className="mt-4 divide-y divide-border/60">
                {s.load.map(l => (
                  <li key={l.step} className="flex items-baseline justify-between gap-3 py-2.5">
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-foreground">{l.label}</span>
                      <span className="block text-xs text-muted-foreground">{l.who === 'recruiter' ? 'Recruiter' : 'Interviewers'} · {hoursWord(l.hoursPerCandidate)} per candidate</span>
                    </span>
                    <span className="text-right text-sm tabular-nums text-foreground"><span className="font-semibold">{hours(l.totalHours)}</span> hours{l.hoursPerWeek !== null ? <span className="text-xs text-muted-foreground"> · {hours(l.hoursPerWeek)}/week</span> : null}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
      </div>
          {s.manager && (
            <section aria-label="Hiring manager" className="glass-panel p-5 md:p-6">
              <PanelTitle>{audience === 'shared' ? 'Your past hires' : 'This hiring manager'}</PanelTitle>
              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div><TinyLabel>Days to fill</TinyLabel><p className="mt-1 text-xl font-semibold tabular-nums text-foreground">{s.manager.medianFillDays ?? NA}</p><p className="text-xs text-muted-foreground">median over {s.manager.hires} {s.manager.hires === 1 ? 'hire' : 'hires'}</p></div>
                <div><TinyLabel>Scorecard wait</TinyLabel><p className="mt-1 text-xl font-semibold tabular-nums text-foreground">{s.manager.feedbackHours === null ? NA : `${Math.round(s.manager.feedbackHours)} hours`}</p><p className="text-xs text-muted-foreground">interview to filed scorecard</p></div>
                <div><TinyLabel>Decision wait</TinyLabel><p className="mt-1 text-xl font-semibold tabular-nums text-foreground">{s.manager.decisionHours === null ? NA : `${Math.round(s.manager.decisionHours / 24)} days`}</p><p className="text-xs text-muted-foreground">last interview to a decision</p></div>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">Shown beside the estimate, not folded into it.</p>
            </section>
          )}

      <section aria-label="What this plan rests on" className="glass-panel p-5 md:p-6">
        <PanelTitle>What this plan rests on</PanelTitle>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
          <li>{s.cohort.hires.toLocaleString()} measured hires in {s.cohort.description}. Days to fill run from the opening each hire filled to the hire date, or from their application when the opening was created after they applied.</li>
          {s.accuracy && <li>Track record across past reqs: the 75% date held on {s.accuracy.held} of {s.accuracy.n} ({Math.round((s.accuracy.held / s.accuracy.n) * 100)}%).</li>}
          {s.edited && <li>Some rates or step lengths are what-if edits, not measurements.</li>}
          <li>{audience === 'shared' ? 'A snapshot made in PlatoVue. The rows behind each number stay in PlatoVue; candidate names and ids are never included.' : 'A snapshot of the plan when it was saved. Open it to recompute on today\'s data.'}</li>
        </ul>
      </section>
    </RiseIn>
  );
}

function Fact({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: 'success' | 'warning' }) {
  return (
    <div className="min-w-0">
      <TinyLabel>{label}</TinyLabel>
      <p className={`mt-1 text-3xl font-semibold tracking-tight tabular-nums ${tone === 'success' ? 'text-success' : tone === 'warning' ? 'text-warning' : 'text-foreground'}`}>{value}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>
    </div>
  );
}
