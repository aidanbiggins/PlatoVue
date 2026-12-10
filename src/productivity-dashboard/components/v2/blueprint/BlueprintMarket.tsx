/**
 * The market: who does this work where the role sits, from public and
 * licensed data (BLS OEWS, O*NET, People Data Labs), beside the plan and
 * never folded into it. The occupation and metro it was read as are named
 * and can be changed; an admin's change becomes the organization's.
 *
 * The figures arrive after the page, so the panel keeps one shape while it
 * waits (the same four slots, the same lines), and nothing below it moves
 * when they land. These figures have no rows in PlatoVue to open.
 */

import React, { useEffect, useRef, useState } from 'react';
import { Field, Select } from '../../common/controls';
import { PanelTitle, TinyLabel } from '../HeadingsV2';
import { NA } from '../format';
import { fetchTalentMarket, TalentMarketUnavailable, type TalentMarketAnswer } from '../../../services/blueprint/talentMarketClient';
import { CountUp } from './motion';

interface Props {
  organizationId: string | null;
  title: string | null;
  office: string | null;
  canSave: boolean;
}

const money = (n: number) => `$${Math.round(n).toLocaleString()}`;

export function BlueprintMarket({ organizationId, title, office, canSave }: Props) {
  const [picked, setPicked] = useState<{ area: string | null; soc: string | null; save: boolean }>({ area: null, soc: null, save: false });
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'unavailable'; answer?: TalentMarketAnswer; message?: string }>({ status: 'loading' });
  const last = useRef<TalentMarketAnswer | undefined>(undefined);

  // A new role or place starts from the organization's picks again.
  useEffect(() => { setPicked(p => (p.area || p.soc ? { area: null, soc: null, save: false } : p)); }, [title, office]);

  useEffect(() => {
    if (!title) return;
    if (!organizationId) { setState({ status: 'unavailable', message: 'Sign in to a workspace to see the market.' }); return; }
    const ctrl = new AbortController();
    setState(s => ({ status: 'loading', answer: s.answer }));
    fetchTalentMarket({ organizationId, title, office, areaCode: picked.area, socCode: picked.soc, save: picked.save }, ctrl.signal).then(
      answer => { last.current = answer; setState({ status: 'ready', answer }); },
      e => { if ((e as Error).name !== 'AbortError') setState({ status: 'unavailable', message: e instanceof TalentMarketUnavailable ? e.message : 'The market figures could not be reached.' }); },
    );
    return () => ctrl.abort();
  }, [organizationId, title, office, picked]);

  const a = state.answer ?? (state.status === 'loading' ? last.current : undefined);
  const bls = a?.bls.status === 'ready' ? a.bls : null;
  const national = !!bls?.placeIsNational || !a?.place.code;
  const where = national ? 'the US' : a?.place.name ?? '';
  const year = bls?.year ? `May ${bls.year}` : null;
  const waiting = state.status === 'loading' && !a;

  const figure = (label: string, value: number | null | undefined, format: (n: number) => React.ReactNode, sub: React.ReactNode) => (
    <div className="min-w-0">
      <TinyLabel>{label}</TinyLabel>
      <p className="mt-1 h-8 text-2xl font-semibold tabular-nums text-foreground">
        {waiting ? <span className="inline-block h-6 w-20 animate-pulse rounded bg-muted" aria-hidden="true" /> : value == null ? NA : format(value)}
      </p>
      <p className="min-h-[2.5rem] text-xs text-muted-foreground">{waiting ? ' ' : sub}</p>
    </div>
  );

  const pdl = a?.pdl;
  const pdlSub = !pdl ? '' : pdl.status === 'ready'
    ? <>list "{pdl.title}" as their current title in {pdl.where === 'United States' ? 'the US' : pdl.where}</>
    : pdl.status === 'not_configured' ? 'Needs a People Data Labs key on the server'
      : pdl.status === 'not_enabled' ? 'People Data Labs is set up and waiting for a test search before it shows'
      : pdl.status === 'members_only' ? "Counted for this workspace's members only"
      : pdl.status === 'cap_reached' ? "This month's People Data Labs lookups are used up"
        : pdl.status === 'error' ? pdl.reason : 'Type a job title to count who holds it';

  return (
    <section aria-label="The market" className="glass-panel p-5 md:p-6">
      <PanelTitle>The market</PanelTitle>

      {!title ? (
        <p className="mt-5 text-sm text-muted-foreground">Type a job title above to see the market for it.</p>
      ) : state.status === 'unavailable' && !a ? (
        <p className="mt-5 text-sm text-muted-foreground">{state.message}</p>
      ) : (
        <>
          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            <Field label="Read as the occupation" htmlFor="market-soc" hint={a?.occupation?.how === 'closest' ? 'The closest listed match: check it' : a?.occupation?.how === 'saved' ? "Your organization's pick" : a?.occupation?.how === 'picked' ? (canSave ? 'Saved for your organization' : 'Your pick, for this view') : a?.occupation ? 'Listed for this title by O*NET' : '\u00a0'}>
              <Select
                id="market-soc"
                value={a?.occupation?.code ?? ''}
                onChange={v => setPicked(p => ({ ...p, soc: v || null, save: canSave }))}
                options={(a?.occupation?.options ?? []).concat(a?.occupation && !a.occupation.options.some(o => o.code === a.occupation!.code) ? [{ code: a.occupation.code, name: a.occupation.name }] : []).map(o => ({ value: o.code, label: o.name }))}
                placeholder={a ? 'No listed occupation matches this title' : 'Reading…'}
                disabled={!a?.occupation}
              />
            </Field>
            <Field label="In the area" htmlFor="market-area" hint={a?.place.office && !a.place.code ? `${a.place.office} is not a metro by name: pick the one it's in` : a?.place.how === 'saved' ? "Your organization's pick" : a?.place.how === 'picked' ? (canSave ? 'Saved for your organization' : 'Your pick, for this view') : a?.place.how === 'remote' ? 'Remote: the whole country' : a?.place.code ? 'The metro named like the office' : a ? 'No office chosen: the whole country' : '\u00a0'}>
              <Select
                id="market-area"
                value={a?.place.code ?? ''}
                onChange={v => setPicked(p => ({ ...p, area: v || null, save: canSave }))}
                options={(a?.place.options ?? []).map(o => ({ value: o.code, label: o.name }))}
                placeholder={!a ? 'Reading…' : a.place.office ? `Pick the area for ${a.place.office}` : 'The whole US'}
                allowEmpty
                disabled={!a || a.place.options.length === 0}
              />
            </Field>
          </div>

          <div className={`mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4 ${state.status === 'loading' && a ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}>
            {figure('Employed', national ? bls?.national.employment : bls?.area?.employment, n => <CountUp value={n} />, bls ? (national ? `${a?.occupation?.name} in the US` : <>{a?.occupation?.name} in {where}{bls.national.employment != null && <> · US {bls.national.employment.toLocaleString()}</>}</>) : a?.bls.status === 'error' ? a.bls.reason : 'Not published for this area')}
            {figure('Concentration', national ? null : bls?.area?.locationQuotient, n => `${n.toFixed(2)}×`, national ? 'Only measured for a metro area' : bls?.area?.locationQuotient != null ? 'against its US share' : 'Not published for this area')}
            {figure('Median pay', national ? bls?.national.medianWage : bls?.area?.medianWage, money, bls ? (national ? 'a year, US' : <>a year{bls.national.medianWage != null && <> · US {money(bls.national.medianWage)}</>}</>) : 'Not published for this area')}
            {figure('Title holders now', pdl?.status === 'ready' ? pdl.total : null, n => <CountUp value={n} />, pdlSub)}
          </div>

          <p className="mt-4 text-xs text-muted-foreground">
            BLS Occupational Employment and Wage Statistics{year ? `, ${year}` : ''} · O*NET {a?.sources.onet ?? ''} titles (U.S. Department of Labor, CC BY 4.0)
            {pdl?.status === 'ready' ? ` · People Data Labs, ${new Date(pdl.fetchedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}
            {bls?.stale || (pdl?.status === 'ready' && pdl.stale) ? ' · showing the last figures read' : ''}
          </p>
        </>
      )}
    </section>
  );
}
