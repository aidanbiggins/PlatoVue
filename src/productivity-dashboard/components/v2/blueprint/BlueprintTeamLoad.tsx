/**
 * Can the team carry it? The interview hours the plan needs at each step,
 * from the booked length of interviews past candidates for roles like this
 * sat, and who could take them: the people who sat these interviews before,
 * and the recruiters the workload model says have room for more screens.
 */

import React from 'react';
import { useNavigate } from 'react-router-dom';
import type { TeamLoadRow } from '../../../services/blueprint/teamLoad';
import { PanelTitle, TinyLabel } from '../HeadingsV2';
import { NA } from '../format';
import { InAppLink } from '../common/InAppLink';
import { EntityLink } from '../common/EntityLink';
import { CountUp } from './motion';

export interface RecruiterRoom {
  id: string;
  name: string;
  /** Screens a week still free at this recruiter's measured pace (Capacity's workload model). */
  headroomScreens: number;
  /** Reqs like this one they own. */
  rolesLikeThis: number;
  /** Nothing else is modelled for them this week, so the room is a whole empty week. */
  emptyWeek?: boolean;
}

interface Props {
  rows: TeamLoadRow[];
  /** Null while the workload model is still computing. */
  recruiters: RecruiterRoom[] | null;
  nameOf: (userId: string) => string;
  onOpenStep: (row: TeamLoadRow) => void;
  /** The candidates this person sat a hiring manager or final interview with, in the cohort. */
  onOpenSitter: (userId: string) => void;
}

const fmt = (h: number | null) => h === null ? NA : h >= 10 ? Math.round(h).toLocaleString() : String(Math.round(h * 10) / 10);
const hoursWord = (h: number | null) => `${fmt(h)} ${h !== null && Math.round(h * 10) / 10 === 1 ? 'hour' : 'hours'}`;

