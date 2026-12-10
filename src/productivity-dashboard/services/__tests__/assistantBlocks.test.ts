/**
 * assistantBlocks — the resolver that fills in every number the model pointed at.
 *
 * The contract under test: a block whose paths resolve renders with real
 * values; a block whose paths do not resolve is dropped with a reason a reader
 * can act on; a citation that does not match the data is thrown away and its
 * marker comes out of the prose; and no model output, however hostile, throws.
 */

import { resolveAnswer, stripUnresolvedMarkers, walkPath } from '../assistantBlocks';
import type { AssistantScope } from '../../types/assistantTypes';
import type { PageFactPack } from '../../types/soWhatTypes';
import type { AskFactPack } from '../../types/askTypes';

// ─────────────────────────────────────────────────────────────
// Fixtures
// ─────────────────────────────────────────────────────────────

function pageScope(data?: Record<string, unknown>): AssistantScope {
  const pack: PageFactPack = {
    page_id: 'command-center',
    page_label: 'Command Center',
    generated_at: '2026-09-13T00:00:00.000Z',
    data: data ?? {
      kpis: {
        median_ttf: { value: 52, n: 30, unit: 'days' },
        prior_ttf: 45,
        accept_rate: { value: 0.72 },
        bottleneck: 'HM_SCREEN',
        missing: null,
      },
      velocity: {
        hires: 12,
        hires_by_month: [
          { month: '2026-01', hires: 3 },
          { month: '2026-02', hires: 5 },
          { month: '2026-03', hires: 4 },
        ],
      },
      hms: [
        { hm_label: 'Manager 1', latency: 9 },
        { hm_label: 'Manager 2', latency: 3 },
        { hm_label: 'Manager 3', latency: 14 },
      ],
      empty_list: [],
      plain_list: [1, 2, 3],
    },
    valid_key_paths: [],
    filter_context: {},
    data_quality: 'HIGH',
    sample_sizes: { requisitions: 40 },
  };
  return { kind: 'page', pack };
}

function longRows(n: number): Record<string, unknown>[] {
  return Array.from({ length: n }, (_, i) => ({ label: `row ${i}`, count: n - i }));
}

// ─────────────────────────────────────────────────────────────
// Each block type resolves
// ─────────────────────────────────────────────────────────────

