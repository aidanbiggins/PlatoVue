/**
 * The renderer's contract: an answer's resolved blocks reach the screen with
 * the numbers the fact pack held, nulls stay nulls, and every marker, chip and
 * link calls back out.
 *
 * Recharts is mocked the way the other chart tests in this repo mock it — a
 * jsdom container has no width, so a real `ResponsiveContainer` renders
 * nothing. The `BarChart` mock hands its data to the `LabelList` mock so the
 * funnel's percentage labels can be asserted.
 */

import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { AnswerBlocks } from '../AnswerBlocks';
import { columnWidths, withInferredFormat } from '../AnswerTable';
import { formatMetricValue, formatUsage, metricDelta } from '../answerFormat';
import type { AssistantAnswer, AssistantUsage, ResolvedBlock } from '../../../../types/assistantTypes';
import { NO_KEY_REASON } from '../../../../services/assistantService';
import type { AssistantEvidence, EvidenceResolution } from '../../../../services/assistantEvidence';
import type { EvidenceRequest } from '../../../../types/evidence';

const mockOpenEvidence = jest.fn();
jest.mock('../../evidence', () => ({
  useEvidence: () => ({ openEvidence: (request: unknown) => mockOpenEvidence(request), closeEvidence: () => undefined }),
}));

let mockChartData: Record<string, unknown>[] = [];

jest.mock('recharts', () => {
  return {
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    BarChart: ({ children, data }: { children: React.ReactNode; data: Record<string, unknown>[] }) => {
      mockChartData = data;
      return <div data-testid="bar-chart">{children}</div>;
    },
    LineChart: ({ children, data }: { children: React.ReactNode; data: Record<string, unknown>[] }) => {
      mockChartData = data;
      return <div data-testid="line-chart">{children}</div>;
    },
    Bar: ({ name, children }: { name: string; children?: React.ReactNode }) => (
      <div data-testid="series">
        {name}
        {children}
      </div>
    ),
    Line: ({ name }: { name: string }) => <div data-testid="series">{name}</div>,
    LabelList: ({ dataKey, formatter }: { dataKey: string; formatter: (value: unknown) => string }) => (
      <div data-testid="labels">
        {mockChartData.map((row, index) => (
          <span key={index} data-testid="funnel-label">
            {formatter(row[dataKey])}
          </span>
        ))}
      </div>
    ),
    CartesianGrid: () => null,
    XAxis: () => null,
    YAxis: () => null,
    Tooltip: () => null,
    Legend: () => null,
    __esModule: true,
  };
});

const usage: AssistantUsage = {
  lane: 'quick',
  model: 'gpt-5.2',
  provider: 'openai',
  calls: 1,
  input_tokens: 12000,
  output_tokens: 1094,
  cached_input_tokens: 9100,
  estimated_cost_usd: 0.004,
  latency_ms: 4100,
};

function answerWith(blocks: ResolvedBlock[], overrides: Partial<AssistantAnswer> = {}): AssistantAnswer {
  return {
    headline: 'Offers are slipping at final round',
    blocks,
    citations: [
      { ref: '[1]', key_path: 'kpis.median_ttf.value', label: 'Median time to fill', value: 42 },
      { ref: '[2]', key_path: 'kpis.accept_rate', label: 'Accept rate', value: 0.9027777777777778 },
    ],
    suggested_questions: ['Which hiring managers are slowest?'],
    usage,
    used_fallback: false,
    dropped: [],
    generated_at: '2026-09-13T10:00:00.000Z',
    ...overrides,
  };
}

const metricsBlock: ResolvedBlock = {
  type: 'metrics',
  title: 'Headline numbers',
  items: [
    { label: 'Accept rate', key_path: 'kpis.accept_rate', format: 'percent', value: 0.72, compare_value: 0.78, tone: 'warning' },
    { label: 'Median TTF', key_path: 'kpis.median_ttf', format: 'days', value: 42, compare_value: 35, compare_label: 'prior quarter' },
    { label: 'Cost per hire', key_path: 'kpis.cph', format: 'currency', value: 1234 },
    { label: 'Candidates', key_path: 'kpis.candidates', format: 'number', value: 12345 },
    { label: 'Top department', key_path: 'kpis.dept', format: 'text', value: 'Engineering' },
    { label: 'Offers out', key_path: 'kpis.offers_out', format: 'number', value: null },
  ],
};

