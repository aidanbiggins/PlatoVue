/**
 * The prose renderer: what the deterministic intents and the model write must
 * read as an answer on a phone, not as markdown source. Lists keep their
 * numbers and their nesting, emphasis is emphasis, canonical stage ids read as
 * stage names, a stray pipe table reads as lines, and a citation is a control
 * a thumb can hit.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AnswerMarkdown, parseAnswerMarkdown } from '../AnswerMarkdown';

function renderMarkdown(text: string) {
  const onCite = jest.fn();
  const result = render(<AnswerMarkdown text={text} onCite={onCite} />);
  return { ...result, onCite };
}

// The stalled-reqs intent's shape, as it reached the screen raw.
const STALLED = [
  '### Top Stalled/Zombie Reqs',
  '',
  '1. **Staff Engineer** - 88 days open [3]',
  '   - Recruiter 38 · 10 candidates',
  '   - _Stale pipeline_',
  '2. **Designer** - 61 days open [4]',
  '   - Recruiter 12 · 4 candidates',
  '   - _No HM feedback_',
].join('\n');

describe('AnswerMarkdown', () => {
  it('keeps a ranked list numbered, with each item\'s details nested under it', () => {
    const { container } = renderMarkdown(STALLED);
    const ordered = container.querySelector('ol');
    expect(ordered).not.toBeNull();
    expect(ordered?.className).toContain('list-decimal');
    const items = Array.from(ordered?.children ?? []);
    expect(items).toHaveLength(2);
    // The sub-items are a list inside the first item, not loose "- " lines.
    const nested = items[0].querySelector('ul');
    expect(nested?.children).toHaveLength(2);
    expect(nested?.textContent).toContain('Recruiter 38 · 10 candidates');
    expect(container.textContent).not.toMatch(/(^|\n)\s*- /);
  });

  it('renders _underscores_ as emphasis, and leaves a snake_case word alone', () => {
    const { container } = renderMarkdown('- _Stale pipeline_\n\nThe key is avg_days_to_hire here.');
    expect(container.querySelector('em')?.textContent).toBe('Stale pipeline');
    expect(container.textContent).toContain('avg_days_to_hire');
    expect(container.textContent).not.toContain('_Stale');
  });

  it('continues a numbered list from the number it was given', () => {
    const { container } = renderMarkdown('3. Third\n4. Fourth');
    expect(container.querySelector('ol')?.getAttribute('start')).toBe('3');
  });

  it('reads an indented plain line as the item\'s second line', () => {
    const { container } = renderMarkdown('- **Submit feedback** - Manager 3 [1]\n  _Staff Engineer_');
    const item = container.querySelector('li');
    expect(item?.querySelector('em')?.textContent).toBe('Staff Engineer');
  });

  it('shows a canonical stage id as the stage name', () => {
    renderMarkdown('**Bottleneck stage:** OFFER [2]\n\nMost time is lost at HM_SCREEN.');
    expect(screen.getByText(/Most time is lost at HM screen\./)).toBeTruthy();
    expect(screen.queryByText(/HM_SCREEN/)).toBeNull();
    expect(screen.getByText('Offer', { exact: false })).toBeTruthy();
  });

  it('never prints a run of pipes: a pipe table that reaches prose reads as lines', () => {
    const { container } = renderMarkdown('| Stage | Candidates |\n|-------|-----------|\n| APPLIED | 500 |\n| HM_SCREEN | 300 |');
    expect(container.textContent).not.toContain('|');
    expect(container.textContent).toContain('Stage · Candidates');
    expect(container.textContent).toContain('HM screen · 300');
  });

  it('makes a citation a 44px control with a 12px label, and reports which one was opened', () => {
    const { onCite } = renderMarkdown('Accept rate is **down** 6 points [1][2].');
    const marker = screen.getByRole('button', { name: 'Open source [2]' });
    expect(marker.className).toContain('min-h-[44px]');
    expect(marker.className).toContain('min-w-[44px]');
    // Pulled back into the line so the paragraph's spacing does not change.
    expect(marker.className).toContain('-my-3');
    expect(marker.querySelector('span')?.className).toContain('text-xs');
    expect(marker.textContent).toBe('2');
    fireEvent.click(marker);
    expect(onCite).toHaveBeenCalledWith('[2]');
  });

  it('parses headings, paragraphs and lists into their own nodes', () => {
    const nodes = parseAnswerMarkdown('## Title\nBody line.\n\n- one\n- two');
    expect(nodes.map((node) => node.kind)).toEqual(['h2', 'p', 'gap', 'list']);
  });
});