describe('resolveAnswer — block types that resolve', () => {
  it('fills metric tiles from the pack, unwrapping KPI objects and comparisons', () => {
    const out = resolveAnswer(
      {
        headline: 'Time to fill is up',
        blocks: [
          {
            type: 'metrics',
            title: 'Where we stand',
            items: [
              { label: 'Median TTF', key_path: 'kpis.median_ttf.value', compare_key_path: 'kpis.prior_ttf', compare_label: 'prior quarter', format: 'days' },
              { label: 'Bottleneck', key_path: 'kpis.bottleneck', format: 'text', compare_label: 'nothing to compare' },
              { label: 'Self-compared', key_path: 'kpis.median_ttf.value', compare_key_path: 'kpis.median_ttf.value', compare_label: 'prior period' },
              { label: 'Missing', key_path: 'kpis.missing' },
            ],
          },
        ],
        citations: [],
      },
      pageScope()
    );

    expect(out.dropped).toEqual([]);
    expect(out.blocks).toHaveLength(1);
    const block = out.blocks[0] as { type: string; items: { value: unknown; compare_value?: unknown; compare_label?: string }[] };
    expect(block.type).toBe('metrics');
    expect(block.items[0].value).toBe(52);
    expect(block.items[0].compare_value).toBe(45);
    // The label is the path's, not the model's: `kpis.prior_ttf` is a prior period.
    expect(block.items[0].compare_label).toBe('prior period');
    // A label without a resolved comparison is noise: it does not survive.
    expect(block.items[1].compare_label).toBeUndefined();
    // A path compared with itself is no comparison: no "0 vs 52" delta.
    expect(block.items[2].compare_value).toBeUndefined();
    expect(block.items[2].compare_label).toBeUndefined();
    expect(block.items[1].value).toBe('HM_SCREEN');
    // A null in the pack stays null. It never becomes 0.
    expect(block.items[3].value).toBeNull();
  });

  it('reads a KPI object itself as its .value', () => {
    const out = resolveAnswer(
      { blocks: [{ type: 'metrics', items: [{ label: 'TTF', key_path: 'kpis.median_ttf' }] }] },
      pageScope()
    );
    const block = out.blocks[0] as { items: { value: unknown }[] };
    expect(block.items[0].value).toBe(52);
  });

  it('resolves a table, sorts it descending and applies the default limit of 10', () => {
    const out = resolveAnswer(
      {
        blocks: [
          {
            type: 'table',
            title: 'Slowest hiring managers',
            rows_key_path: 'hms',
            columns: [
              { field: 'hm_label', label: 'Hiring manager' },
              { field: 'latency', label: 'Days to feedback', align: 'right' },
            ],
            sort_field: 'latency',
          },
        ],
      },
      pageScope()
    );

    expect(out.dropped).toEqual([]);
    const block = out.blocks[0] as { rows: Record<string, unknown>[]; limit: number };
    expect(block.limit).toBe(10);
    expect(block.rows.map(r => r.hm_label)).toEqual(['Manager 3', 'Manager 1', 'Manager 2']);
  });

  it('caps a table at 25 rows however large the model asked for', () => {
    const out = resolveAnswer(
      {
        blocks: [
          { type: 'table', title: 'Big', rows_key_path: 'rows', columns: [{ field: 'label', label: 'Label' }], limit: 5000 },
        ],
      },
      pageScope({ rows: longRows(200) })
    );
    const block = out.blocks[0] as { rows: unknown[]; limit: number };
    expect(block.limit).toBe(25);
    expect(block.rows).toHaveLength(25);
  });

  it('drops columns the rows do not carry but keeps the ones they do', () => {
    const out = resolveAnswer(
      {
        blocks: [
          {
            type: 'table',
            title: 'Managers',
            rows_key_path: 'hms',
            columns: [
              { field: 'hm_label', label: 'Hiring manager' },
              { field: 'not_a_field', label: 'Nope' },
            ],
          },
        ],
      },
      pageScope()
    );
    const block = out.blocks[0] as { columns: { field: string }[] };
    expect(block.columns.map(c => c.field)).toEqual(['hm_label']);
  });

  it('resolves a chart and caps it at 24 points', () => {
    const out = resolveAnswer(
      {
        blocks: [
          {
            type: 'chart',
            kind: 'line',
            title: 'Hires by month',
            rows_key_path: 'velocity.hires_by_month',
            x_field: 'month',
            series: [{ label: 'Hires', field: 'hires' }],
          },
          {
            type: 'chart',
            kind: 'bar',
            title: 'Long trend',
            rows_key_path: 'rows',
            x_field: 'label',
            series: [{ label: 'Count', field: 'count' }],
          },
        ],
      },
      pageScope({
        velocity: { hires_by_month: [{ month: '2026-01', hires: 3 }, { month: '2026-02', hires: 5 }] },
        rows: longRows(100),
      })
    );

    expect(out.dropped).toEqual([]);
    const line = out.blocks[0] as { kind: string; rows: unknown[] };
    expect(line.kind).toBe('line');
    expect(line.rows).toHaveLength(2);
    const bar = out.blocks[1] as { rows: unknown[] };
    expect(bar.rows).toHaveLength(24);
  });

  it('keeps only the first series on a funnel', () => {
    const out = resolveAnswer(
      {
        blocks: [
          {
            type: 'chart',
            kind: 'funnel',
            title: 'Funnel',
            rows_key_path: 'hms',
            x_field: 'hm_label',
            series: [{ label: 'Latency', field: 'latency' }, { label: 'Again', field: 'latency' }],
          },
        ],
      },
      pageScope()
    );
    const block = out.blocks[0] as { series: unknown[] };
    expect(block.series).toHaveLength(1);
  });

  it('keeps markdown, callouts, actions and links', () => {
    const out = resolveAnswer(
      {
        headline: 'h',
        blocks: [
          { type: 'markdown', text: 'Time to fill is 52 days [1].' },
          { type: 'callout', tone: 'danger', title: 'Slipping', text: 'Watch this [1].' },
          { type: 'actions', items: [{ title: 'Close the zombies', owner: 'Recruiting ops', when: 'Immediate (<7d)', why: 'They skew the count [1].' }] },
          { type: 'links', items: [{ label: 'Open velocity', tab: 'diagnose-velocity', params: { r: 'x' } }] },
        ],
        citations: [{ ref: '[1]', key_path: 'kpis.median_ttf.value', label: 'TTF', value: 52 }],
      },
      pageScope()
    );

    expect(out.dropped).toEqual([]);
    expect(out.blocks.map(b => b.type)).toEqual(['markdown', 'callout', 'actions', 'links']);
    expect(out.citations).toHaveLength(1);
    expect((out.blocks[0] as { text: string }).text).toContain('[1]');
    expect((out.blocks[2] as { items: { why: string }[] }).items[0].why).toContain('[1]');
  });

  it('resolves against the Ask pack itself for workspace scope', () => {
    const pack = { control_tower: { kpis: { median_ttf: { value: 61 } } } } as unknown as AskFactPack;
    const out = resolveAnswer(
      { blocks: [{ type: 'metrics', items: [{ label: 'TTF', key_path: 'control_tower.kpis.median_ttf.value' }] }] },
      { kind: 'workspace', pack }
    );
    expect((out.blocks[0] as { items: { value: unknown }[] }).items[0].value).toBe(61);
  });
});

