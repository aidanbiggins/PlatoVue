import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { OpenReqReviewQueues } from '../OpenReqReviewQueues';
import { RequisitionStatus } from '../../../types/entities';
import type { Requisition } from '../../../types/entities';

beforeAll(() => {
  (global as any).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  if (!Element.prototype.hasPointerCapture) {
    (Element.prototype as any).hasPointerCapture = () => false;
    (Element.prototype as any).setPointerCapture = () => {};
    (Element.prototype as any).releasePointerCapture = () => {};
  }
  (Element.prototype as any).scrollIntoView = () => {};
});

const queue = (index: number, status = RequisitionStatus.Open): Requisition => ({ req_id: `queue-${index}`, req_number: `JR${100 + index}`, req_title: `Talent pool ${String.fromCharCode(65 + index)}`, status } as Requisition);
const queues = (count: number) => Array.from({ length: count }, (unused, index) => queue(index));
const open = () => fireEvent.click(screen.getByRole('button', { name: /^Review queues/ }));
const drawer = () => screen.getByRole('dialog', { name: 'Review queues' });

it('offers no shortcut while nothing is classified, and keeps an open drawer once its last queue is restored', () => {
  const { rerender } = render(<OpenReqReviewQueues queues={[]} savingId={null} error="" onRestore={jest.fn()} />);
  expect(screen.queryByRole('button', { name: /^Review queues/ })).toBeNull();
  rerender(<OpenReqReviewQueues queues={queues(1)} savingId={null} error="" onRestore={jest.fn()} />);
  expect(screen.getByRole('button', { name: 'Review queues (1)' })).not.toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  open();
  rerender(<OpenReqReviewQueues queues={[]} savingId={null} error="" onRestore={jest.fn()} />);
  expect(drawer()).not.toBeNull();
  expect(screen.getByText('No review queues to restore.')).not.toBeNull();
});

it('opens the drawer with the search box focused, and Escape animates it out before it leaves the DOM', async () => {
  render(<OpenReqReviewQueues queues={queues(2)} savingId={null} error="" onRestore={jest.fn()} />);
  open();
  expect(drawer().textContent).toContain('Restore changes only the shared purpose');
  expect(document.activeElement).toBe(screen.getByLabelText('Find a review queue'));
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(drawer()).not.toBeNull();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('lists closed and paused queues, searches by title, number or id, and pages six at a time', () => {
  const items = [...queues(7), queue(7, RequisitionStatus.Closed)];
  render(<OpenReqReviewQueues queues={items} savingId={null} error="" onRestore={jest.fn()} />);
  open();
  const list = drawer().querySelector('ul[aria-label="Requisitions classified as review queues"]') as HTMLElement;
  expect(list.querySelectorAll('li')).toHaveLength(6);
  expect(screen.getByText('1–6 of 8')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(list.querySelectorAll('li')).toHaveLength(2);
  expect(screen.getByText(/JR107 · Closed/)).not.toBeNull();
  expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Find a review queue'), { target: { value: 'jr103' } });
  expect(list.querySelectorAll('li')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Restore Talent pool D to hiring' })).not.toBeNull();
  expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
  fireEvent.change(screen.getByLabelText('Find a review queue'), { target: { value: 'nothing here' } });
  expect(screen.getByText('No queues match your search.')).not.toBeNull();
});

it('confirms a restore in the list, returns focus to the search box, and stays quiet when the restore did not happen', async () => {
  const onRestore = jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  render(<OpenReqReviewQueues queues={queues(2)} savingId={null} error="" onRestore={onRestore} />);
  open();
  fireEvent.click(screen.getByRole('button', { name: 'Restore Talent pool A to hiring' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Talent pool A restored to hiring'));
  expect(document.activeElement).toBe(screen.getByLabelText('Find a review queue'));
  fireEvent.click(screen.getByRole('button', { name: 'Restore Talent pool B to hiring' }));
  await waitFor(() => expect(onRestore).toHaveBeenCalledTimes(2));
  expect(screen.getByRole('status').textContent).not.toContain('Talent pool B');
});

it('disables every restore while one is pending and shows the page-level error', () => {
  render(<OpenReqReviewQueues queues={queues(2)} savingId="queue-0" error="Restore was not confirmed. Please retry; this queue has not been removed from the list." onRestore={jest.fn()} />);
  open();
  expect(screen.getByRole('button', { name: 'Restore Talent pool A to hiring' }).textContent).toContain('Restoring…');
  expect((screen.getByRole('button', { name: 'Restore Talent pool B to hiring' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('alert').textContent).toContain('has not been removed from the list');
});

it('cannot be opened for an invalid or foreign shared view', () => {
  render(<OpenReqReviewQueues queues={queues(1)} savingId={null} error="" disabled onRestore={jest.fn()} />);
  expect((screen.getByRole('button', { name: 'Review queues (1)' }) as HTMLButtonElement).disabled).toBe(true);
  open();
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('opens from a phone\'s More menu: no button of its own, the page holds the open state', async () => {
  const onOpenChange = jest.fn();
  const onAfterClose = jest.fn();
  const view = (open: boolean) => <OpenReqReviewQueues open={open} onOpenChange={onOpenChange} onAfterClose={onAfterClose} queues={queues(2)} savingId={null} error="" onRestore={jest.fn()} />;
  const { rerender } = render(view(false));
  expect(screen.queryByRole('button', { name: /^Review queues/ })).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  rerender(view(true));
  expect(drawer().textContent).toContain('Talent pool A');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onOpenChange).toHaveBeenLastCalledWith(false);
  // Once it has left, the page hands focus back to the menu's button.
  rerender(view(false));
  await waitFor(() => expect(onAfterClose).toHaveBeenCalledTimes(1));
});
