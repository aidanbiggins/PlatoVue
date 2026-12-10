// Open Req Status and Leader View builds, off the main thread.
//
// In a production build the rows go to the Open Req build worker and the page
// shows its skeleton until the first answer is back. A rebuild for new rows,
// a new clock or a new config keeps the last answer on screen meanwhile (the
// page says it is refreshing), as the page did when it froze to rebuild; a
// new leader or master-filter scope shows the skeleton instead, so a number
// is never shown under a scope it was not counted for. Scopes are compared by
// value: a filters object handed out again with the same values is the same
// scope. Anywhere a worker cannot run (the dev server serves .ts as
// video/mp2t, Jest has no Worker) and whenever the worker or its code fails
// to load, the page builds on the main thread as it always did, so the
// numbers are the same either way.

import { useEffect, useMemo, useRef, useState } from 'react';
import type { DashboardConfig } from '../types/config';
import type { MetricFilters } from '../types/metrics';
import type { OrgScopeDepth, OrgStructurePayload } from '../types/orgStructure';
import { buildLeaderView, type LeaderViewPack } from '../services/leaderViewService';
import { buildOpenReqStatus, type OpenReqRows, type OpenReqStatusBuild } from '../services/openReqBuild';
import { sameSelection } from '../utils/filterValues';

/**
 * Whether these rows go to the worker: only in a production build, and only
 * when there is something to build (an empty workspace answers at once).
 */
const onWorker = (requisitions: unknown[]) => process.env.NODE_ENV === 'production' && requisitions.length > 0;

/** A build answered for one set of inputs; a newer set of inputs ignores it. */
interface Answer<I, T> { inputs: I; value: T }

/** Lets the skeleton paint before a main-thread build blocks the thread. */
const nextFrame = () => new Promise<void>(resolve => setTimeout(resolve, 0));

/**
 * The worker client's code. A deploy can remove the file from under an open
 * tab; then the build runs on the main thread (null), never a page reload,
 * since this runs on a background sync as well as on a visit.
 */
const loadClient = () => import('../services/openReqBuildClient').catch(() => null);

/** The build to show: this inputs' answer, else the last one when it may stand in. */
function shown<I, T>(answer: Answer<I, T> | null, inputs: I, mayStandIn: (previous: I) => boolean) {
  if (!answer) return { value: null, inputs: null, current: false };
  if (answer.inputs === inputs) return { value: answer.value, inputs: answer.inputs, current: true };
  return mayStandIn(answer.inputs) ? { value: answer.value, inputs: answer.inputs, current: false } : { value: null, inputs: null, current: false };
}

/**
 * `build` is null before the first answer and while no answer counted under
 * this `scope` is on hand: a value (rowsScopeKey) that changes only when the
 * rows the build reads do. `refreshing` is true while a
 * newer build is on its way; `cutoff` is the clock the shown build used.
 *
 * The scope does not start a build: the page applies the filters to the
 * inventory itself. It matters when a filter (the source filter) also
 * changes the rows, so the build for the old rows must not stand in.
 */
export function useOpenReqStatusBuild(rows: OpenReqRows, config: DashboardConfig, cutoff: Date, scope: unknown): { build: OpenReqStatusBuild | null; cutoff: Date; refreshing: boolean } {
  const { requisitions, candidates, events, users } = rows;
  const inputs = useMemo(() => ({ rows: { requisitions, candidates, events, users }, config, cutoff }), [requisitions, candidates, events, users, config, cutoff]);
  const worker = onWorker(requisitions);
  const direct = useMemo(() => (worker ? null : buildOpenReqStatus(inputs.rows, inputs.config, inputs.cutoff)), [inputs, worker]);
  const [answer, setAnswer] = useState<(Answer<typeof inputs, OpenReqStatusBuild> & { scope: unknown }) | null>(null);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  useEffect(() => {
    if (!worker) return;
    const controller = new AbortController();
    // The scope these rows were loaded under.
    const builtScope = scopeRef.current;
    void (async () => {
      const client = await loadClient();
      if (controller.signal.aborted) return;
      let value = client ? await client.buildOpenReqStatusInWorker(inputs.rows, inputs.config, inputs.cutoff, controller.signal) : null;
      if (controller.signal.aborted) return;
      if (!value) { await nextFrame(); if (controller.signal.aborted) return; value = buildOpenReqStatus(inputs.rows, inputs.config, inputs.cutoff); }
      setAnswer({ inputs, value, scope: builtScope });
    })();
    return () => controller.abort();
  }, [inputs, worker]);
  if (direct) return { build: direct, cutoff, refreshing: false };
  const view = shown(answer, inputs, () => answer?.scope === scope);
  return { build: view.value, cutoff: view.inputs?.cutoff ?? cutoff, refreshing: !!view.value && !view.current };
}

