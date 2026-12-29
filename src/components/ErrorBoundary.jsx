import { Component } from "react";
import { AlertTriangle, RefreshCw, RotateCcw } from "lucide-react";

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: "",
    };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error?.message
        ? String(error.message)
        : "Ralat paparan tidak dijangka berlaku.",
    };
  }

  componentDidCatch() {
    if (typeof this.props.onError === "function") {
      this.props.onError();
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false, errorMessage: "" });
    if (typeof this.props.onReset === "function") {
      this.props.onReset();
    }
  };

  handleReload = () => {
    if (typeof window !== "undefined" && window.location) {
      window.location.reload();
    }
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <main
          role="alert"
          aria-live="assertive"
          className="min-h-dvh bg-canvas text-ink flex items-center justify-center p-4 sm:p-8"
        >
          <section className="max-w-lg w-full bg-surface-elevated rounded-2xl shadow-card-primary border border-critical/30 overflow-hidden">
            <div aria-hidden="true" className="melaka-ribbon h-1.5 w-full" />
            <div className="p-6 sm:p-8 text-center">
              <div className="w-16 h-16 mx-auto mb-5 rounded-full bg-critical-soft text-critical border border-critical/25 flex items-center justify-center">
                <AlertTriangle className="w-8 h-8" aria-hidden="true" />
              </div>
              <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-critical-soft text-critical-ink border border-critical/30 mb-4">
                Ralat Aplikasi
              </span>
              <h1 className="font-display text-xl sm:text-2xl font-extrabold text-ink tracking-tight mb-3">
                Paparan Sistem Tergendala
              </h1>
              <p className="text-sm text-ink-muted leading-relaxed mb-4">
                Berlaku ralat teknikal semasa memaparkan antara muka Memo@AG.
                Anda boleh mencuba semula atau memuat semula halaman.
              </p>
              {this.state.errorMessage && (
                <p className="text-xs font-mono text-ink-muted bg-surface border border-border-subtle px-3 py-2 rounded-lg mb-6 break-words">
                  {this.state.errorMessage}
                </p>
              )}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={this.handleRetry}
                  className="min-h-[44px] px-5 py-2.5 bg-surface-elevated hover:bg-accent-primary-soft text-ink text-sm font-bold rounded-xl border border-border-strong motion-safe:transition-colors motion-safe:duration-150 inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  <span>Cuba Semula</span>
                </button>
                <button
                  type="button"
                  onClick={this.handleReload}
                  className="min-h-[44px] px-5 py-2.5 bg-accent-primary hover:bg-accent-primary-hover text-white dark:text-[#0B1730] text-sm font-bold rounded-xl shadow-sm motion-safe:transition-colors motion-safe:duration-150 inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                  <span>Muat Semula Halaman</span>
                </button>
              </div>
            </div>
          </section>
        </main>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