const tableBlock: ResolvedBlock = {
  type: 'table',
  title: 'Slowest requisitions',
  rows_key_path: 'reqs.slowest',
  columns: [
    { field: 'req', label: 'Requisition', format: 'text' },
    { field: 'days', label: 'Days open', format: 'days' },
    { field: 'candidates', label: 'Candidates', format: 'number' },
  ],
  sort_field: 'days',
  limit: 2,
  rows: [
    { req: 'Staff Engineer', days: 120, candidates: 4 },
    { req: 'Recruiter', days: 88, candidates: 12 },
    { req: 'Designer', days: 60, candidates: 9 },
  ],
};

const funnelBlock: ResolvedBlock = {
  type: 'chart',
  kind: 'funnel',
  title: 'Pipeline funnel',
  rows_key_path: 'velocity.funnel',
  x_field: 'stage',
  series: [{ label: 'Candidates', field: 'count' }],
  y_format: 'number',
  rows: [
    { stage: 'Applied', count: 200 },
    { stage: 'Screen', count: 100 },
    { stage: 'Onsite', count: 50 },
  ],
};

function renderAnswer(answer: AssistantAnswer, compact = false) {
  const onOpenTab = jest.fn();
  const onCite = jest.fn();
  const onAsk = jest.fn();
  const result = render(
    <AnswerBlocks answer={answer} onOpenTab={onOpenTab} onCite={onCite} onAsk={onAsk} compact={compact} />,
  );
  return { ...result, onOpenTab, onCite, onAsk };
}

describe('formatting', () => {
  it('renders a rate stored as a fraction and one stored in points the same way', () => {
    expect(formatMetricValue(0.72, 'percent')).toBe('72%');
    expect(formatMetricValue(72, 'percent')).toBe('72%');
  });

  it('suffixes days, hours and currency, and leaves text alone', () => {
    expect(formatMetricValue(42, 'days')).toBe('42 days');
    expect(formatMetricValue(1, 'days')).toBe('1 day');
    expect(formatMetricValue(6.5, 'hours')).toBe('6.5 hours');
    expect(formatMetricValue(1234, 'currency')).toBe('$1,234');
    expect(formatMetricValue(12345, 'number')).toBe('12,345');
    expect(formatMetricValue('Engineering', 'text')).toBe('Engineering');
  });

  it('shows a canonical id from the pack as words, and leaves ordinary text alone', () => {
    expect(formatMetricValue('HM_SCREEN', 'text')).toBe('HM screen');
    expect(formatMetricValue('APPLIED', 'text')).toBe('Applied');
    expect(formatMetricValue('AT_RISK', 'text')).toBe('At risk');
    expect(formatMetricValue('MISSING_TERMINAL_TIMESTAMP', 'text')).toBe('Missing terminal timestamp');
    expect(formatMetricValue('Staff Engineer', 'text')).toBe('Staff Engineer');
    expect(formatMetricValue('P0', 'text')).toBe('P0');
    // A stage id in a numeric column still reads as words, not as a dash.
    expect(formatMetricValue('ONSITE', 'days')).toBe('Onsite');
  });

  it('renders a missing value as an em dash, never zero', () => {
    expect(formatMetricValue(null, 'number')).toBe('—');
    expect(formatMetricValue(undefined, 'percent')).toBe('—');
  });

  it('gives a delta only when both sides are numbers', () => {
    expect(metricDelta(0.72, 0.78, 'percent')).toEqual({ direction: 'down', text: '-6%' });
    expect(metricDelta(42, 35, 'days')).toEqual({ direction: 'up', text: '+7 days' });
    expect(metricDelta(42, null, 'days')).toBeNull();
  });

  it('writes the usage footer as model, tokens, cost and latency', () => {
    expect(formatUsage(usage)).toBe('gpt-5.2 · 13,094 tokens (9,100 cached) · ≈$0.004 · 4.1 s');
  });

  it('marks a model the app suggested for the lane, so the cost is attributable', () => {
    expect(formatUsage({ ...usage, model_source: 'suggested' })).toBe(
      'gpt-5.2 · suggested · 13,094 tokens (9,100 cached) · ≈$0.004 · 4.1 s',
    );
    expect(formatUsage({ ...usage, model_source: 'setting' })).toBe(
      'gpt-5.2 · 13,094 tokens (9,100 cached) · ≈$0.004 · 4.1 s',
    );
  });

  it('omits the cost when the model is not in the price table', () => {
    expect(formatUsage({ ...usage, estimated_cost_usd: null, cached_input_tokens: 0 })).toBe(
      'gpt-5.2 · 13,094 tokens · cost unknown · 4.1 s',
    );
  });

  it('spreads table column widths to exactly 100 percent', () => {
    expect(columnWidths(3)).toEqual(['34%', '33%', '33%']);
    expect(columnWidths(4)).toEqual(['25%', '25%', '25%', '25%']);
    const total = columnWidths(7).reduce((sum, width) => sum + parseInt(width, 10), 0);
    expect(total).toBe(100);
  });
});