export interface LeaderViewBuildInputs extends OpenReqRows {
  config: DashboardConfig;
  filters: MetricFilters;
  structure: OrgStructurePayload | null;
  rootId: string | null;
  depth: OrgScopeDepth;
  asOf: Date;
  /** The page's mask(); `isMasked` tells the worker to pseudonymise the same way. */
  mask: (value: string, type?: 'name' | 'email' | 'id') => string;
  isMasked: boolean;
}

function leaderOnMainThread(value: LeaderViewBuildInputs): LeaderViewPack {
  return buildLeaderView({
    requisitions: value.requisitions, candidates: value.candidates, events: value.events, users: value.users,
    config: value.config, filters: value.filters, structure: value.structure, rootId: value.rootId, depth: value.depth, asOf: value.asOf,
    maskName: name => value.mask(name, 'name'),
  });
}

/** `pack` is null while there is no answer for this scope; `refreshing` while a newer build for the same scope is on its way. */
export function useLeaderViewBuild(input: LeaderViewBuildInputs): { pack: LeaderViewPack | null; refreshing: boolean } {
  const { requisitions, candidates, events, users, config, filters, structure, rootId, depth, asOf, mask, isMasked } = input;
  // mask() is a pure function of isMasked, so the build follows isMasked and
  // reads whichever mask() the page holds now; a caller that hands in a new
  // mask() each render does not start a new build each render.
  const maskRef = useRef(mask);
  maskRef.current = mask;
  const inputs = useMemo(
    () => ({ requisitions, candidates, events, users, config, filters, structure, rootId, depth, asOf, mask: (value: string, type?: 'name' | 'email' | 'id') => maskRef.current(value, type), isMasked }),
    [requisitions, candidates, events, users, config, filters, structure, rootId, depth, asOf, isMasked],
  );
  const worker = onWorker(requisitions);
  const direct = useMemo(() => (worker ? null : leaderOnMainThread(inputs)), [inputs, worker]);
  const [answer, setAnswer] = useState<Answer<typeof inputs, LeaderViewPack> | null>(null);
  useEffect(() => {
    if (!worker) return;
    const controller = new AbortController();
    void (async () => {
      const client = await loadClient();
      if (controller.signal.aborted) return;
      let value = client ? await client.buildLeaderViewInWorker(
        { requisitions: inputs.requisitions, candidates: inputs.candidates, events: inputs.events, users: inputs.users },
        { config: inputs.config, filters: inputs.filters, structure: inputs.structure, rootId: inputs.rootId, depth: inputs.depth, asOf: inputs.asOf, masked: inputs.isMasked },
        controller.signal,
      ) : null;
      if (controller.signal.aborted) return;
      if (!value) { await nextFrame(); if (controller.signal.aborted) return; value = leaderOnMainThread(inputs); }
      setAnswer({ inputs, value });
    })();
    return () => controller.abort();
  }, [inputs, worker]);
  if (direct) return { pack: direct, refreshing: false };
  // The last pack stands in for the same question: the same filter values
  // (a department's are rebuilt from each sync's rows), or the same window
  // rolled to a new day.
  const view = shown(answer, inputs, previous => sameSelection(previous.filters, inputs.filters) && previous.structure === inputs.structure && previous.rootId === inputs.rootId && previous.depth === inputs.depth && previous.isMasked === inputs.isMasked);
  return { pack: view.value, refreshing: !!view.value && !view.current };
}
