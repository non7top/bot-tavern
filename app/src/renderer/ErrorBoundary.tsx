import { Component, type ErrorInfo, type ReactNode } from "react";

export interface ErrorBoundaryProps {
  children: ReactNode;
  onReload?: () => void;
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export function ErrorScreen({ error, onReload }: { error: Error; onReload: () => void }) {
  return (
    <div className="crash">
      <div className="dialog" role="alert">
        <h2>Something went wrong</h2>
        <p className="hint">The window hit a rendering error. Reload to recover.</p>
        <pre className="crash-detail">{error.message || String(error)}</pre>
        <div className="buttons">
          <button type="button" onClick={onReload}>
            Reload
          </button>
        </div>
      </div>
    </div>
  );
}

/** Catches uncaught React render errors so the window shows a reload screen instead of going blank. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (this.props.onError) {
      this.props.onError(error, info);
    } else {
      console.error(error, info);
    }
  }

  private readonly reload = () => {
    if (this.props.onReload) {
      this.props.onReload();
    } else {
      window.location.reload();
    }
  };

  render(): ReactNode {
    if (this.state.error) {
      return <ErrorScreen error={this.state.error} onReload={this.reload} />;
    }
    return this.props.children;
  }
}
