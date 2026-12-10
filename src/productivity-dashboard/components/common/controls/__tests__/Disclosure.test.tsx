// Disclosure — the shared expand/collapse block that replaces native
// `<details>`. The assertions here are the contract the V2 screens migrate
// onto: a real button with `aria-expanded`, a panel wired by `aria-controls`
// and named by the summary, and a controlled mode that never moves on its own.

import React, { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

import { Disclosure } from '../index';

it('starts closed, opens on click and closes again', () => {
  render(
    <Disclosure summary="How this is counted">
      <p>Counted from offer events.</p>
    </Disclosure>,
  );

  const button = screen.getByRole('button', { name: 'How this is counted' });
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByText('Counted from offer events.')).toBeNull();

  fireEvent.click(button);
  expect(button.getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText('Counted from offer events.')).not.toBeNull();

  fireEvent.click(button);
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByText('Counted from offer events.')).toBeNull();
});

it('points aria-controls at the panel and names the panel with the summary', () => {
  render(
    <Disclosure summary="Method" defaultOpen>
      <p>Body</p>
    </Disclosure>,
  );

  const button = screen.getByRole('button', { name: 'Method' });
  const panel = screen.getByRole('region', { name: 'Method' });
  expect(button.getAttribute('aria-controls')).toBe(panel.id);
  expect(panel.getAttribute('aria-labelledby')).toBe(button.id);
  expect(panel.id).not.toBe('');
});

it('opens on mount with defaultOpen', () => {
  render(
    <Disclosure summary="Caveats" defaultOpen>
      <p>Two reqs have no opened date.</p>
    </Disclosure>,
  );
  expect(screen.getByRole('button', { name: 'Caveats' }).getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText('Two reqs have no opened date.')).not.toBeNull();
});

it('stays where the owner puts it in controlled mode', () => {
  const onOpenChange = jest.fn();
  const { rerender } = render(
    <Disclosure summary="Show your work" open={false} onOpenChange={onOpenChange}>
      <p>Work</p>
    </Disclosure>,
  );

  const button = screen.getByRole('button', { name: 'Show your work' });
  fireEvent.click(button);
  // The owner did not re-render it open, so it did not open itself.
  expect(onOpenChange).toHaveBeenCalledWith(true);
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByText('Work')).toBeNull();

  rerender(
    <Disclosure summary="Show your work" open onOpenChange={onOpenChange}>
      <p>Work</p>
    </Disclosure>,
  );
  expect(screen.getByRole('button', { name: 'Show your work' }).getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByText('Work')).not.toBeNull();
});

it('drives a controlled owner that follows onOpenChange', () => {
  function Owner() {
    const [open, setOpen] = useState(false);
    return (
      <Disclosure summary="Notes" open={open} onOpenChange={setOpen}>
        <p>Note body</p>
      </Disclosure>
    );
  }
  render(<Owner />);
  fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
  expect(screen.getByText('Note body')).not.toBeNull();
});

it('keeps a 44px target, a focus ring and token colours in both variants', () => {
  const { rerender } = render(<Disclosure summary="Bordered"><p>a</p></Disclosure>);
  let button = screen.getByRole('button', { name: 'Bordered' });
  expect(button.className).toContain('min-h-11');
  expect(button.className).toContain('focus-visible:ring-2');
  expect(button.className).toContain('focus-visible:ring-ring');
  expect(button.closest('div')!.className).toContain('border-border');

  rerender(<Disclosure summary="Footnote" variant="inline" size="sm"><p>a</p></Disclosure>);
  button = screen.getByRole('button', { name: 'Footnote' });
  // Compact from md up, but still a 44px target on a phone.
  expect(button.className).toContain('min-h-[44px]');
  expect(button.className).toContain('md:min-h-9');
  expect(button.className).toContain('text-xs');
  expect(button.parentElement!.className).not.toContain('border-border');
  expect(button.className).not.toMatch(/\b(bg|text|border)-(white|black|gray|slate|red|amber|violet|cyan)[-/\s]/);
});

it('rotates the chevron only when open', () => {
  const { container, rerender } = render(<Disclosure summary="Chevron"><p>a</p></Disclosure>);
  const chevron = () => container.querySelector('svg')!;
  expect(chevron().getAttribute('class')).toContain('transition-transform');
  expect(chevron().getAttribute('class')).not.toContain('rotate-90');

  rerender(<Disclosure summary="Chevron" open><p>a</p></Disclosure>);
  expect(chevron().getAttribute('class')).toContain('rotate-90');
});

it('keeps a form mounted while folded when asked, so its unsaved edits survive', () => {
  render(
    <Disclosure summary="Columns" keepMounted>
      <input aria-label="Column name" defaultValue="" />
    </Disclosure>,
  );
  const button = screen.getByRole('button', { name: 'Columns' });
  fireEvent.click(button);
  fireEvent.change(screen.getByLabelText('Column name'), { target: { value: 'Onsite' } });
  fireEvent.click(button);
  // Folded: hidden from view and from the accessibility tree, but still there.
  expect(screen.queryByRole('textbox', { name: 'Column name' })).toBeNull();
  fireEvent.click(button);
  expect((screen.getByLabelText('Column name') as HTMLInputElement).value).toBe('Onsite');
});
