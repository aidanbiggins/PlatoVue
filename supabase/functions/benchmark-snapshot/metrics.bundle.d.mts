// Types for the generated metrics.bundle.mjs (src/shared/benchmarkJob.ts).
export interface BenchmarkMeasure {
  metric_key: 'ttf_days' | 'offer_accept_rate' | 'days_to_first_screen' | 'scorecard_latency_hours';
  period: 'trailing_90d' | 'trailing_365d';
  value: number | null;
  sample_size: number;
}
export interface RawOrgRows {
  requisitions: Record<string, unknown>[];
  candidates: Record<string, unknown>[];
  events: Record<string, unknown>[];
  users: Record<string, unknown>[];
}
export type ServerPurpose = 'benchmark' | 'assistant';
export interface OrgRowsClient {
  // deno-lint-ignore no-explicit-any
  from(table: string): any;
  rpc(name: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
}
export interface LoadOrgRowsOptions {
  organizationId: string;
  purpose: ServerPurpose;
  /** Days of history; null = everything; left out = the organization's own data window. */
  windowDays?: number | null;
  now?: Date;
  budgetMs?: number;
  signal?: AbortSignal;
  log?: (message: string) => void;
}
export interface LoadedOrgRows {
  raw: RawOrgRows;
  config: Record<string, unknown> | null;
  window: { days: number | null; cutoff: Date | null };
  counts: { requisitions: number; candidates: number; olderOnOpenReqs: number; events: number; historyEvents: number; users: number; removed: number };
}
/** The organization's stored timezone, or UTC when none is set. */
export function orgTimezone(config: { timezone?: unknown } | null | undefined): string;
/** Runs `fn` with the process timezone set to `tz` (Node honours this; Deno may not). */
export function withTimezone<T>(tz: string | null | undefined, fn: () => T): T;
export function loadOrgRows(client: OrgRowsClient, options: LoadOrgRowsOptions): Promise<LoadedOrgRows>;
export function measuresFromRawRows(raw: RawOrgRows, storedConfig: Record<string, unknown> | null, now: Date): BenchmarkMeasure[];
export function weekStartOf(date: Date): Date;
export function selectFor(table: string): string;
export function serverSelectFor(table: string, purpose: ServerPurpose): string;
export function serverColumns(table: string, purpose: ServerPurpose): readonly string[];
