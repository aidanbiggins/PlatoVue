/**
 * SharedTargetsNotice: one compact warning that the shared target dates did
 * not load, what the page shows meanwhile, and Retry.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { SharedTargetsNotice } from '../SharedTargetsNotice';

describe('SharedTargetsNotice', () => {
  test('says what failed and what each role shows meanwhile, in Open req status\'s words, and retries', () => {
    const onRetry = jest.fn();
    render(<SharedTargetsNotice onRetry={onRetry} />);
    const notice = screen.getByRole('status');
    expect(notice.textContent).toBe('Shared target dates did not load. Each role shows "Target not loaded" until they do; nothing has been changed. Retry');
    // One compact block: Retry ends the sentence, no row of its own.
    expect(notice.className).toMatch(/\bp-3\b/);
    expect(notice.className).toMatch(/border-l-warning/);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  test('a page names its own fallback', () => {
    render(<SharedTargetsNotice onRetry={jest.fn()} fallback="This page uses the ATS target until they do." />);
    expect(screen.getByRole('status').textContent).toBe('Shared target dates did not load. This page uses the ATS target until they do. Retry');
  });
});