describe('AnswerBlocks', () => {
  it('renders the headline one step lower on the canvas than in the drawer', () => {
    const { unmount } = renderAnswer(answerWith([]));
    expect(screen.getByRole('heading', { level: 2, name: 'Offers are slipping at final round' })).toBeTruthy();
    unmount();
    renderAnswer(answerWith([]), true);
    expect(screen.getByRole('heading', { level: 3, name: 'Offers are slipping at final round' })).toBeTruthy();
  });

  it('renders the metrics tiles with their formats, delta and em dash', () => {
    renderAnswer(answerWith([metricsBlock]));
    expect(screen.getByText('Headline numbers')).toBeTruthy();
    expect(screen.getByText('72%')).toBeTruthy();
    expect(screen.getByText('42 days')).toBeTruthy();
    expect(screen.getByText('$1,234')).toBeTruthy();
    expect(screen.getByText('12,345')).toBeTruthy();
    expect(screen.getByText('Engineering')).toBeTruthy();
    expect(screen.getByText('—')).toBeTruthy();
    expect(screen.getByText('-6%')).toBeTruthy();
    expect(screen.getByText('+7 days')).toBeTruthy();
  });

  it('says what each delta is measured against', () => {
    renderAnswer(answerWith([metricsBlock]));
    // The model named the comparison: the caption carries it.
    expect(screen.getByText('vs 35 days prior quarter', { exact: false })).toBeTruthy();
    // It did not name this one: the caption still shows the number it compared to.
    expect(screen.getByText('vs 78%', { exact: false })).toBeTruthy();
  });

  it('colours a delta only when the model said how to read the metric', () => {
    renderAnswer(answerWith([metricsBlock]));
    const toned = screen.getByText('-6%').parentElement as HTMLElement;
    expect(toned.className).toContain('text-warning');
    const untoned = screen.getByText('+7 days').parentElement as HTMLElement;
    expect(untoned.className).toContain('text-muted-foreground');
  });

  it('renders the table rows up to the block limit, sortable and scrollable', () => {
    const { container } = renderAnswer(answerWith([tableBlock]));
    expect(screen.getByText('Staff Engineer')).toBeTruthy();
    expect(screen.getByText('Recruiter')).toBeTruthy();
    expect(screen.queryByText('Designer')).toBeNull();
    expect(screen.getByText('120 days')).toBeTruthy();
    expect(container.querySelector('.overflow-x-auto')).toBeTruthy();
    // Every column is a sort control, and the block's sort_field starts active.
    expect(screen.getByRole('columnheader', { name: 'Days open, sorted descending' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Candidates, sortable' })).toBeTruthy();
  });

  it('re-sorts the table when a header is clicked', () => {
    renderAnswer(answerWith([tableBlock]));
    fireEvent.click(screen.getByRole('columnheader', { name: 'Candidates, sortable' }));
    const cells = Array.from(document.querySelectorAll('tbody tr td:first-child')).map((cell) => cell.textContent);
    expect(cells).toEqual(['Recruiter', 'Staff Engineer']);
  });

  it('labels each funnel bar with its share of the first stage', () => {
    const { container } = renderAnswer(answerWith([funnelBlock]));
    const labels = screen.getAllByTestId('funnel-label').map((node) => node.textContent);
    expect(labels).toEqual(['100%', '50%', '25%']);
    // The same reading is available to a screen reader.
    expect(container.textContent).toContain('(50% of Applied)');
  });

  it('draws one series per line in a line chart', () => {
    renderAnswer(
      answerWith([
        {
          type: 'chart',
          kind: 'line',
          title: 'Hires per week',
          rows_key_path: 'trends.weekly',
          x_field: 'week',
          series: [
            { label: 'Hires', field: 'hires' },
            { label: 'Offers', field: 'offers' },
          ],
          y_format: 'number',
          rows: [
            { week: 'Sep 1', hires: 3, offers: 5 },
            { week: 'Sep 8', hires: 4, offers: 6 },
          ],
        },
      ]),
    );
    expect(screen.getByTestId('line-chart')).toBeTruthy();
    expect(screen.getAllByTestId('series').map((node) => node.textContent)).toEqual(['Hires', 'Offers']);
  });

  it('says so instead of plotting when a chart resolved to no rows', () => {
    renderAnswer(
      answerWith([
        { type: 'chart', kind: 'bar', title: 'Empty', rows_key_path: 'x', x_field: 'stage', series: [{ label: 'Count', field: 'count' }], rows: [] },
      ]),
    );
    expect(screen.getByText('No rows to plot.')).toBeTruthy();
  });

  it('renders a callout as a status row and its citation as a control', () => {
    const { onCite } = renderAnswer(
      answerWith([{ type: 'callout', tone: 'warning', title: 'Final round is the bottleneck', text: 'Median dwell is 11 days [1].' }]),
    );
    expect(screen.getByText('Final round is the bottleneck')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open source [1]' }));
    expect(onCite).toHaveBeenCalledWith('[1]');
  });

  it('renders actions as owner, timeframe and why', () => {
    renderAnswer(
      answerWith([
        {
          type: 'actions',
          title: 'Do this week',
          items: [{ title: 'Clear the final-round backlog', owner: 'Recruiting lead', when: 'Immediate (<7d)', why: 'Nine candidates waiting [1].' }],
        },
      ]),
    );
    expect(screen.getByText('Clear the final-round backlog')).toBeTruthy();
    expect(screen.getByText('Recruiting lead · Immediate (<7d)')).toBeTruthy();
    expect(screen.getByText(/Nine candidates waiting/)).toBeTruthy();
  });

  it('opens the tab a link points at, with its params', () => {
    const { onOpenTab } = renderAnswer(
      answerWith([{ type: 'links', items: [{ label: 'Open Velocity', tab: 'velocity', params: { stage: 'FINAL' } }] }]),
    );
    fireEvent.click(screen.getByRole('button', { name: /Open Velocity/ }));
    expect(onOpenTab).toHaveBeenCalledWith('velocity', { stage: 'FINAL' });
  });

  it('turns a markdown citation marker into a control', () => {
    const { onCite } = renderAnswer(
      answerWith([{ type: 'markdown', text: '## Why\nAccept rate is **down** 6 points [1].' }]),
    );
    expect(screen.getByText('down')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open source [1]' }));
    expect(onCite).toHaveBeenCalledWith('[1]');
  });

  it('lists the sources with their values, as plain lines when there is nowhere to open', () => {
    renderAnswer(answerWith([]));
    const sources = screen.getByRole('region', { name: 'Sources' });
    expect(within(sources).getByText('Median time to fill')).toBeTruthy();
    expect(within(sources).getByText('42')).toBeTruthy();
    expect(within(sources).getByText('0.9')).toBeTruthy();
    // No page to open: a line, not a dead button.
    expect(within(sources).queryAllByRole('button')).toHaveLength(0);
  });

  it('opens the page a source comes from when the surface says where that is', () => {
    const onOpenTab = jest.fn();
    render(
      <AnswerBlocks
        answer={answerWith([])}
        onOpenTab={onOpenTab}
        onAsk={jest.fn()}
        sourceTarget={(citation) => (citation.ref === '[1]' ? { tab: 'velocity', params: { stage: 'FINAL' } } : null)}
      />,
    );
    const sources = screen.getByRole('region', { name: 'Sources' });
    const row = within(sources).getByRole('button', { name: /^\[1\] Median time to fill · 42\. Open the page it comes from$/ });
    expect(row.className).toContain('min-h-[44px]');
    fireEvent.click(row);
    expect(onOpenTab).toHaveBeenCalledWith('velocity', { stage: 'FINAL' });
    // The second source has no page: still a plain line.
    expect(within(sources).getAllByRole('button')).toHaveLength(1);
  });

  it('rings the source a marker points at, unfolding the list when it is folded away', () => {
    jest.useFakeTimers();
    try {
      const citations = Array.from({ length: 6 }, (_, index) => ({
        ref: `[${index + 1}]`, key_path: `velocity.hires_by_month[${index}]`, label: `Hires month ${index + 1}`, value: index,
      }));
      renderAnswer(answerWith([{ type: 'markdown', text: 'Six months of hires [6].' }], { citations }));
      expect(screen.queryByText('Hires month 6')).toBeNull();
      expect(screen.getByRole('button', { name: 'Show all 6 sources' })).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Open source [6]' }));
      const row = screen.getByText('Hires month 6').closest('li') as HTMLElement;
      expect(row.className).toContain('ring-2');
      expect(document.activeElement).toBe(row);

      act(() => { jest.advanceTimersByTime(1300); });
      expect(row.className).not.toContain('ring-2');
    } finally {
      jest.useRealTimers();
    }
  });

  it('brings a cited source to the middle of the screen, clear of the docked composer and the tab bar', () => {
    const scrollIntoView = jest.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      renderAnswer(answerWith([{ type: 'markdown', text: 'Two reqs stalled [1].' }], {
        citations: [{ ref: '[1]', key_path: 'kpis.stalled', label: 'Stalled reqs', value: 2 }],
      }));
      fireEvent.click(screen.getByRole('button', { name: 'Open source [1]' }));
      // "nearest" stopped the row at the screen's edge, under the dock.
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'smooth' });
      expect(scrollIntoView.mock.instances[0]).toBe(screen.getByText('Stalled reqs').closest('li'));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('keeps a long source label and its value apart, on one wrapping line', () => {
    renderAnswer(answerWith([], {
      citations: [{ ref: '[1]', key_path: 'actions.top_p0[0].priority', label: 'Submit interview feedback for this candidate · Manager 3', value: 'P0' }],
    }));
    const label = screen.getByText('Submit interview feedback for this candidate · Manager 3');
    expect(label.className).toContain('min-w-0');
    expect(label.className).toContain('text-left');
    expect(screen.getByText('P0').className).toContain('shrink-0');
  });

  it('asks a suggested follow-up question', () => {
    const { onAsk } = renderAnswer(answerWith([]));
    expect(screen.getByText('Ask next')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Which hiring managers are slowest?' }));
    expect(onAsk).toHaveBeenCalledWith('Which hiring managers are slowest?');
  });

  it('shows the usage footer', () => {
    const { container } = renderAnswer(answerWith([]));
    // Segments are separate spans so none breaks across lines on a phone; the text still reads as one line.
    const footer = Array.from(container.querySelectorAll('p')).find((p) => p.textContent?.includes('tokens'));
    expect(footer?.textContent).toBe('gpt-5.2 · 13,094 tokens (9,100 cached) · ≈$0.004 · 4.1 s');
    expect(screen.getByText('4.1 s').className).toContain('whitespace-nowrap');
  });

  it('says why the model did not answer when that is news about this answer', () => {
    renderAnswer(
      answerWith([], { used_fallback: true, fallback_reason: 'The model gave no usable answer this time.' }),
    );
    expect(screen.getByText('Built-in answer.')).toBeTruthy();
    expect(screen.getByText(/The model gave no usable answer this time\./)).toBeTruthy();
  });

  it('does not repeat "AI is off" on every answer: the surface says it once', () => {
    renderAnswer(answerWith([], { used_fallback: true, fallback_reason: NO_KEY_REASON }));
    expect(screen.queryByText('Built-in answer.')).toBeNull();
    expect(screen.queryByText(new RegExp(NO_KEY_REASON.slice(0, 20)))).toBeNull();
  });

  it('says how many parts were dropped and lists the reasons on demand', () => {
    renderAnswer(
      answerWith([], {
        dropped: [
          { type: 'chart', reason: 'velocity.funnel is not in this page pack' },
          { type: 'table', reason: 'reqs.slowest resolved to no rows' },
        ],
      }),
    );
    expect(
      screen.getByText(
        '2 parts of the answer were left out because they pointed at data this page does not have.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/velocity.funnel is not in this page pack/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'What was left out' }));
    expect(screen.getByText(/velocity.funnel is not in this page pack/)).toBeTruthy();
    expect(screen.getByText(/reqs.slowest resolved to no rows/)).toBeTruthy();
  });

  it('renders nothing extra for an answer with no citations, questions or usage', () => {
    renderAnswer(answerWith([], { citations: [], suggested_questions: [], usage: null }));
    expect(screen.queryByText('Sources')).toBeNull();
    expect(screen.queryByText('Ask next')).toBeNull();
    expect(screen.queryByText(/tokens/)).toBeNull();
  });
});

describe('owner names and unformatted columns', () => {
  const ownerTable: ResolvedBlock = {
    type: 'table',
    title: 'Oldest P0 blocks',
    rows_key_path: 'actions.top_p0',
    columns: [
      { field: 'owner_label', label: 'Hiring manager' },
      { field: 'req_title', label: 'Requisition' },
      { field: 'due_in_days', label: 'Due in days' },
    ],
    rows: [{ owner_label: 'Manager 342', req_title: 'Staff Controls Engineer', due_in_days: -129 }],
  };

  it('shows the person behind a pack label when names are given', () => {
    render(
      <AnswerBlocks
        answer={answerWith([ownerTable], { headline: 'Manager 342 owes a decision' })}
        onOpenTab={jest.fn()}
        onCite={jest.fn()}
        onAsk={jest.fn()}
        ownerNames={new Map([['Manager 342', 'Jordan Lee']])}
      />,
    );
    expect(screen.getByText('Jordan Lee owes a decision')).toBeTruthy();
    expect(screen.getAllByText('Jordan Lee').length).toBeGreaterThan(0);
    expect(screen.queryByText('Manager 342')).toBeNull();
  });

  it('keeps the label when no names are given', () => {
    render(<AnswerBlocks answer={answerWith([ownerTable])} onOpenTab={jest.fn()} onCite={jest.fn()} onAsk={jest.fn()} />);
    expect(screen.getAllByText('Manager 342').length).toBeGreaterThan(0);
  });

  it('treats a column without a format as text unless every value is a number', () => {
    const [name, title, due] = ownerTable.type === 'table' ? ownerTable.columns : [];
    const rows = (ownerTable as Extract<ResolvedBlock, { type: 'table' }>).rows;
    expect(withInferredFormat(name, rows).format).toBe('text');
    expect(withInferredFormat(title, rows).format).toBe('text');
    expect(withInferredFormat(due, rows).format).toBeUndefined();
  });
});

describe('due dates', () => {
  it('reads a negative due-in as overdue and leaves future ones alone', () => {
    expect(formatMetricValue(-115, undefined, 'due_in_days')).toBe(`${formatMetricValue(115, undefined, 'due_in_days')} overdue`);
    expect(formatMetricValue(3, undefined, 'due_in_days')).not.toMatch(/overdue/);
    expect(formatMetricValue(-3, 'number', 'delta')).not.toMatch(/overdue/);
  });
});

// ── Every number opens its rows (docs/evidence-drill-down.md) ──────────

describe('AnswerBlocks evidence', () => {
  const request: EvidenceRequest = {
    title: 'Median time to fill',
    description: 'Hires in the window.',
    sections: [{ key: 'measured', label: 'Measured hires', dateHeader: 'Hired on', shape: 'people', rows: [] }],
  };

  /** Rows for the paths in `withRows`; every other path says why not. */
  function evidenceWith(withRows: string[], refuse?: string): AssistantEvidence {
    const resolve = (key: string): EvidenceResolution =>
      withRows.includes(key)
        ? { kind: 'rows', open: () => (refuse ? { kind: 'none', reason: refuse } : { kind: 'opened', request, count: 3 }) }
        : { kind: 'none', reason: `no rows for ${key}` };
    return { forValue: resolve, forRow: (rowsPath) => resolve(rowsPath) };
  }

  function renderWithEvidence(answer: AssistantAnswer, evidence?: AssistantEvidence) {
    return render(<AnswerBlocks answer={answer} onOpenTab={jest.fn()} onAsk={jest.fn()} evidence={evidence} />);
  }

  beforeEach(() => mockOpenEvidence.mockClear());

  it('opens the shared drawer with the rows when a metric tile is pressed', () => {
    renderWithEvidence(answerWith([metricsBlock]), evidenceWith(['kpis.median_ttf']));
    fireEvent.click(screen.getByRole('button', { name: /Median TTF, 42 days\. Show the rows behind this number/ }));
    expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
    expect(mockOpenEvidence).toHaveBeenCalledWith(request);
  });

  it('shows a number with no rows as plain text that says why', () => {
    renderWithEvidence(answerWith([metricsBlock]), evidenceWith(['kpis.median_ttf']));
    expect(screen.queryByRole('button', { name: /Cost per hire/ })).toBeNull();
    const reasonHolder = screen.getByText('$1,234');
    expect(reasonHolder.getAttribute('title')).toBe('no rows for kpis.cph');
    expect(reasonHolder.closest('[data-no-evidence]')?.getAttribute('data-no-evidence')).toBe('no rows for kpis.cph');
  });

  it('leaves every number plain, with a reason, when the surface gave no evidence', () => {
    renderWithEvidence(answerWith([metricsBlock]));
    expect(screen.queryByRole('button', { name: /Show the rows behind this number/ })).toBeNull();
    expect(screen.getByText('72%').getAttribute('title')).toMatch(/not available/);
  });

  it('says why when the rows no longer match the number it printed', () => {
    renderWithEvidence(answerWith([metricsBlock]), evidenceWith(['kpis.median_ttf'], 'The data changed after this answer was written.'));
    fireEvent.click(screen.getByRole('button', { name: /Median TTF/ }));
    expect(mockOpenEvidence).not.toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe('The data changed after this answer was written.');
  });

  it('opens a table row\'s people, and says why for a table with none', () => {
    const { unmount } = renderWithEvidence(answerWith([tableBlock]), evidenceWith(['reqs.slowest']));
    fireEvent.click(screen.getByText('Staff Engineer'));
    expect(mockOpenEvidence).toHaveBeenCalledWith(request);
    unmount();

    mockOpenEvidence.mockClear();
    renderWithEvidence(answerWith([tableBlock]), evidenceWith([]));
    fireEvent.click(screen.getByText('Staff Engineer'));
    expect(mockOpenEvidence).not.toHaveBeenCalled();
    expect(screen.getByText('no rows for reqs.slowest')).toBeTruthy();
  });

  it('opens a chart point from its reading-order entry, and explains a chart with no rows', () => {
    const { unmount } = renderWithEvidence(answerWith([funnelBlock]), evidenceWith(['velocity.funnel']));
    fireEvent.click(screen.getByRole('button', { name: /Screen: Candidates 100.*Show the rows behind this number/ }));
    expect(mockOpenEvidence).toHaveBeenCalledWith(request);
    unmount();

    renderWithEvidence(answerWith([funnelBlock]), evidenceWith([]));
    expect(screen.getByText('no rows for velocity.funnel')).toBeTruthy();
  });

  it('opens the same rows from the built-in answer that comes back when no model wrote one', () => {
    const fallback = answerWith([metricsBlock], { used_fallback: true, fallback_reason: NO_KEY_REASON });
    renderWithEvidence(fallback, evidenceWith(['kpis.accept_rate']));
    fireEvent.click(screen.getByRole('button', { name: /Accept rate, 72%/ }));
    expect(mockOpenEvidence).toHaveBeenCalledWith(request);
  });
});