// ─────────────────────────────────────────────────────────────
// Failure modes drop with a reason
// ─────────────────────────────────────────────────────────────

describe('resolveAnswer — failure modes drop with a reason', () => {
  it('drops a chart pointed at a single number and says it is not a list', () => {
    const out = resolveAnswer(
      {
        blocks: [
          { type: 'chart', kind: 'bar', title: 'Hires by month', rows_key_path: 'velocity.hires', x_field: 'month', series: [{ label: 'Hires', field: 'hires' }] },
        ],
      },
      pageScope()
    );
    expect(out.blocks).toHaveLength(0);
    expect(out.dropped).toHaveLength(1);
    expect(out.dropped[0].type).toBe('chart');
    expect(out.dropped[0].reason).toBe("chart 'Hires by month' pointed at velocity.hires, which is not a list");
  });

  it('drops a table whose rows carry none of the named columns', () => {
    const out = resolveAnswer(
      { blocks: [{ type: 'table', title: 'Sources', rows_key_path: 'hms', columns: [{ field: 'source', label: 'Source' }] }] },
      pageScope()
    );
    expect(out.blocks).toHaveLength(0);
    expect(out.dropped[0].reason).toContain('carry none of those');
  });

  it('drops a table pointed at a path that is not in the data', () => {
    const out = resolveAnswer(
      { blocks: [{ type: 'table', title: 'Ghosts', rows_key_path: 'hygiene.ghosts', columns: [{ field: 'name', label: 'Name' }] }] },
      pageScope()
    );
    expect(out.dropped[0].reason).toBe("table 'Ghosts' pointed at hygiene.ghosts, which is not in the data");
  });

  it('drops a table pointed at an empty list and at a list of plain values', () => {
    const out = resolveAnswer(
      {
        blocks: [
          { type: 'table', title: 'Empty', rows_key_path: 'empty_list', columns: [{ field: 'a', label: 'A' }] },
          { type: 'table', title: 'Plain', rows_key_path: 'plain_list', columns: [{ field: 'a', label: 'A' }] },
        ],
      },
      pageScope()
    );
    expect(out.blocks).toHaveLength(0);
    expect(out.dropped[0].reason).toContain('is an empty list');
    expect(out.dropped[1].reason).toContain('is a list of plain values, not rows');
  });

  it('drops a metrics block when no tile resolves, and names the first miss', () => {
    const out = resolveAnswer(
      { blocks: [{ type: 'metrics', title: 'Nope', items: [{ label: 'x', key_path: 'kpis.nothing_here' }] }] },
      pageScope()
    );
    expect(out.blocks).toHaveLength(0);
    expect(out.dropped[0].reason).toBe("metrics block 'Nope' pointed at kpis.nothing_here, which is not in the data");
  });

  it('drops a metric tile pointed at a list but keeps the block when another tile resolves', () => {
    const out = resolveAnswer(
      {
        blocks: [
          {
            type: 'metrics',
            items: [
              { label: 'List', key_path: 'velocity.hires_by_month' },
              { label: 'TTF', key_path: 'kpis.median_ttf.value' },
            ],
          },
        ],
      },
      pageScope()
    );
    expect(out.dropped).toEqual([]);
    const block = out.blocks[0] as { items: { label: string }[] };
    expect(block.items.map(i => i.label)).toEqual(['TTF']);
  });

  it('drops a chart whose x field is missing from the rows', () => {
    const out = resolveAnswer(
      { blocks: [{ type: 'chart', kind: 'bar', title: 'Trend', rows_key_path: 'hms', x_field: 'month', series: [{ label: 'L', field: 'latency' }] }] },
      pageScope()
    );
    expect(out.dropped[0].reason).toContain('used month for the x axis');
  });

  it('drops empty actions and links blocks', () => {
    const out = resolveAnswer(
      { blocks: [{ type: 'actions', items: [] }, { type: 'links', items: [{ label: '', tab: '' }] }] },
      pageScope()
    );
    expect(out.blocks).toHaveLength(0);
    expect(out.dropped.map(d => d.type)).toEqual(['actions', 'links']);
  });

  it('drops a block type the app does not render', () => {
    const out = resolveAnswer({ blocks: [{ type: 'sankey', title: 'Nope' }] }, pageScope());
    expect(out.blocks).toHaveLength(0);
    expect(out.dropped[0].reason).toContain('block type the app does not render (sankey)');
  });
});

