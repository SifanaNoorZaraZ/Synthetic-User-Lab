import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  override componentDidCatch(error: Error): void {
    console.error('[ui error boundary]', error);
  }

  override render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#faf6f0] text-[#261a13] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-[#fffdf9] border border-[#e2d5c4] rounded-xl p-6 space-y-4 shadow-sm">
            <h1 className="text-lg font-semibold">Something interrupted this view</h1>
            <p className="text-sm text-[#5a4335] leading-relaxed">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-medium bg-[#261a13] text-[#faf6f0] rounded-lg hover:bg-[#3d2b20] transition-colors"
            >
              Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
