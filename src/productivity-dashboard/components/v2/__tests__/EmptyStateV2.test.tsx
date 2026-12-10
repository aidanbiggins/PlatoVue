import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { AlertTriangle, CheckCircle, OctagonAlert, Users } from 'lucide-react';
import { EmptyStateV2 } from '../EmptyStateV2';
import { Button } from '../../common';

/** The roundel is the icon's parent; the icon itself is aria-hidden. */
function roundelOf(container: HTMLElement): HTMLElement {
  const svg = container.querySelector('svg');
  expect(svg).not.toBeNull();
  return svg!.parentElement as HTMLElement;
}

describe('EmptyStateV2', () => {
  // --- Title ---
  test('renders the title as the off-ladder EmptyStateTitle heading', () => {
    render(<EmptyStateV2 title="No workload to analyze" />);
    const heading = screen.getByRole('heading', { name: 'No workload to analyze' });
    expect(heading.tagName).toBe('H3');
    expect(heading.className).toContain('text-lg');
    expect(heading.className).toContain('font-semibold');
    expect(heading.className).toContain('text-foreground');
  });

  // --- Description ---
  test('renders the description with the shared muted paragraph styling', () => {
    render(<EmptyStateV2 title="No data" description="Widen the date range." />);
    const p = screen.getByText('Widen the date range.');
    expect(p.tagName).toBe('P');
    expect(p.className).toContain('text-sm');
    expect(p.className).toContain('text-muted-foreground');
    expect(p.className).toContain('max-w-md');
    expect(p.className).toContain('mx-auto');
  });

  test('omits the paragraph entirely when there is no description', () => {
    const { container } = render(<EmptyStateV2 title="No data" />);
    expect(container.querySelectorAll('p')).toHaveLength(0);
  });

  // --- Icon ---
  test('carries its tone\'s own icon when none is passed, so the tone always shows', () => {
    const { container } = render(<EmptyStateV2 title="No data" />);
    expect(container.querySelector('svg')?.getAttribute('class')).toContain('lucide-inbox');
    const { container: warn } = render(<EmptyStateV2 tone="warning" title="Partial data" />);
    expect(warn.querySelector('svg')?.getAttribute('class')).toContain('text-warning');
  });

  test('takes the label rung inside a card, never louder than the card title', () => {
    render(<EmptyStateV2 size="sm" title="Nothing yet" />);
    const heading = screen.getByRole('heading', { name: 'Nothing yet' });
    expect(heading.className).toContain('text-sm');
    expect(heading.className).not.toContain('text-lg');
  });

  test('puts a neutral icon in a muted roundel and hides it from screen readers', () => {
    const { container } = render(<EmptyStateV2 icon={Users} title="No recruiters" />);
    const roundel = roundelOf(container);
    expect(roundel.className).toContain('rounded-full');
    expect(roundel.className).toContain('size-12');
    expect(roundel.className).toContain('bg-muted/60');
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('class')).toContain('text-muted-foreground');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
  });

  // --- Tone ---
  test('tone="success" tints the roundel and the icon', () => {
    const { container } = render(
      <EmptyStateV2 icon={CheckCircle} tone="success" title="Team is balanced" />
    );
    const roundel = roundelOf(container);
    expect(roundel.className).toContain('bg-success/10');
    expect(roundel.className).not.toContain('bg-muted/40');
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('class')).toContain('text-success');
  });

  test('tone="warning" tints the roundel and the icon with the warning token', () => {
    const { container } = render(
      <EmptyStateV2 icon={AlertTriangle} tone="warning" title="Team over capacity" />
    );
    const roundel = roundelOf(container);
    expect(roundel.className).toContain('bg-warning/10');
    expect(roundel.className).not.toContain('bg-muted/40');
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('class')).toContain('text-warning');
  });

  test('tone="danger" tints the roundel and the icon with the destructive token', () => {
    const { container } = render(
      <EmptyStateV2 icon={OctagonAlert} tone="danger" title="Cannot run scenario" />
    );
    const roundel = roundelOf(container);
    expect(roundel.className).toContain('bg-destructive/10');
    expect(roundel.className).not.toContain('bg-muted/40');
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('class')).toContain('text-destructive');
  });

  test('every tone keeps the roundel shape, the size and the aria-hidden icon', () => {
    (['neutral', 'success', 'warning', 'danger'] as const).forEach((tone) => {
      const { container, unmount } = render(
        <EmptyStateV2 icon={Users} tone={tone} title="No data" />
      );
      const roundel = roundelOf(container);
      expect(roundel.className).toContain('rounded-full');
      expect(roundel.className).toContain('size-12');
      expect(container.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true');
      unmount();
    });
  });

  test('a tone tints only the roundel — the title and description stay neutral', () => {
    render(
      <EmptyStateV2
        icon={AlertTriangle}
        tone="warning"
        title="Team over capacity"
        description="Every recruiter is overloaded."
      />
    );
    expect(
      screen.getByRole('heading', { name: 'Team over capacity' }).className
    ).toContain('text-foreground');
    expect(screen.getByText('Every recruiter is overloaded.').className).toContain(
      'text-muted-foreground'
    );
  });

  // --- Size ---
  test('md is the default: py-12 block, size-12 roundel', () => {
    const { container } = render(<EmptyStateV2 icon={Users} title="No data" />);
    expect((container.firstChild as HTMLElement).className).toContain('py-12');
    expect(roundelOf(container).className).toContain('size-12');
  });

  test('sm tightens the padding and the roundel for cards and drawers', () => {
    const { container } = render(<EmptyStateV2 icon={Users} size="sm" title="No data" />);
    const root = container.firstChild as HTMLElement;
    expect(root.className).toContain('py-8');
    expect(root.className).not.toContain('py-12');
    expect(roundelOf(container).className).toContain('size-10');
  });

  // --- Layout ---
  test('centres the column', () => {
    const { container } = render(<EmptyStateV2 title="No data" />);
    const root = container.firstChild as HTMLElement;
    expect(root.className).toContain('flex');
    expect(root.className).toContain('flex-col');
    expect(root.className).toContain('items-center');
    expect(root.className).toContain('text-center');
  });

  test('className is merged and wins over the default padding', () => {
    const { container } = render(<EmptyStateV2 title="No data" className="py-0 mt-2" />);
    const root = container.firstChild as HTMLElement;
    expect(root.className).toContain('py-0');
    expect(root.className).toContain('mt-2');
    expect(root.className).not.toContain('py-12');
  });

  // --- Actions ---
  test('renders actions in a centred wrapping row and keeps their handlers', () => {
    const onClick = jest.fn();
    const { container } = render(
      <EmptyStateV2
        title="No planning sessions recorded yet"
        actions={<Button onClick={onClick}>Open Capacity Planning</Button>}
      />
    );
    const row = container.querySelector('.flex.flex-wrap') as HTMLElement;
    expect(row).not.toBeNull();
    expect(row.className).toContain('justify-center');
    expect(row.className).toContain('gap-2');
    fireEvent.click(screen.getByRole('button', { name: 'Open Capacity Planning' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test('renders no action row when there are no actions', () => {
    const { container } = render(<EmptyStateV2 title="No data" />);
    expect(container.querySelector('.flex.flex-wrap')).toBeNull();
  });

  // --- Accessibility ---
  test('passes role through so a result announcement can use role="status"', () => {
    render(<EmptyStateV2 role="status" title="No requisitions match this view" />);
    const status = screen.getByRole('status');
    expect(status.textContent).toContain('No requisitions match this view');
  });

  test('has no role by default', () => {
    const { container } = render(<EmptyStateV2 title="No data" />);
    expect((container.firstChild as HTMLElement).getAttribute('role')).toBeNull();
  });

  // --- Tokens ---
  test('uses only V2 tokens — no forbidden legacy classes', () => {
    const { container } = render(
      <EmptyStateV2 icon={Users} title="No data" description="Nothing here." />
    );
    const html = container.innerHTML;
    ['bg-bg-surface', 'border-glass-border', 'text-bg-base', 'bg-accent-hover', 'accent-primary'].forEach(
      (token) => expect(html).not.toContain(token)
    );
  });
});
