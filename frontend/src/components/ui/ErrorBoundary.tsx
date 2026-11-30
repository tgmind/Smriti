import { Component, ErrorInfo, ReactNode } from 'react';
import { RefreshCw, AlertTriangle } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  scopeName?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
    };
  }

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error',
    };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error(`[ErrorBoundary:${this.props.scopeName || 'App'}]`, error, errorInfo);
  }

  private handleRecover = () => {
    this.setState({ hasError: false, errorMessage: '' });
    this.props.onReset?.();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="w-full min-h-[220px] flex items-center justify-center p-6 bg-[var(--smriti-canvas)] text-[var(--smriti-ink)]">
          <div className="w-full max-w-md rounded-2xl border border-[var(--smriti-border)] bg-[var(--smriti-surface)] p-6 text-center space-y-4">
            <div className="mx-auto size-12 rounded-xl bg-[var(--smriti-surface-subtle)] border border-[var(--smriti-border)] flex items-center justify-center text-[var(--smriti-saffron)]">
              <AlertTriangle size={22} />
            </div>
            <div className="space-y-1">
              <h3 className="text-base font-bold text-[var(--smriti-ink)]">
                {this.props.scopeName ? `${this.props.scopeName} paused safely` : 'Display paused safely'}
              </h3>
              <p className="text-xs text-[var(--smriti-ink-muted)] leading-relaxed">
                Your local audio notes and offline sync queue remain safe. {this.state.errorMessage}
              </p>
            </div>
            <button
              type="button"
              onClick={this.handleRecover}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full bg-[var(--smriti-brand)] text-[var(--smriti-brand-ink)] text-xs font-semibold transition-transform active:scale-[0.98] cursor-pointer"
            >
              <RefreshCw size={14} />
              <span>Recover Safely</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
