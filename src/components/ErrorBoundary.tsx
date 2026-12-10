import React from 'react';
import { captureAppError } from '../lib/monitoring';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const msg = error instanceof Error ? error.message : 'Unexpected display error';
    return { hasError: true, errorMessage: msg };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error('Bandwidth UI ErrorBoundary caught error:', error, info);
    captureAppError(error, { componentStack: info.componentStack });
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          background: 'var(--md-surface-container-low, #f8fafd)',
          color: 'var(--md-on-surface, #1f1f1f)',
        }}
      >
        <div
          style={{
            maxWidth: 420,
            width: '100%',
            padding: 24,
            borderRadius: 20,
            background: 'var(--md-surface-container-lowest, #ffffff)',
            border: '1px solid var(--md-outline-variant, #d0d7de)',
            boxShadow: '0 8px 28px rgba(0,0,0,0.08)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 19 }}>Something hit a snag</h2>
          <p style={{ margin: 0, fontSize: 13.5, color: 'var(--md-on-surface-variant, #5f6368)' }}>
            Bandwidth encountered an unexpected rendering error. Your synced tasks and notes are safe.
          </p>
          {this.state.errorMessage && (
            <code
              style={{
                padding: '8px 10px',
                borderRadius: 10,
                background: 'var(--md-surface-container, #f1f4f9)',
                fontSize: 12,
                wordBreak: 'break-word',
              }}
            >
              {this.state.errorMessage}
            </code>
          )}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
            <button
              type="button"
              className="btn btn-filled"
              onClick={() => window.location.reload()}
            >
              Reload Bandwidth
            </button>
          </div>
        </div>
      </div>
    );
  }
}
