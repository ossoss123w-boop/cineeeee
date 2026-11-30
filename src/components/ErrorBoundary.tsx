import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('App error boundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#0b0b0d] text-white flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl bg-[#141418] border border-white/10 p-6 space-y-4 text-center">
            <h1 className="text-xl font-bold">Algo salió mal</h1>
            <p className="text-sm text-zinc-400">
              Ocurrió un error inesperado al mostrar la interfaz. Recarga la página para continuar.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 rounded-xl bg-[#e50914] hover:bg-red-600 text-white text-sm font-semibold transition-colors"
            >
              Recargar página
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
