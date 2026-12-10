/**
 * Smoke tests for the three overlays migrated onto the shared shells:
 * HelpDrawer (GlassDrawer) and PIIWarningDrawer (GlassModal).
 *
 * Public props did not change; these assert the content still renders and the
 * shared shell behaviours (dialog role, Escape, close button) are wired up.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { HelpDrawer } from '../HelpDrawer';
import { PIIWarningDrawer } from '../PIIWarningDrawer';
import { PIIDetectionResult } from '../../../services/piiService';

function flushEnter() {
  act(() => {
    jest.advanceTimersByTime(50);
  });
}

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
  document.body.style.overflow = '';
});

describe('HelpDrawer', () => {
  const content = {
    whatYouSee: 'Pipeline health for every open req.',
    howItWorks: 'Counts candidates by canonical stage.',
    whatToLookFor: ['Reqs with no candidates'],
    watchOutFor: ['Zombie reqs skew the average'],
  };

  it('renders every help section inside the shared drawer shell', () => {
    render(<HelpDrawer isOpen onClose={() => {}} title="Pipeline health" content={content} />);

    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByText('Help')).toBeTruthy();
    expect(screen.getByText('Pipeline health')).toBeTruthy();
    expect(screen.getByText("What you're looking at")).toBeTruthy();
    expect(screen.getByText('How it works')).toBeTruthy();
    expect(screen.getByText('What to look for')).toBeTruthy();
    expect(screen.getByText('Watch out for')).toBeTruthy();
    expect(screen.getByText('Pipeline health for every open req.')).toBeTruthy();
    expect(screen.getByText('Reqs with no candidates')).toBeTruthy();
    expect(screen.getByText('Zombie reqs skew the average')).toBeTruthy();
    // Every help drawer says once that a number opens its rows.
    expect(screen.getByText('Click any number to open the rows it was counted from. Master filters apply unless the page says otherwise.')).toBeTruthy();
  });

  it('omits the optional lists when they are empty', () => {
    render(
      <HelpDrawer
        isOpen
        onClose={() => {}}
        title="Bare"
        content={{ ...content, whatToLookFor: [], watchOutFor: [] }}
      />,
    );
    expect(screen.queryByText('What to look for')).toBeNull();
    expect(screen.queryByText('Watch out for')).toBeNull();
  });

  it('renders nothing while closed and closes on Escape', () => {
    const onClose = jest.fn();
    const { rerender } = render(
      <HelpDrawer isOpen={false} onClose={onClose} title="Pipeline health" content={content} />,
    );
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(<HelpDrawer isOpen onClose={onClose} title="Pipeline health" content={content} />);
    flushEnter();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('PIIWarningDrawer', () => {
  const detectionResult: PIIDetectionResult = {
    hasPII: true,
    candidateCount: 1240,
    detectedFields: [
      { field: 'name', type: 'name', count: 1240, description: 'Full names detected' },
      { field: 'email', type: 'email', count: 900, description: 'Email addresses detected' },
    ],
    sampleData: [
      { candidateId: 'c1', field: 'email', value: 'a***@example.com', type: 'email' },
    ],
  };

  const renderModal = (overrides: Partial<React.ComponentProps<typeof PIIWarningDrawer>> = {}) =>
    render(
      <PIIWarningDrawer
        isOpen
        onClose={() => {}}
        detectionResult={detectionResult}
        onAnonymize={() => {}}
        onImportAsIs={() => {}}
        {...overrides}
      />,
    );

  it('renders as a centered modal with the two ways forward', () => {
    renderModal();

    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.className).toContain('glass-modal');
    expect(screen.getByText('Personal information found')).toBeTruthy();
    expect(screen.getByText('1,240 candidates affected')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Store names/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Leave names out/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();

    // The pseudonym path is gone: no "Anonymize" decision, and the copy says
    // what happens to what was found.
    expect(screen.queryByRole('button', { name: /Anonymize/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Keep PII/ })).toBeNull();
    expect(screen.getByText(/Email addresses and phone numbers are never imported/)).toBeTruthy();
  });

  it('locks the page behind it', () => {
    renderModal();
    expect(document.body.style.overflow).toBe('hidden');
  });

  it('reveals sample data progressively', () => {
    renderModal();
    const toggle = screen.getByRole('button', { name: /View sample data/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('a***@example.com')).toBeNull();

    fireEvent.click(toggle);
    expect(screen.getByText('a***@example.com')).toBeTruthy();
  });

  it('wires the three handlers, each to its own decision', () => {
    // The props kept their names for their callers: `onImportAsIs` is
    // "Store names" (storeNames = true) and `onAnonymize` is "Leave names out"
    // (storeNames = false). Each button fires only its own handler, so a
    // "Leave names out" click can never store a name.
    const onAnonymize = jest.fn();
    const onImportAsIs = jest.fn();
    const onClose = jest.fn();
    renderModal({ onAnonymize, onImportAsIs, onClose });

    fireEvent.click(screen.getByRole('button', { name: /Store names/ }));
    expect(onImportAsIs).toHaveBeenCalledTimes(1);
    expect(onAnonymize).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Leave names out/ }));
    expect(onAnonymize).toHaveBeenCalledTimes(1);
    expect(onImportAsIs).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAnonymize).toHaveBeenCalledTimes(1);
    expect(onImportAsIs).toHaveBeenCalledTimes(1);
  });

  it('disables every action and refuses Escape while processing', () => {
    const onClose = jest.fn();
    renderModal({ isProcessing: true, onClose });
    flushEnter();

    expect(screen.getByText('Processing...')).toBeTruthy();
    screen
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-label') !== 'Close')
      .forEach((b) => {
        if ((b as HTMLButtonElement).textContent?.includes('View sample data')) return;
        expect((b as HTMLButtonElement).disabled).toBe(true);
      });

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('renders nothing while closed', () => {
    renderModal({ isOpen: false });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });
});
