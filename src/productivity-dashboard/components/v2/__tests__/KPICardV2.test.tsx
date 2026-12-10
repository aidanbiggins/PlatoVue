import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { KPICardV2, KPI_ACTIVE_STYLE } from '../KPICardV2';

describe('KPICardV2', () => {
  // --- Label ---
  test('renders the label in sentence case, muted, never uppercased', () => {
    render(<KPICardV2 label="Open reqs" value={42} />);
    const label = screen.getByText('Open reqs');
    expect(label.className).toContain('text-sm');
    expect(label.className).toContain('font-medium');
    expect(label.className).not.toContain('uppercase');
    expect(label.className).toContain('text-muted-foreground');
  });

  // --- Fits its grid track ---
  test('the card can shrink to its grid track instead of pushing out of it', () => {
    const { container, rerender } = render(<KPICardV2 label="Offer accept rate" value="72%" />);
    expect((container.querySelector('[data-kpi-card]') as HTMLElement).className).toContain('min-w-0');
    rerender(<KPICardV2 label="Offer accept rate" value="72%" onClick={() => {}} />);
    expect((container.querySelector('[data-kpi-card]') as HTMLElement).className).toContain('min-w-0');
  });

  // --- Value ---
  test('renders the value large, semibold, in the sans face', () => {
    render(<KPICardV2 label="Hires" value={15} />);
    const value = screen.getByText('15');
    expect(value.className).toContain('text-3xl');
    expect(value.className).not.toContain('text-2xl');
    expect(value.className).not.toContain('font-mono');
    expect(value.className).toContain('font-semibold');
    expect(value.className).toContain('tabular-nums');
    expect(value.className).toContain('tracking-tight');
    expect(value.className).toContain('text-foreground');
  });

  test('dims value to text-muted-foreground when value is the unknown marker', () => {
    render(<KPICardV2 label="TTF" value="—" />);
    const value = screen.getByText('—');
    expect(value.className).toContain('text-muted-foreground');
    expect(value.className).not.toContain('text-foreground');
  });

  test('still dims the legacy -- unknown marker', () => {
    render(<KPICardV2 label="TTF" value="--" />);
    const value = screen.getByText('--');
    expect(value.className).toContain('text-muted-foreground');
    expect(value.className).not.toContain('text-foreground');
  });

  // --- Status stripe ---
  // Colour is meaning: only a status (good, warning, bad) earns the stripe.
  const stripeOf = (container: HTMLElement) => container.querySelector('[data-kpi-status]');

  test('draws no stripe on a tile without a status', () => {
    const { container } = render(<KPICardV2 label="Test" value={1} />);
    expect(stripeOf(container)).toBeNull();
    expect((container.firstChild as HTMLElement).style.borderLeftWidth).toBe('');
  });

  test('draws the stripe only for a status accent', () => {
    for (const accent of ['success', 'warning', 'destructive'] as const) {
      const { container } = render(<KPICardV2 label="Test" value={1} accent={accent} />);
      expect(stripeOf(container)?.getAttribute('data-kpi-status')).toBe(accent);
    }
    for (const accent of ['info', 'muted', 'primary'] as const) {
      const { container } = render(<KPICardV2 label="Test" value={1} accent={accent} />);
      expect(stripeOf(container)).toBeNull();
    }
  });

  test('steps a name-like value down a size so it does not wrap at 30px', () => {
    render(<KPICardV2 label="Top hiring source" value="Applied (Career Site)" />);
    const value = screen.getByText('Applied (Career Site)');
    expect(value.className).toContain('text-xl');
    expect(value.className).toContain('break-words');
    render(<KPICardV2 label="Hires" value="1,050" />);
    expect(screen.getByText('1,050').className).toContain('text-3xl');
  });

  test('draws no status stripe on an unknown value', () => {
    const { container } = render(<KPICardV2 label="Avg time tax" value="—" accent="destructive" />);
    expect(stripeOf(container)).toBeNull();
  });

  // --- Status backward compat ---
  test('maps the legacy status prop onto the stripe', () => {
    const expected = { good: 'success', warn: 'warning', bad: 'destructive', neutral: null } as const;
    for (const status of ['good', 'warn', 'bad', 'neutral'] as const) {
      const { container } = render(<KPICardV2 label="Test" value={1} status={status} />);
      expect(stripeOf(container)?.getAttribute('data-kpi-status') ?? null).toBe(expected[status]);
    }
  });

  test('sets the value in the sans face with tabular figures, and the trend as a pill', () => {
    render(<KPICardV2 label="Hires" value={107} priorValue={28} priorLabel="prior qtr" trend="up" />);
    const value = screen.getByText('107');
    expect(value.className).toContain('tabular-nums');
    expect(value.className).not.toContain('font-mono');
    expect(screen.getByText('vs 28').className).toContain('rounded-full');
    expect(screen.getByText('prior qtr')).toBeTruthy();
  });

  // --- Container semantics ---
  test('exposes a native button when onClick is provided', () => {
    const onClick = jest.fn();
    render(<KPICardV2 label="Clickable" value={5} onClick={onClick} />);
    const control = screen.getByRole('button', { name: 'Clickable: 5' });
    expect(control.tagName).toBe('BUTTON');
    expect(control.tabIndex).toBe(0);
  });

  test('keeps help outside the primary action', () => {
    const onClick = jest.fn();
    render(<KPICardV2 label="Keyboard" value={5} helpText="Explanation" onClick={onClick} />);
    const control = screen.getByRole('button', { name: 'Keyboard: 5' });
    expect(control.contains(screen.getByRole('button', { name: 'More info about Keyboard' }))).toBe(false);
    expect(control.getAttribute('type')).toBe('button');
  });

  test('the help affordance is a real button with an accessible name', () => {
    render(<KPICardV2 label="Open Reqs" value={5} helpText="Reqs currently open" />);
    const help = screen.getByRole('button', { name: 'More info about Open Reqs' });
    expect(help.tagName).toBe('BUTTON');
    expect(help.className).toContain('min-h-[44px]');
  });

  test('clicking the help affordance does not activate the card', () => {
    const onClick = jest.fn();
    render(<KPICardV2 label="Open Reqs" value={5} helpText="Reqs currently open" onClick={onClick} />);
    fireEvent.click(screen.getByRole('button', { name: 'More info about Open Reqs' }));
    expect(onClick).not.toHaveBeenCalled();
  });

  test('renders as div when onClick is not provided', () => {
    const { container } = render(<KPICardV2 label="Static" value={5} />);
    const el = container.firstChild as HTMLElement;
    expect(el.tagName).toBe('DIV');
  });

  test('calls onClick when the card is clicked', () => {
    const onClick = jest.fn();
    render(<KPICardV2 label="Click Me" value={5} onClick={onClick} />);
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  // --- Prior period comparison ---
  test('shows prior period comparison row', () => {
    render(
      <KPICardV2
        label="Hires"
        value={12}
        priorValue={10}
        priorLabel="last quarter"
        trend="up"
      />
    );
    expect(screen.getByText(/vs 10/)).toBeTruthy();
    expect(screen.getByText('last quarter')).toBeTruthy();
  });

  test('defaults priorLabel to "prior period"', () => {
    render(<KPICardV2 label="Hires" value={12} priorValue={10} />);
    expect(screen.getByText('prior period')).toBeTruthy();
  });

  // --- Trend ---
  test('shows trend row with success color for up trend', () => {
    const { container } = render(
      <KPICardV2 label="Hires" value={12} priorValue={10} trend="up" />
    );
    const trendRow = container.querySelector('.text-success');
    expect(trendRow).toBeTruthy();
  });

  test('shows trend row with destructive color for down trend', () => {
    const { container } = render(
      <KPICardV2 label="Hires" value={8} priorValue={10} trend="down" />
    );
    const trendRow = container.querySelector('.text-destructive');
    expect(trendRow).toBeTruthy();
  });

  // --- Legacy change display ---
  test('shows legacy change as percentage when priorValue absent', () => {
    render(<KPICardV2 label="TTF" value="32d" change={-5} trend="down" status="good" />);
    expect(screen.getByText('-5%')).toBeTruthy();
  });

  test('does not show legacy change when priorValue is present', () => {
    render(
      <KPICardV2 label="TTF" value="32d" change={-5} priorValue="34d" trend="down" />
    );
    expect(screen.getByText(/vs 34d/)).toBeTruthy();
    expect(screen.queryByText('-5%')).toBeNull();
  });

  // --- lowConfidence ---
  test('shows caveat row when lowConfidence is true', () => {
    const { container } = render(
      <KPICardV2 label="Sparse" value="—" lowConfidence />
    );
    const caveat = container.querySelector('[data-low-confidence-caveat]');
    expect(caveat).toBeTruthy();
  });

  test('shows generic fallback text when lowConfidence is true but no reason is provided', () => {
    render(<KPICardV2 label="Sparse" value="—" lowConfidence />);
    expect(screen.getByText(/Low confidence — data incomplete/i)).toBeTruthy();
  });

  test('shows the specific humanized reason when lowConfidenceReason is provided', () => {
    render(
      <KPICardV2
        label="TTF"
        value="42d"
        lowConfidence
        lowConfidenceReason="Only 30% of reqs have an open date"
      />
    );
    expect(screen.getByText('Only 30% of reqs have an open date')).toBeTruthy();
  });

  test('does not show caveat row when lowConfidence is false', () => {
    const { container } = render(<KPICardV2 label="Solid" value={42} />);
    expect(container.querySelector('[data-low-confidence-caveat]')).toBeNull();
  });

  test('ignores lowConfidenceReason when lowConfidence is false (no orphan caveat)', () => {
    render(
      <KPICardV2
        label="Solid"
        value={42}
        lowConfidenceReason="This should not appear"
      />
    );
    expect(screen.queryByText('This should not appear')).toBeNull();
  });

  // --- contextTotal ---
  test('shows context total line', () => {
    render(<KPICardV2 label="Active" value={15} contextTotal={50} />);
    expect(screen.getByText(/of 50 total/)).toBeTruthy();
  });

  test('formats a large context total with separators', () => {
    render(<KPICardV2 label="Active" value={15} contextTotal={198340} />);
    expect(screen.getByText(`of ${(198340).toLocaleString()} total`)).toBeTruthy();
  });

  // --- Single-tile contract ---
  // Other screens replace hand-rolled tiles with this component, so the
  // container contract has to hold: one surface, one padding, colour
  // transitions only, and a real focus ring once it is clickable.

  test('transitions colours only — never transition-all', () => {
    const { container } = render(<KPICardV2 label="Test" value={1} />);
    const el = container.firstChild as HTMLElement;
    expect(el.className).toContain('transition-colors');
    expect(el.className).not.toContain('transition-all');
  });

  test('a clickable tile has a focus-visible ring and a 44px floor', () => {
    const { container } = render(
      <KPICardV2 label="Clickable" value={5} onClick={() => {}} />
    );
    const control = screen.getByRole('button', { name: 'Clickable: 5' });
    expect(control.className).toContain('focus-visible:ring-2');
    expect(control.className).toContain('focus-visible:ring-ring');
    expect(control.className).toContain('outline-none');
    expect((container.firstChild as HTMLElement).className).toContain('min-h-[44px]');
  });

  test('a static tile is not focusable and carries no focus ring', () => {
    const { container } = render(<KPICardV2 label="Static" value={5} />);
    const el = container.firstChild as HTMLElement;
    expect(el.className).not.toContain('focus-visible:ring-2');
    expect(el.hasAttribute('tabindex')).toBe(false);
  });

  test('the help affordance is always visible, not hover-only', () => {
    render(<KPICardV2 label="TTF" value="32d" helpText="Time to fill" />);
    const help = screen.getByLabelText('More info about TTF');
    expect(help.className).not.toContain('opacity-0');
    expect(help.className).toContain('focus-visible:ring-2');
  });

  // --- isActive ---
  // The selected state is inline: .glass-panel sets its background, border
  // and shadow after Tailwind's utilities, so a ring or tint class never showed.
  test('marks the active tile with an accent border, ring and tint that glass-panel cannot override', () => {
    const { container } = render(
      <KPICardV2 label="Selected" value={1} isActive onClick={() => {}} />
    );
    const el = container.firstChild as HTMLElement;
    expect(el.getAttribute('data-active')).toBe('true');
    // jsdom drops var() colours from inline styles, so the values are read
    // from the style the tile applies rather than from the element.
    expect(KPI_ACTIVE_STYLE.borderColor).toBe('hsl(var(--accent))');
    expect(String(KPI_ACTIVE_STYLE.boxShadow)).toContain('inset 0 0 0 1px hsl(var(--accent))');
    expect(KPI_ACTIVE_STYLE.backgroundColor).toBe('hsl(var(--accent) / 0.08)');
    expect(screen.getByRole('button', { name: 'Selected: 1' }).getAttribute('aria-pressed')).toBe('true');
  });

  test('does not mark a tile that is not active', () => {
    const { container } = render(
      <KPICardV2 label="Normal" value={1} onClick={() => {}} />
    );
    const el = container.firstChild as HTMLElement;
    expect(el.hasAttribute('data-active')).toBe(false);
    expect(el.getAttribute('style')).toBeNull();
  });

  // --- glass-panel ---
  test('uses glass-panel class with p-4', () => {
    const { container } = render(<KPICardV2 label="Test" value={1} />);
    const el = container.firstChild as HTMLElement;
    expect(el.className).toContain('glass-panel');
    expect(el.className).toContain('p-4');
  });

  // --- Subtitle ---
  // The subtitle is usually the explanation of the number ("43 hires total
  // (latest Mar 2026)" on an empty window). A comparison row must never
  // swallow it, or the card reads `0` with no reason.
  test('renders subtitle', () => {
    render(<KPICardV2 label="TTF" value="32d" subtitle="median time to fill" />);
    expect(screen.getByText('median time to fill')).toBeTruthy();
  });

  test('renders subtitle alongside a prior-period comparison', () => {
    render(
      <KPICardV2
        label="Hires"
        value={0}
        subtitle="43 hires total (latest Mar 2026)"
        priorValue={5}
        priorLabel="prior 90 days"
      />
    );
    expect(screen.getByText('43 hires total (latest Mar 2026)')).toBeTruthy();
    expect(screen.getByText(/vs 5/)).toBeTruthy();
  });

  test('renders subtitle alongside the legacy change row', () => {
    render(
      <KPICardV2
        label="Hires"
        value={0}
        subtitle="43 hires total (latest Mar 2026)"
        change={-12}
        trend="down"
      />
    );
    expect(screen.getByText('43 hires total (latest Mar 2026)')).toBeTruthy();
    expect(screen.getByText('-12%')).toBeTruthy();
  });

  test('stacks value, then the comparison row, then the subtitle', () => {
    const { container } = render(
      <KPICardV2
        label="Hires"
        value={0}
        subtitle="43 hires total (latest Mar 2026)"
        priorValue={5}
        priorLabel="prior 90 days"
      />
    );
    const text = Array.from(container.querySelectorAll('div'))
      .map((el) => el.textContent || '')
      .join('|');
    const value = container.querySelector('.text-3xl') as HTMLElement;
    const subtitle = screen.getByText('43 hires total (latest Mar 2026)');
    const prior = screen.getByText('prior 90 days').parentElement as HTMLElement;
    expect(text).toContain('43 hires total');
    // documentPosition: value before prior, prior before subtitle
    expect(value.compareDocumentPosition(prior) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(prior.compareDocumentPosition(subtitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // --- helpText ---
  test('renders help icon when helpText is provided', () => {
    render(<KPICardV2 label="TTF" value="32d" helpText="Time to fill explanation" />);
    expect(screen.getByLabelText('More info about TTF')).toBeTruthy();
  });

  // --- Lines ---
  test('renders each line part as its own button, beside the tile button, not inside it', () => {
    const onTile = jest.fn();
    const onHeld = jest.fn();
    const onBooked = jest.fn();
    render(
      <KPICardV2
        label="Screens"
        value={412}
        onClick={onTile}
        lines={[{
          key: 'this-week',
          label: 'This week:',
          parts: [
            { text: '24 held', onClick: onHeld, ariaLabel: 'This week, 24 screens held' },
            { text: '37 booked', onClick: onBooked, ariaLabel: 'This week, 37 screens booked' },
            { text: 'goal 88', noEvidence: 'Entered by an admin, not counted from records' },
          ],
        }]}
      />
    );
    const held = screen.getByRole('button', { name: 'This week, 24 screens held' });
    const tile = screen.getByRole('button', { name: 'Screens: 412' });
    expect(tile.contains(held)).toBe(false);
    expect(held.className).toContain('min-h-[44px]');
    fireEvent.click(held);
    expect(onHeld).toHaveBeenCalledTimes(1);
    expect(onTile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'This week, 37 screens booked' }));
    expect(onBooked).toHaveBeenCalledTimes(1);
    // A goal opens nothing and says why.
    const goal = screen.getByText('goal 88');
    expect(goal.tagName).toBe('SPAN');
    expect(goal.getAttribute('title')).toBe('Entered by an admin, not counted from records');
    expect(screen.getByText('This week:')).toBeTruthy();
  });

  test('renders no lines block without lines', () => {
    const { container } = render(<KPICardV2 label="Hires" value={3} />);
    expect(container.querySelector('[data-kpi-lines]')).toBeNull();
  });

  // --- Trend: the arrow is direction, the colour is good or bad ---
  test('a rising lower-is-better number shows an up arrow in the bad colour', () => {
    const { container } = render(<KPICardV2 label="Median time to fill (TTF)" value="50d" priorValue="42d" trend="up" lowerIsBetter />);
    const pill = screen.getByText(/vs 42d/);
    expect(pill.className).toContain('text-destructive');
    expect(container.querySelector('.lucide-trending-up')).not.toBeNull();
  });

  test('a falling lower-is-better number shows a down arrow in the good colour', () => {
    const { container } = render(<KPICardV2 label="Median time to fill (TTF)" value="38d" priorValue="42d" trend="down" lowerIsBetter />);
    expect(screen.getByText(/vs 42d/).className).toContain('text-success');
    expect(container.querySelector('.lucide-trending-down')).not.toBeNull();
  });

  test('without lowerIsBetter, up stays good', () => {
    render(<KPICardV2 label="Hires" value={12} priorValue={10} trend="up" />);
    expect(screen.getByText(/vs 10/).className).toContain('text-success');
  });

  test('a clickable tile tells a screen reader it opens its rows, and keeps the kit focus ring', () => {
    render(<KPICardV2 label="Hires" value={69} onClick={() => {}} />);
    const button = screen.getByRole('button', { name: 'Hires: 69' });
    const description = document.getElementById(button.getAttribute('aria-describedby')!);
    expect(description?.textContent).toBe('Opens the rows behind this number');
    expect(button.className).toContain('focus-visible:ring-ring/50');
  });
});