export function BlueprintTeamLoad({ rows, onOpenStep }: Pick<Props, 'rows' | 'onOpenStep'>) {
  const total = rows.reduce((n, r) => (r.totalHours === null ? n : n + r.totalHours), 0);
  const perWeek = rows.reduce((n, r) => (r.hoursPerWeek === null ? n : n + r.hoursPerWeek), 0);
  const anyMeasured = rows.some(r => r.hoursPerCandidate !== null);
  return (
    <section aria-label="Team hours" className="glass-panel p-5 md:p-6">
      <PanelTitle>Can the team carry it?</PanelTitle>
      {!anyMeasured ? (
        <p className="mt-4 text-sm text-muted-foreground">No held interview with a booked length is on record yet, so the hours cannot be measured.</p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:max-w-md">
            <div><TinyLabel>Total</TinyLabel><p className="mt-1 text-2xl font-semibold tabular-nums text-foreground"><CountUp value={Math.round(total)} /> <span className="text-sm font-normal text-muted-foreground">hours</span></p></div>
            <div><TinyLabel>At the plan's pace</TinyLabel><p className="mt-1 text-2xl font-semibold tabular-nums text-foreground"><CountUp value={perWeek} decimals /> <span className="text-sm font-normal text-muted-foreground">hours a week</span></p></div>
          </div>
          <ul className="mt-4 divide-y divide-border/60">
            {rows.map(r => (
              <li key={r.step}>
                <button type="button" onClick={() => onOpenStep(r)} disabled={r.n === 0} className="grid min-h-[44px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-2.5 text-left outline-none hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:hover:bg-transparent">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-foreground">{r.label}</span>
                    <span className="block text-xs text-muted-foreground">
                      {r.hoursPerCandidate === null ? 'No booked length on record' : `${hoursWord(r.hoursPerCandidate)} per candidate · median of ${r.n.toLocaleString()} ${r.n === 1 ? 'candidate' : 'candidates'}${r.from === 'all roles' ? ', all roles (none measured for this cohort)' : ''}`}
                    </span>
                  </span>
                  <span className="text-right text-sm tabular-nums text-foreground">
                    {r.totalHours === null ? NA : <><span className="font-semibold underline decoration-dotted underline-offset-4">{fmt(r.totalHours)}</span> h</>}
                    {r.hoursPerWeek !== null && <span className="block text-xs text-muted-foreground">{fmt(r.hoursPerWeek)} h a week</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** Who could take it: recruiters with measured room, and the people who sat these interviews before. */
export function BlueprintTeamPeople({ rows, recruiters, nameOf, onOpenSitter }: Omit<Props, 'onOpenStep'>) {
  const navigate = useNavigate();
  const panel = rows.filter(r => r.who === 'interviewers').flatMap(r => r.sitters);
  const panelTop = [...panel.reduce((m, s) => m.set(s.userId, (m.get(s.userId) ?? 0) + s.candidates), new Map<string, number>()).entries()]
    .sort((a, b) => b[1] - a[1]).slice(0, 6);
  const screenWeek = rows.find(r => r.step === 'SCREEN');
  return (
    <section aria-label="Who could take it" className="glass-panel p-5 md:p-6">
      <PanelTitle>Who could take it</PanelTitle>
      <div className="mt-4 grid grid-cols-1 gap-8 md:grid-cols-2">
        <div>
          <TinyLabel>Recruiters with room for more screens</TinyLabel>
          {recruiters === null ? (
            <p className="mt-2 text-sm text-muted-foreground">Working out the team's load…</p>
          ) : recruiters.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">No recruiter has measured room this week.</p>
          ) : (
            <ul className="mt-2 space-y-1.5 text-sm">
              {recruiters.slice(0, 5).map(r => (
                <li key={r.id} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block truncate text-foreground"><EntityLink kind="recruiter" id={r.id} from="Hiring blueprint"><span className="min-w-0 truncate">{r.name}</span></EntityLink></span>
                    {r.rolesLikeThis > 0 && <span className="block text-xs text-muted-foreground">owns {r.rolesLikeThis} {r.rolesLikeThis === 1 ? 'role' : 'roles'} like this</span>}
                  </span>
                  <span className="shrink-0 text-right text-xs tabular-nums text-muted-foreground" title={r.emptyWeek ? 'Capacity models nothing else on their books this week, so this is a whole free week of screens' : 'Screens that still fit this week at their own pace (Capacity)'}>
                    room for {r.headroomScreens} a week
                    {r.emptyWeek && <span className="block">nothing else on their books</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {screenWeek?.hoursPerWeek != null && recruiters && recruiters.length > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">This plan asks for about {screenWeek.hoursPerWeek >= 1 ? fmt(screenWeek.hoursPerWeek) : 'under 1'} hours of screens a week.</p>
          )}
          <InAppLink className="mt-2 text-sm" tone="primary" onClick={() => navigate('/plan/capacity')}>Open Capacity</InAppLink>
        </div>
        <div>
          <TinyLabel>Who sat these interviews before</TinyLabel>
          {panelTop.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">No held hiring manager or final interview on record for roles like this.</p>
          ) : (
            <ul className="mt-2 space-y-1.5 text-sm">
              {panelTop.map(([id, n]) => (
                // The line opens the candidates they sat with; the name opens
                // their interviewer page. The line's button covers the line
                // and the name sits above it.
                <li key={id} className="relative flex min-h-[44px] w-full items-baseline justify-between gap-3 text-left hover:bg-muted/30 md:min-h-0">
                  <button type="button" onClick={() => onOpenSitter(id)} aria-label={`${nameOf(id)}: ${n} ${n === 1 ? 'candidate' : 'candidates'}`} className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-ring/50" />
                  <span className="truncate text-foreground">
                    <span className="pointer-events-none relative [&_button]:pointer-events-auto">
                      <EntityLink kind="interviewer" id={id} from="Hiring blueprint"><span className="min-w-0 truncate">{nameOf(id)}</span></EntityLink>
                    </span>
                  </span>
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground underline decoration-dotted underline-offset-4">{n} {n === 1 ? 'candidate' : 'candidates'}</span>
                </li>
              ))}
            </ul>
          )}
          <InAppLink className="mt-2 text-sm" tone="primary" onClick={() => navigate('/diagnose/interviewers')}>Open Interviewers</InAppLink>
        </div>
      </div>
    </section>
  );
}
