import { Component, type ReactNode } from 'react';
import { ChunkLoadError, resetFailedImports, retryFailedImports } from '../lib/lazyRetry';
import { LoadError, type LoadErrorVariant } from './states/LoadError';

interface Props {
  /** app: the whole window; route: the page area inside the shell; chart: inside a chart frame. */
  variant: LoadErrorVariant;
  /** A new value clears the error (another page under the same route). */
  resetKey?: string;
  children: ReactNode;
}

interface State {
  error?: unknown;
  failed: boolean;
  /** How many retries this boundary has already made. */
  retries: number;
}

/**
 * Keeps a failed lazy chunk, or a render error, from unmounting the whole app (UI6-02): only the
 * part inside the boundary is replaced by an inline error.
 */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false, retries: 0 };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error, failed: true };
  }

  override componentDidUpdate(previous: Props) {
    if (previous.resetKey === this.props.resetKey) return;
    if (this.state.failed) {
      resetFailedImports();
      this.setState({ error: undefined, failed: false, retries: 0 });
    }
  }

  override componentWillUnmount() {
    // Leaving a failed page: coming back to it must import again.
    if (this.state.error instanceof ChunkLoadError) resetFailedImports();
  }

  private clear = () => {
    this.setState((s) =>
      s.failed ? { error: undefined, failed: false, retries: s.retries + 1 } : null,
    );
  };

  private retry = () => {
    if (this.state.error instanceof ChunkLoadError) retryFailedImports();
    this.clear();
  };

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <LoadError
        variant={this.props.variant}
        chunk={this.state.error instanceof ChunkLoadError}
        retried={this.state.retries > 0}
        onRetry={this.retry}
        onImportRetried={this.clear}
      />
    );
  }
}
