/**
 * Notice — the one status / success / warning / error row.
 *
 * The contract worth locking is the announcement, not the paint: a danger
 * notice must reach assistive tech as an `alert`, everything else as a
 * `status`, a standing explanation must not announce at all, and the tone must
 * tint only the icon and the left accent so colour keeps encoding meaning.
 *
 * jest-dom is not installed here, so these use plain matchers.
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { Bell } from 'lucide-react';

import { Notice } from '../index';

describe('role defaults per tone', () => {
  it('announces neutral, success and warning notices as status', () => {
    const { unmount } = render(<Notice>Held steady for comparison.</Notice>);
    expect(screen.getByRole('status').textContent).toContain('Held steady for comparison.');
    unmount();
    render(<Notice tone="success">Version 2 published.</Notice>);
    expect(screen.getByRole('status').textContent).toContain('Version 2 published.');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('announces a danger notice as an alert', () => {
    render(<Notice tone="danger">Save was not confirmed.</Notice>);
    expect(screen.getByRole('alert').textContent).toContain('Save was not confirmed.');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('announces a warning notice as status', () => {
    render(<Notice tone="warning">This link belongs to a different workspace.</Notice>);
    expect(screen.getByRole('status')).not.toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('role override', () => {
  it('lets a warning escalate to alert', () => {
    render(<Notice tone="warning" role="alert">Ask its sender for a new link.</Notice>);
    expect(screen.getByRole('alert').textContent).toContain('Ask its sender for a new link.');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('lets a danger row de-escalate to status', () => {
    render(<Notice tone="danger" role="status">Retry the download.</Notice>);
    expect(screen.getByRole('status').textContent).toContain('Retry the download.');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('leaves a standing explanation out of every live region with role="none"', () => {
    render(<Notice role="none">These are stage-entry targets, not candidates.</Notice>);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('These are stage-entry targets, not candidates.')).not.toBeNull();
  });
});

describe('title, message and action', () => {
  it('renders a title above the message', () => {
    render(<Notice tone="warning" title="No feasible pipeline target">At least one observed pass rate is zero.</Notice>);
    const title = screen.getByText('No feasible pipeline target');
    expect(title.tagName).toBe('P');
    expect(title.className).toContain('font-medium');
    expect(title.className).toContain('text-foreground');
    expect(screen.getByText('At least one observed pass rate is zero.')).not.toBeNull();
  });

  it('renders the action inside the row, after the message', () => {
    render(
      <Notice action={<button type="button" aria-label="Undo: restore Staff Engineer to hiring">Undo</button>}>
        Staff Engineer saved as a review queue.
      </Notice>,
    );
    const row = screen.getByRole('status');
    const undo = screen.getByRole('button', { name: 'Undo: restore Staff Engineer to hiring' });
    expect(row.contains(undo)).toBe(true);
    expect(row.textContent).toContain('Staff Engineer saved as a review queue.');
  });

  it('renders no action wrapper when no action is given', () => {
    render(<Notice>Nothing to do.</Notice>);
    expect(screen.getByRole('status').querySelector('button')).toBeNull();
  });
});

describe('icon defaults', () => {
  const icon = (row: HTMLElement) => row.querySelector('svg');

  it('gives a neutral notice no icon', () => {
    render(<Notice>Held steady for comparison.</Notice>);
    expect(icon(screen.getByRole('status'))).toBeNull();
  });

  it('gives success, warning and danger their own icon', () => {
    const { unmount } = render(<Notice tone="success">Saved.</Notice>);
    expect(icon(screen.getByRole('status'))).not.toBeNull();
    unmount();
    const warning = render(<Notice tone="warning">Check this.</Notice>);
    expect(icon(screen.getByRole('status'))).not.toBeNull();
    warning.unmount();
    render(<Notice tone="danger">Failed.</Notice>);
    expect(icon(screen.getByRole('alert'))).not.toBeNull();
  });

  it('hides the icon from assistive tech and tints it with the tone', () => {
    render(<Notice tone="warning">Check this.</Notice>);
    const wrapper = screen.getByRole('status').querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(wrapper).not.toBeNull();
    expect(wrapper.className).toContain('text-warning');
  });

  it('accepts an explicit icon and drops it for icon={null}', () => {
    const { unmount } = render(<Notice icon={Bell}>Reminder.</Notice>);
    expect(icon(screen.getByRole('status'))).not.toBeNull();
    unmount();
    render(<Notice tone="success" icon={null}>Saved without a tick.</Notice>);
    expect(icon(screen.getByRole('status'))).toBeNull();
  });
});

describe('surface', () => {
  it('keeps one card for every tone and tints only the left accent', () => {
    const { unmount } = render(<Notice>Neutral.</Notice>);
    const neutral = screen.getByRole('status');
    expect(neutral.className).toContain('rounded-xl');
    expect(neutral.className).toContain('border-border');
    expect(neutral.className).toContain('bg-background/20');
    expect(neutral.className).toContain('p-4');
    expect(neutral.className).not.toContain('border-l-4');
    unmount();
    render(<Notice tone="danger" compact>Compact danger.</Notice>);
    const danger = screen.getByRole('alert');
    expect(danger.className).toContain('border-l-destructive');
    expect(danger.className).toContain('p-3');
    expect(danger.className).not.toContain('p-4');
  });

  it('takes extra classes from the caller', () => {
    render(<Notice className="mt-5">Spaced.</Notice>);
    expect(screen.getByRole('status').className).toContain('mt-5');
  });
});
