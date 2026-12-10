import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { TabErrorBoundary } from '../TabErrorBoundary';

// Mock analytics — CRA resetMocks clears each test, so bare jest.fn() is fine
jest.mock('../../../services/analyticsService', () => ({
  trackEvent: jest.fn(),
}));

// Suppress expected console.error noise from React error boundaries
beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  (console.error as jest.Mock).mockRestore();
});

/** Flag to control whether ConditionalBomb throws. */
let shouldThrow = true;

/** Component whose throw behaviour is controlled by the module-level flag. */
function ConditionalBomb() {
  if (shouldThrow) throw new Error('Boom');
  return <div>Child OK</div>;
}

/** Component that always throws. */
function AlwaysBomb() {
  throw new Error('Permanent crash');
}

/** Component that throws the error a stale tab gets after a deploy. */
function ChunkBomb(): never {
  const error = new Error(
    'Loading chunk 482 failed. (missing: https://app.platovue.com/static/js/482.eec99710.chunk.js)'
  );
  error.name = 'ChunkLoadError';
  throw error;
}

const reload = jest.fn();

beforeAll(() => {
  Object.defineProperty(window, 'location', {
    configurable: true,
    writable: true,
    value: { ...window.location, reload },
  });
});

beforeEach(() => {
  window.sessionStorage.clear();
});

describe('TabErrorBoundary', () => {
  it('renders children when no error', () => {
    render(
      <TabErrorBoundary tabKey="command-center">
        <div>Hello</div>
      </TabErrorBoundary>
    );
    expect(screen.getByText('Hello')).toBeTruthy();
  });

  it('shows fallback UI when child throws', () => {
    render(
      <TabErrorBoundary tabKey="diagnose">
        <AlwaysBomb />
      </TabErrorBoundary>
    );
    expect(screen.getByText(/encountered an error/)).toBeTruthy();
    expect(screen.getByText('Permanent crash')).toBeTruthy();
  });

  it('"Try Again" resets error and re-renders children', () => {
    shouldThrow = true;
    render(
      <TabErrorBoundary tabKey="diagnose">
        <ConditionalBomb />
      </TabErrorBoundary>
    );

    // Should show error fallback after first throw
    expect(screen.getByText(/encountered an error/)).toBeTruthy();

    // Stop throwing, then click "Try Again"
    shouldThrow = false;
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));

    // Child now renders successfully
    expect(screen.getByText('Child OK')).toBeTruthy();
  });

  it('shows tab name in error message', () => {
    render(
      <TabErrorBoundary tabKey="hiring-managers">
        <AlwaysBomb />
      </TabErrorBoundary>
    );
    // tabKey with hyphens should be displayed with spaces
    expect(screen.getByText(/hiring managers tab encountered an error/i)).toBeTruthy();
  });

  it('shows "Reload Page" after 2 failed retries', () => {
    render(
      <TabErrorBoundary tabKey="plan">
        <AlwaysBomb />
      </TabErrorBoundary>
    );

    // First crash — "Try Again" visible
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));

    // Second crash — "Try Again" still visible (retryCount = 1)
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));

    // Third crash — circuit breaker kicks in (retryCount = 2)
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
    expect(screen.getByRole('button', { name: /reload page/i })).toBeTruthy();
    expect(screen.getByText(/keeps crashing/i)).toBeTruthy();
  });

  it('calls trackEvent with sanitized payload on crash', () => {
    const { trackEvent } = require('../../../services/analyticsService');

    render(
      <TabErrorBoundary tabKey="settings">
        <AlwaysBomb />
      </TabErrorBoundary>
    );

    expect(trackEvent).toHaveBeenCalledWith('tab_error', {
      tab_key: 'settings',
      retry_count: 0,
      error_name: 'Error',
      message: 'Permanent crash',
    });

    // Verify no stack trace in the payload
    const payload = trackEvent.mock.calls[0][1];
    expect(payload).not.toHaveProperty('stack');
    expect(payload.message.length).toBeLessThanOrEqual(80);
  });

  it('resets crash state when tabKey changes', () => {
    const { rerender } = render(
      <TabErrorBoundary tabKey="diagnose">
        <AlwaysBomb />
      </TabErrorBoundary>
    );

    expect(screen.getByText(/encountered an error/)).toBeTruthy();

    // Switch to a different tab (new tabKey) with healthy children
    rerender(
      <TabErrorBoundary tabKey="plan">
        <div>Plan tab OK</div>
      </TabErrorBoundary>
    );

    // Error state should be cleared, new children render fine
    expect(screen.getByText('Plan tab OK')).toBeTruthy();
    expect(screen.queryByText(/encountered an error/)).toBeNull();
  });

  describe('stale deploy (chunk load failure)', () => {
    it('shows the update state and reloads once instead of a crash', () => {
      render(
        <TabErrorBoundary tabKey="command-center">
          <ChunkBomb />
        </TabErrorBoundary>
      );

      expect(screen.getByText('A new version is available')).toBeTruthy();
      expect(screen.getByText('PlatoVue was updated. Reloading…')).toBeTruthy();
      expect(screen.queryByText(/encountered an error/)).toBeNull();
      expect(reload).toHaveBeenCalledTimes(1);
      expect(window.sessionStorage.getItem('platovue.chunkReload.command-center')).not.toBeNull();
    });

    it('does not reload again when the session guard is already set', () => {
      window.sessionStorage.setItem('platovue.chunkReload.command-center', '1');

      render(
        <TabErrorBoundary tabKey="command-center">
          <ChunkBomb />
        </TabErrorBoundary>
      );

      expect(reload).not.toHaveBeenCalled();
      expect(screen.getByText('Reload to get the latest version')).toBeTruthy();
    });

    it('the button reloads the page for chunk errors', () => {
      window.sessionStorage.setItem('platovue.chunkReload.command-center', '1');

      render(
        <TabErrorBoundary tabKey="command-center">
          <ChunkBomb />
        </TabErrorBoundary>
      );

      fireEvent.click(screen.getByRole('button', { name: /reload/i }));
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('leaves ordinary crashes on the retry path', () => {
      render(
        <TabErrorBoundary tabKey="diagnose">
          <AlwaysBomb />
        </TabErrorBoundary>
      );

      expect(screen.getByText(/encountered an error/)).toBeTruthy();
      expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
      expect(screen.queryByText('A new version is available')).toBeNull();
      expect(reload).not.toHaveBeenCalled();
    });
  });
});
