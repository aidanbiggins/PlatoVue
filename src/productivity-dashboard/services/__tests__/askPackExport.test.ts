import { buildPackExport, PACK_EXPORT_BLOCKED } from '../askPackExport';
import { checkFactPackForPII } from '../askFactPackService';
import type { AskFactPack } from '../../types/askTypes';

jest.mock('file-saver', () => ({ saveAs: jest.fn() }));
jest.mock('../askFactPackService', () => ({ checkFactPackForPII: jest.fn() }));

const pack = { meta: { generated_at: '2026-10-08T10:00:00.000Z', org_name: 'Acme Corp!' }, summary: { hires: 4 } } as unknown as AskFactPack;
const NOW = new Date('2026-10-08T12:00:00Z');

beforeEach(() => {
  jest.mocked(checkFactPackForPII).mockReturnValue([]);
});

describe('buildPackExport', () => {
  it('returns pretty JSON with the export header and the pack unchanged', () => {
    const r = buildPackExport(pack, NOW);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const parsed = JSON.parse(r.text);
    expect(parsed._export).toEqual({
      product: 'PlatoVue', kind: 'ask-fact-pack', exported_at: NOW.toISOString(),
      note: 'Aggregates only. No candidate names or records.',
    });
    expect(parsed.meta.generated_at).toBe('2026-10-08T10:00:00.000Z');
    expect(parsed.summary).toEqual({ hires: 4 });
    expect(r.text).toContain('\n  ');
    expect(r.filename).toBe('platovue-data-pack-acme-corp-2026-10-08.json');
    expect(r.text).not.toMatch(/"(candidate_id|candidate_name|email)"/);
  });

  it('falls back to "org" when the pack has no org name', () => {
    const r = buildPackExport({ meta: {} } as unknown as AskFactPack, NOW);
    expect(r.ok && r.filename).toBe('platovue-data-pack-org-2026-10-08.json');
  });

  it('blocks when the privacy check returns violations, without echoing them', () => {
    jest.mocked(checkFactPackForPII).mockReturnValue(['Found email addresses: a@b.co']);
    const r = buildPackExport(pack, NOW);
    expect(r).toEqual({ ok: false, error: PACK_EXPORT_BLOCKED });
    expect(JSON.stringify(r)).not.toContain('a@b.co');
  });
});
