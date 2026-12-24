
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { useTranslations } from './components/shared/LoginScreen';
import { readAppLanguage } from './utils/time';

const SESSION_KEYS = ['currentUser_v5', 'userType_v5', 'activeSessionId_v5'] as const;

type BoundaryState = { error: Error | null };

class ErrorBoundary extends React.Component<{ children: React.ReactNode }, BoundaryState> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('TUFIX render error:', error, info.componentStack);
  }

  clearSessionAndReload = () => {
    try {
      for (const key of SESSION_KEYS) {
        window.localStorage.removeItem(key);
      }
    } catch (error) {
      console.error('Failed to clear the saved session:', error);
    }
    window.location.reload();
  };

  render() {
    if (!this.state.error) return this.props.children;
    return <ErrorFallback error={this.state.error} onReload={this.clearSessionAndReload} />;
  }
}

const ErrorFallback: React.FC<{ error: Error; onReload: () => void }> = ({ error, onReload }) => {
  const { t } = useTranslations();
  const language = readAppLanguage();
  const title = t('error_boundary_title');
  const fallback = t('error_boundary_fallback');
  const reloadLabel = t('error_boundary_reload');

  return (
    <div lang={language} style={{
      minHeight: '100vh',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
      background: '#ffffff',
      color: '#0f172a',
      fontFamily: 'Inter, system-ui, sans-serif',
    }}>
      <div style={{ maxWidth: 420, width: '100%', textAlign: 'center' }}>
        <h1 style={{ fontSize: 22, margin: '0 0 8px' }}>{title}</h1>
        <p style={{ fontSize: 14, lineHeight: 1.5, color: '#475569', margin: '0 0 16px' }}>
          {error.message || fallback}
        </p>
        <button
          type="button"
          onClick={onReload}
          style={{
            background: '#7c3aed',
            color: '#ffffff',
            border: 'none',
            borderRadius: 10,
            padding: '12px 16px',
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          {reloadLabel}
        </button>
      </div>
    </div>
  );
};

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