// ─────────────────────────────────────────────────────────────
// Citations
// ─────────────────────────────────────────────────────────────

describe('resolveAnswer — citations', () => {
  it('keeps a citation whose value matches the pack', () => {
    const out = resolveAnswer(
      { citations: [{ ref: '[1]', key_path: 'kpis.median_ttf.value', label: 'TTF', value: 52 }], blocks: [] },
      pageScope()
    );
    expect(out.citationErrors).toEqual([]);
    expect(out.citations[0].value).toBe(52);
  });

  it('rejects a citation whose number contradicts the pack', () => {
    const out = resolveAnswer(
      { citations: [{ ref: '[1]', key_path: 'kpis.median_ttf.value', label: 'TTF', value: 91 }], blocks: [] },
      pageScope()
    );
    expect(out.citations).toHaveLength(0);
    expect(out.citationErrors[0]).toBe('Citation [1] says 91 but kpis.median_ttf.value is 52.');
  });

  it('rejects a citation whose path is not in the pack', () => {
    const out = resolveAnswer(
      { citations: [{ ref: '[2]', key_path: 'made.up.path', label: 'X', value: 5 }], blocks: [] },
      pageScope()
    );
    expect(out.citationErrors[0]).toBe('Citation [2] points at made.up.path, which is not in the data.');
  });

  it('fails closed on a citation pointed at a list or a group of values', () => {
    const out = resolveAnswer(
      {
        citations: [
          { ref: '[1]', key_path: 'velocity.hires_by_month', label: 'Months', value: 12 },
          { ref: '[2]', key_path: 'velocity', label: 'Velocity', value: 12 },
        ],
        blocks: [],
      },
      pageScope()
    );
    expect(out.citations).toHaveLength(0);
    expect(out.citationErrors).toHaveLength(2);
    expect(out.citationErrors[0]).toContain('not a single number');
  });

  it('accepts a percent string cited against a fraction', () => {
    const out = resolveAnswer(
      { citations: [{ ref: '[1]', key_path: 'kpis.accept_rate.value', label: 'Accept rate', value: '72%' }], blocks: [] },
      pageScope()
    );
    expect(out.citationErrors).toEqual([]);
  });

  it('strips markers no surviving citation backs, and keeps the ones that survive', () => {
    const out = resolveAnswer(
      {
        blocks: [
          { type: 'markdown', text: 'Time to fill is 52 days [1], and offers fell [7].' },
          { type: 'callout', tone: 'warning', text: 'Only [9] here.' },
        ],
        citations: [{ ref: '[1]', key_path: 'kpis.median_ttf.value', label: 'TTF', value: 52 }],
      },
      pageScope()
    );
    // A sentence carrying an unbacked marker goes whole: "offers fell" was a
    // claim the data did not back, and the marker was its only warning sign.
    expect(out.blocks).toHaveLength(0);
    expect(out.dropped.map(d => d.type)).toEqual(['markdown', 'callout']);
  });

  it('removes the schema placeholder when the model copies it literally', () => {
    const { stripUnresolvedMarkers } = require('../assistantBlocks');
    // The placeholder is an uncited claim: the sentence goes, the backed one stays.
    expect(stripUnresolvedMarkers('His hires [N: kpis.hires] are low. Offers rose [1].', new Set(['1']))).toBe('Offers rose [1].');
    expect(stripUnresolvedMarkers('Hires fell [N].', new Set())).toBe('');
  });

  it('drops a paragraph that is nothing but unbacked markers', () => {
    const out = resolveAnswer({ blocks: [{ type: 'markdown', text: '[4] [5]' }], citations: [] }, pageScope());
    expect(out.blocks).toHaveLength(0);
    expect(out.dropped[0].reason).toContain('unbacked citations came out');
  });

  it('removes a claim whose citation was rejected for a wrong number, and every repeat of that number', () => {
    const out = resolveAnswer(
      {
        headline: 'Hiring is slow.',
        blocks: [{ type: 'markdown', text: 'Time to fill is 91 days [1]. That 91 is the worst quarter yet. Offers are steady.' }],
        citations: [{ ref: '[1]', key_path: 'kpis.median_ttf.value', label: 'TTF', value: 91 }],
      },
      pageScope()
    );
    expect((out.blocks[0] as { text: string }).text).toBe('Offers are steady.');
    expect(out.citationErrors).toHaveLength(1);
    expect(out.rejectedValues).toEqual(['91']);
    expect(out.headlineRejected).toBe(false);
  });

  it('flags a headline that states the rejected number', () => {
    const out = resolveAnswer(
      {
        headline: 'Time to fill hit 91 days.',
        blocks: [{ type: 'markdown', text: 'Offers are steady.' }],
        citations: [{ ref: '[1]', key_path: 'kpis.median_ttf.value', label: 'TTF', value: 91 }],
      },
      pageScope()
    );
    expect(out.headlineRejected).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────
// Path walking and marker stripping
// ─────────────────────────────────────────────────────────────

describe('walkPath', () => {
  const obj = { a: { b: [{ c: 1 }, { c: 2 }] }, nullish: null, present: undefined };

  it('walks indexed segments', () => {
    expect(walkPath(obj, 'a.b[1].c')).toEqual({ found: true, value: 2 });
  });

  it('reports a present key whose value is undefined as found', () => {
    expect(walkPath(obj, 'present').found).toBe(true);
  });

  it('does not find a missing key or an index past the end', () => {
    expect(walkPath(obj, 'a.b[9].c').found).toBe(false);
    expect(walkPath(obj, 'a.zzz').found).toBe(false);
    expect(walkPath(obj, 'nullish.deeper').found).toBe(false);
  });

  it('refuses an absurd path rather than walking it', () => {
    expect(walkPath(obj, 'a.'.repeat(200)).found).toBe(false);
    expect(walkPath(obj, '').found).toBe(false);
  });

  it('terminates on a self-referencing object', () => {
    const cyclic: Record<string, unknown> = { name: 'loop' };
    cyclic.self = cyclic;
    expect(walkPath(cyclic, 'self.self.self.name')).toEqual({ found: true, value: 'loop' });
    expect(walkPath(cyclic, 'self.self.self.self.self.self.self.self.self.self.self.self.self.name').found).toBe(false);
  });
});

describe('a marker standing in for its number', () => {
  it('gets the number from the pack put back in front of it', () => {
    const out = resolveAnswer(
      {
        headline: 'Offers are slipping.',
        blocks: [
          { type: 'markdown', text: 'You made [1] offers. Time to fill is 52 days [1] this quarter.' },
          { type: 'actions', items: [{ title: 'Call them', owner: 'TA', when: 'Immediate (<7d)', why: 'Because [1] is high.' }] },
        ],
        citations: [{ ref: '[1]', key_path: 'kpis.median_ttf.value', label: 'TTF', value: 52 }],
      },
      pageScope()
    );
    expect((out.blocks[0] as { text: string }).text).toBe('You made 52 [1] offers. Time to fill is 52 days [1] this quarter.');
    expect((out.blocks[1] as { items: { why: string }[] }).items[0].why).toBe('Because 52 [1] is high.');
  });
});

describe('stripUnresolvedMarkers', () => {
  it('tidies the space a removed marker leaves', () => {
    expect(stripUnresolvedMarkers('Offers fell [3] . Hires rose [1].', new Set(['1']))).toBe('Hires rose [1].');
    expect(stripUnresolvedMarkers('- Offers fell [3]\n- Hires rose [1]\n- Screens held', new Set(['1']))).toBe('- Hires rose [1]\n- Screens held');
  });

  it('handles a non-string', () => {
    expect(stripUnresolvedMarkers(undefined as unknown as string, new Set())).toBe('');
  });
});

// ─────────────────────────────────────────────────────────────
// Fuzz: never throw
// ─────────────────────────────────────────────────────────────

describe('resolveAnswer — never throws', () => {
  const hostile: unknown[] = [
    undefined,
    null,
    'a string',
    42,
    [],
    {},
    { blocks: 'not an array' },
    { blocks: [null, undefined, 1, 'x', []] },
    { blocks: [{ type: 'metrics' }] },
    { blocks: [{ type: 'metrics', items: 'nope' }] },
    { blocks: [{ type: 'metrics', items: [{ key_path: 123 }] }] },
    { blocks: [{ type: 'table' }] },
    { blocks: [{ type: 'table', rows_key_path: 5, columns: 'no' }] },
    { blocks: [{ type: 'chart', rows_key_path: 'hms', x_field: 'hm_label', series: 'no' }] },
    { blocks: [{ type: 'chart', kind: 'pie', rows_key_path: 'hms', x_field: 'hm_label', series: [{ field: 'latency' }] }] },
    { blocks: [{ type: 'actions', items: [{}, { title: 5 }] }] },
    { blocks: [{ type: 'links', items: [{ label: 'x', tab: 'y', params: { ok: 'v', bad: 5 } }] }] },
    { blocks: [{ type: 'markdown', text: { nested: true } }] },
    { citations: 'nope', blocks: [] },
    { citations: [null, 5, {}, { ref: 'no digits', key_path: 'kpis' }], blocks: [] },
    { blocks: Array.from({ length: 500 }, () => ({ type: 'markdown', text: 'x '.repeat(50) })) },
    { blocks: [{ type: 'table', rows_key_path: 'a'.repeat(5000), columns: [{ field: 'x', label: 'X' }] }] },
    { blocks: [{ type: 'metrics', items: Array.from({ length: 200 }, () => ({ label: 'x', key_path: 'kpis.median_ttf.value' })) }] },
  ];

  it.each(hostile.map((h, i) => [i, h] as const))('survives hostile output #%i', (_i, output) => {
    expect(() => resolveAnswer(output, pageScope())).not.toThrow();
    const out = resolveAnswer(output, pageScope());
    expect(Array.isArray(out.blocks)).toBe(true);
    expect(Array.isArray(out.citations)).toBe(true);
    expect(Array.isArray(out.dropped)).toBe(true);
    expect(Array.isArray(out.citationErrors)).toBe(true);
  });

  it('survives a scope with no pack at all', () => {
    expect(() => resolveAnswer({ blocks: [{ type: 'metrics', items: [{ label: 'x', key_path: 'a.b' }] }] }, undefined as unknown as AssistantScope)).not.toThrow();
    const out = resolveAnswer({ blocks: [{ type: 'markdown', text: 'hello' }] }, { kind: 'page', pack: undefined as unknown as PageFactPack });
    expect(out.blocks).toHaveLength(1);
  });

  it('survives a cyclic pack', () => {
    const data: Record<string, unknown> = { kpis: { value: 1 } };
    data.self = data;
    expect(() => resolveAnswer({ blocks: [{ type: 'metrics', items: [{ label: 'x', key_path: 'self.self.kpis.value' }] }] }, pageScope(data))).not.toThrow();
  });

  it('caps a metrics block at six tiles', () => {
    const out = resolveAnswer(
      { blocks: [{ type: 'metrics', items: Array.from({ length: 20 }, () => ({ label: 'TTF', key_path: 'kpis.median_ttf.value' })) }] },
      pageScope()
    );
    expect((out.blocks[0] as { items: unknown[] }).items).toHaveLength(6);
  });
});
