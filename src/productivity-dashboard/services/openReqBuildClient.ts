// The page side of the Open Req build worker: one worker for the session,
// the rows streamed to it once per row set, and each build's answer turned
// back into the page's own row objects.
//
// Every function answers null when the worker cannot help (no Worker, it
// failed to load, it died, the call was cancelled or timed out); the caller
// then builds on the main thread as it always did.

import type { DashboardConfig } from '../types/config';
import type { LeaderViewPack } from './leaderViewService';
import type { ReqPipelineEvidence } from './openReqPipelineEvidence';
import { decodeEvidence, decodeLeaderPack, decodeOpenReqRows, joinLeaderPack, pipelineEvidenceFrom, type LeaderPackPart, type OpenReqRows, type OpenReqStatusBuild, type PipelineEvidenceFn } from './openReqBuild';
import type { LeaderBuildRequest, OpenReqBuildIn, OpenReqBuildOut, RowEntity } from './openReqBuildWorkerCore';
import { createOpenReqBuildWorker } from '../workers/openReqBuildWorkerLoader';
import type { OpenReqRow } from './openReqStatusService';

/**
 * Rows per message. Cloning a message blocks the main thread, so the rows go
 * in slices with a yield between them: a few thousand rows clone in tens of
 * milliseconds even on a throttled phone.
 */
export const ROW_SLICE = 4000;
/** How long one build may take once its rows are sent before the page builds it itself. */
const BUILD_TIMEOUT_MS = 180_000;
/**
 * How long the worker keeps its copy of the rows after the last build.
 * For a large workspace that copy runs to tens of MB, too much to hold for the rest
 * of the session on a phone; a visit after this streams the rows again.
 */
export const IDLE_RELEASE_MS = 60_000;

interface Pending {
  onMessage: (message: OpenReqBuildOut) => void;
  onFail: () => void;
}

interface SentRows extends OpenReqRows {
  key: number;
  done: Promise<boolean>;
}

let worker: Worker | null = null;
let failed = false;
let sent: SentRows | null = null;
let keys = 0;
let requests = 0;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
const pending = new Map<string, Pending>();

function cancelRelease(): void {
  if (idleTimer !== undefined) clearTimeout(idleTimer);
  idleTimer = undefined;
}

/** Once nothing has been asked for a while, the worker and its rows go. */
function scheduleRelease(): void {
  cancelRelease();
  idleTimer = setTimeout(() => {
    idleTimer = undefined;
    if (pending.size) return;
    worker?.terminate();
    worker = null;
    sent = null;
  }, IDLE_RELEASE_MS);
}

function fail(): void {
  failed = true;
  worker?.terminate();
  worker = null;
  sent = null;
  const waiting = [...pending.values()];
  pending.clear();
  for (const entry of waiting) entry.onFail();
}

function getWorker(): Worker | null {
  if (failed) return null;
  if (worker) return worker;
  const created = createOpenReqBuildWorker();
  if (!created) { failed = true; return null; }
  created.addEventListener('message', (event: MessageEvent<OpenReqBuildOut>) => {
    const message = event.data;
    if (message && typeof message === 'object') pending.get(message.id)?.onMessage(message);
  });
  created.addEventListener('error', fail);
  created.addEventListener('messageerror', fail);
  worker = created;
  return worker;
}

/** Lets the browser run input and paint between slices; a zero-delay hop, not a 4 ms timer. */
function yieldToMain(): Promise<void> {
  return new Promise(resolve => {
    if (typeof MessageChannel === 'undefined') { setTimeout(resolve, 0); return; }
    const channel = new MessageChannel();
    channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
    channel.port2.postMessage(null);
  });
}

const ENTITIES: RowEntity[] = ['requisitions', 'users', 'candidates', 'events'];

/** Sends these rows unless the worker already holds them. Resolves false when superseded or the worker failed. */
function ensureRows(target: Worker, rows: OpenReqRows): Promise<boolean> {
  if (sent && sent.requisitions === rows.requisitions && sent.candidates === rows.candidates && sent.events === rows.events && sent.users === rows.users) return sent.done;
  const key = ++keys;
  const stream = async (): Promise<boolean> => {
    let first = true;
    for (const entity of ENTITIES) {
      const list = rows[entity] as unknown[];
      for (let start = 0; start === 0 || start < list.length; start += ROW_SLICE) {
        if (sent?.key !== key || worker !== target) return false;
        const message: OpenReqBuildIn = { type: 'rows', key, entity, rows: list.slice(start, start + ROW_SLICE), reset: first };
        target.postMessage(message);
        first = false;
        await yieldToMain();
      }
    }
    return sent?.key === key && worker === target;
  };
  sent = { ...rows, key, done: Promise.resolve(false) };
  sent.done = stream().catch(() => false);
  return sent.done;
}

