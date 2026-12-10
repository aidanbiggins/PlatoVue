/**
 * "Export data pack": the in-app AskFactPack as JSON, for pasting into a
 * Claude Project. The pack is exported as the assistant sees it (owners are
 * "Recruiter N" / "Manager N"; the on-screen reverse map is not applied) and
 * passes the same PII gate (`checkFactPackForPII`) the provider call uses.
 * AskFactPack is not a PageFactPack, so `scrubAndShrinkFactPack` does not apply.
 */
import { saveAs } from 'file-saver';
import { checkFactPackForPII } from './askFactPackService';
import type { AskFactPack } from '../types/askTypes';

export const PACK_EXPORT_BLOCKED = 'Export blocked: the pack failed the privacy check';

export type PackExportOk = { ok: true; text: string; filename: string };
export type PackExportResult = PackExportOk | { ok: false; error: string };

function slug(value: string | undefined): string {
  const s = (value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || 'org';
}

export function buildPackExport(pack: AskFactPack, now: Date = new Date()): PackExportResult {
  // Violations carry the matched text, so they are never logged or shown.
  if (checkFactPackForPII(pack).length > 0) return { ok: false, error: PACK_EXPORT_BLOCKED };
  const exported = {
    _export: {
      product: 'PlatoVue',
      kind: 'ask-fact-pack',
      exported_at: now.toISOString(),
      note: 'Aggregates only. No candidate names or records.',
    },
    ...pack,
  };
  const text = JSON.stringify(exported, null, 2);
  return { ok: true, text, filename: `platovue-data-pack-${slug(pack.meta?.org_name)}-${now.toISOString().slice(0, 10)}.json` };
}

export function downloadPackExport(result: PackExportOk): void {
  saveAs(new Blob([result.text], { type: 'application/json' }), result.filename);
}
