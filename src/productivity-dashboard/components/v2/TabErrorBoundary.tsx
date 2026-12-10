import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RotateCcw, RefreshCw } from 'lucide-react';
import { EmptyStateTitle } from './HeadingsV2';
import { BUTTON } from '../common/buttonStyles';
import { trackEvent } from '../../services/analyticsService';
import { isChunkLoadError, reloadForChunkError } from '../../utils/lazyWithRetry';

const MAX_RETRIES = 2;

interface Props {
  tabKey: string;
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  retryCount: number;
  /** Chunk-load failure whose one-per-session reload was already used up. */
  chunkReloadBlocked: boolean;
}

/**
 * Tab-scoped error boundary.
 *
 * Catches render crashes in individual tabs without taking down the whole app.
 * - Tracks errors via `trackEvent('tab_error', ...)` with sanitized payload
 * - After MAX_RETRIES failed retries, shows "Reload Page" instead of "Try Again"
 * - Resets state when tabKey prop changes
 */
export class TabErrorBoundary extends Component<Props, State> {
  private prevTabKey: string;

  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null, retryCount: 0, chunkReloadBlocked: false };
    this.prevTabKey = props.tabKey;
  }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  componentDidUpdate() {
    // Reset state when tabKey changes (e.g., switching between tabs)
    if (this.props.tabKey !== this.prevTabKey) {
      this.prevTabKey = this.props.tabKey;
      if (this.state.hasError || this.state.retryCount > 0) {
        this.setState({ hasError: false, error: null, retryCount: 0, chunkReloadBlocked: false });
      }
    }
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error(`[TabErrorBoundary] Crash in tab "${this.props.tabKey}":`, error, errorInfo);

    // Fire-and-forget telemetry — sanitized, no stack traces
    trackEvent('tab_error', {
      tab_key: this.props.tabKey,
      retry_count: this.state.retryCount,
      error_name: error.name || 'Error',
      message: (error.message || 'Unknown error').slice(0, 80),
    });

    // A chunk that 404s is a stale deploy, not a crash: retrying the same
    // render asks for the same missing file. Reload once (guarded by the same
    // sessionStorage key `lazyWithRetry` uses for this tab) to pick up the new
    // index.html and its new chunk hashes.
    if (isChunkLoadError(error)) {
      const reloading = reloadForChunkError(this.props.tabKey);
      if (!reloading) {
        this.setState({ chunkReloadBlocked: true });
      }
    }
  }

  private handleRetry = () => {
    this.setState((prev) => ({
      hasError: false,
      error: null,
      retryCount: prev.retryCount + 1,
      chunkReloadBlocked: false,
    }));
  };

  private handleReload = () => {
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    // Stale deploy: show the update state, not a crash. `handleReload` is the
    // only action that can help — a re-render refetches the same missing file.
    if (isChunkLoadError(this.state.error)) {
      return (
        <div className="flex flex-col items-center justify-center py-20 px-6 text-center">
          <div className="max-w-md">
            <RefreshCw className="w-10 h-10 text-muted-foreground mx-auto mb-4" />
            <EmptyStateTitle>A new version is available</EmptyStateTitle>
            <p className="text-sm text-muted-foreground mb-4">
              {this.state.chunkReloadBlocked
                ? 'Reload to get the latest version'
                : 'PlatoVue was updated. Reloading…'}
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className={BUTTON.primary}
            >
              <RefreshCw className="w-4 h-4" />
              Reload
            </button>
          </div>
        </div>
      );
    }

    const exhaustedRetries = this.state.retryCount >= MAX_RETRIES;

    return (
      <div className="flex flex-col items-center justify-center py-20 px-6 text-center">
        <div className="max-w-md">
          <AlertTriangle className="w-10 h-10 text-warning mx-auto mb-4" />
          <EmptyStateTitle>
            The {this.props.tabKey.replace(/-/g, ' ')} tab encountered an error
          </EmptyStateTitle>
          <p className="text-sm text-muted-foreground mb-4">
            {this.state.error?.message || 'An unexpected error occurred.'}
          </p>

          {exhaustedRetries ? (
            <>
              <p className="text-xs text-muted-foreground mb-4">
                This tab keeps crashing; reload is recommended.
              </p>
              <button
                type="button"
                onClick={this.handleReload}
                className={BUTTON.primary}
              >
                <RefreshCw className="w-4 h-4" />
                Reload Page
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={this.handleRetry}
              className={BUTTON.secondary}
            >
              <RotateCcw className="w-4 h-4" />
              Try Again
            </button>
          )}
        </div>
      </div>
    );
  }
}

export default TabErrorBoundary;