type Request = { type: 'ors'; config: DashboardConfig; cutoff: Date } | ({ type: 'leader' } & LeaderBuildRequest);

/**
 * Sends one build request and collects its answer. `onMessage` returns the
 * result once it is complete, undefined while more is to come.
 */
function run<T>(rows: OpenReqRows, request: Request, onMessage: (message: OpenReqBuildOut) => T | undefined, signal?: AbortSignal): Promise<T | null> {
  if (signal?.aborted) return Promise.resolve(null);
  cancelRelease();
  const target = getWorker();
  if (!target) return Promise.resolve(null);
  return new Promise<T | null>(resolve => {
    const id = `${request.type}_${++requests}`;
    let settled = false;
    let retried = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (value: T | null) => {
      if (settled) return;
      settled = true;
      pending.delete(id);
      if (!pending.size && worker) scheduleRelease();
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(value);
    };
    const onAbort = () => finish(null);
    signal?.addEventListener('abort', onAbort, { once: true });
    const send = async () => {
      const ready = await ensureRows(target, rows);
      if (settled) return;
      if (!ready || worker !== target) { finish(null); return; }
      const key = sent!.key;
      target.postMessage({ ...request, id, key } as OpenReqBuildIn);
      if (timer === undefined) timer = setTimeout(() => finish(null), BUILD_TIMEOUT_MS);
    };
    pending.set(id, {
      onFail: () => finish(null),
      onMessage: message => {
        if (message.type === 'rows-required') {
          // The worker lost or replaced the rows; send them once more.
          if (retried) { finish(null); return; }
          retried = true;
          if (sent && sent.requisitions === rows.requisitions) sent = null;
          void send();
          return;
        }
        if (message.type === 'error') { finish(null); return; }
        try {
          const result = onMessage(message);
          if (result !== undefined) finish(result);
        } catch {
          finish(null);
        }
      },
    });
    void send();
  });
}

/** Open Req Status: the inventory and every role's pipeline evidence, over the page's own rows. */
export function buildOpenReqStatusInWorker(rows: OpenReqRows, config: DashboardConfig, cutoff: Date, signal?: AbortSignal): Promise<OpenReqStatusBuild | null> {
  let inventory: OpenReqRow[] | null = null;
  let visibleStages: PipelineEvidenceFn['visibleStages'] = [];
  const evidence = new Map<string, ReqPipelineEvidence>();
  return run<OpenReqStatusBuild>(rows, { type: 'ors', config, cutoff }, message => {
    if (message.type === 'ors-inventory') {
      inventory = decodeOpenReqRows(message.inventory, rows);
      visibleStages = message.visibleStages;
    } else if (message.type === 'ors-evidence') {
      for (const item of message.items) evidence.set(item.reqId, decodeEvidence(item, rows.candidates));
    } else if (message.type === 'ors-done') {
      if (!inventory || inventory.length !== message.count || evidence.size < new Set(inventory.map(row => row.req.req_id)).size) throw new Error('incomplete build');
      return { inventory, pipelineEvidence: pipelineEvidenceFrom(evidence, visibleStages) };
    }
    return undefined;
  }, signal);
}

/** Leader View: the whole pack, its inventory rows over the page's own rows. */
export function buildLeaderViewInWorker(rows: OpenReqRows, request: LeaderBuildRequest, signal?: AbortSignal): Promise<LeaderViewPack | null> {
  const parts: LeaderPackPart[] = [];
  return run<LeaderViewPack>(rows, { type: 'leader', ...request }, message => {
    if (message.type === 'leader-part') parts.push(message.part);
    else if (message.type === 'leader') return decodeLeaderPack(joinLeaderPack(message.pack, parts), rows);
    return undefined;
  }, signal);
}

/** Test seam: forget the worker and everything sent to it. */
export function resetOpenReqBuildClient(): void {
  cancelRelease();
  worker?.terminate();
  worker = null;
  failed = false;
  sent = null;
  pending.clear();
}
