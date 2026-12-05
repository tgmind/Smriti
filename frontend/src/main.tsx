import React, { Component, ErrorInfo, ReactNode } from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import './index.css';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

const SESSION_PREFIXES = [
  'sb-',
  'smriti_google_',
  'smriti_drive_',
  'smriti_blocked_',
  'smriti_settings',
  'smriti_guest_',
];

const SESSION_EXACT_KEYS = new Set([
  'smriti_active_uid',
  'smriti_subjects',
  'smriti_audio_items',
  'smriti_revisions',
  'smriti_daily_stats',
]);

export function resetSessionAndLocalCache(options: { clearAudioBlobs?: boolean; reload?: boolean } = {}): void {
  const { clearAudioBlobs = true, reload = true } = options;

  try {
    if (typeof localStorage !== 'undefined') {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (SESSION_EXACT_KEYS.has(key) || SESSION_PREFIXES.some((prefix) => key.startsWith(prefix))) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((key) => {
        try {
          localStorage.removeItem(key);
        } catch {}
      });
    }
  } catch {}

  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.clear();
    }
  } catch {}

  if (clearAudioBlobs) {
    try {
      if (typeof indexedDB !== 'undefined' && typeof indexedDB.deleteDatabase === 'function') {
        indexedDB.deleteDatabase('smriti_local_storage');
      }
    } catch {}

    try {
      if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
        void caches.keys().then((names) => {
          names.forEach((name) => {
            void caches.delete(name);
          });
        });
      }
    } catch {}
  }

  if (reload && typeof window !== 'undefined' && window.location) {
    try {
      const loc = window.location;
      const isAndroidAsset =
        loc.hostname === 'appassets.androidplatform.net' ||
        loc.pathname.includes('/assets/dist/');
      if (isAndroidAsset) {
        loc.reload();
      } else {
        loc.replace('/');
      }
    } catch {
      try {
        window.location.reload();
      } catch {}
    }
  }
}

export class RootErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidMount() {
    if (typeof window !== 'undefined') {
      (window as unknown as { __smritiMarkMounted?: () => void }).__smritiMarkMounted?.();
    }
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Uncaught error in SMRITI:', error, errorInfo);
    if (typeof window !== 'undefined') {
      (window as unknown as { __smritiMarkMounted?: () => void }).__smritiMarkMounted?.();
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false, error: null });
  };

  private handleReload = () => {
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  };

  private handleResetSession = () => {
    resetSessionAndLocalCache({ clearAudioBlobs: true, reload: true });
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            backgroundColor: 'var(--smriti-canvas, #FFFFFF)',
            color: 'var(--smriti-ink, #111827)',
            fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
            boxSizing: 'border-box',
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '400px',
              backgroundColor: 'var(--smriti-surface, #FFFFFF)',
              border: '1px solid var(--smriti-border, #E5E9F2)',
              borderRadius: '24px',
              padding: '24px',
              boxShadow: '0 12px 32px rgba(15, 23, 42, 0.08)',
              boxSizing: 'border-box',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px' }}>
              <div
                style={{
                  width: '40px',
                  height: '40px',
                  borderRadius: '12px',
                  backgroundColor: 'var(--smriti-brand, #241F3B)',
                  color: 'var(--smriti-brand-ink, #FFFFFF)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '16px',
                  fontWeight: 800,
                  flexShrink: 0,
                }}
              >
                स्म
              </div>
              <div>
                <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 700, color: 'var(--smriti-ink, #111827)' }}>
                  SMRITI Recovery
                </h2>
                <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: 'var(--smriti-ink-muted, #64748B)' }}>
                  An unexpected error interrupted startup.
                </p>
              </div>
            </div>

            <pre
              style={{
                margin: '14px 0 18px 0',
                padding: '12px',
                backgroundColor: 'var(--smriti-surface-subtle, #F4F6FA)',
                border: '1px solid var(--smriti-border, #E5E9F2)',
                borderRadius: '12px',
                color: 'var(--smriti-rose, #E11D48)',
                overflowX: 'auto',
                fontSize: '12px',
                lineHeight: 1.45,
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              {this.state.error?.message || 'Unknown error'}
            </pre>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <button
                type="button"
                onClick={this.handleRetry}
                style={{
                  width: '100%',
                  padding: '11px 16px',
                  backgroundColor: 'var(--smriti-brand, #241F3B)',
                  color: 'var(--smriti-brand-ink, #FFFFFF)',
                  fontWeight: 700,
                  fontSize: '14px',
                  borderRadius: '12px',
                  border: 'none',
                  cursor: 'pointer',
                }}
              >
                Retry
              </button>
              <button
                type="button"
                onClick={this.handleReload}
                style={{
                  width: '100%',
                  padding: '10px 16px',
                  backgroundColor: 'var(--smriti-surface-subtle, #F4F6FA)',
                  color: 'var(--smriti-ink, #111827)',
                  fontWeight: 600,
                  fontSize: '13px',
                  borderRadius: '12px',
                  border: '1px solid var(--smriti-border, #E5E9F2)',
                  cursor: 'pointer',
                }}
              >
                Reload App
              </button>
              <button
                type="button"
                onClick={this.handleResetSession}
                style={{
                  width: '100%',
                  padding: '10px 16px',
                  backgroundColor: 'transparent',
                  color: 'var(--smriti-saffron, #D96B43)',
                  fontWeight: 600,
                  fontSize: '12px',
                  borderRadius: '12px',
                  border: '1px solid var(--smriti-border, #E5E9F2)',
                  cursor: 'pointer',
                }}
              >
                Reset Session / Clear Local Cache
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

if (typeof document !== 'undefined') {
  const rootEl = document.getElementById('root');
  if (rootEl) {
    ReactDOM.createRoot(rootEl).render(
      <React.StrictMode>
        <RootErrorBoundary>
          <App />
        </RootErrorBoundary>
      </React.StrictMode>
    );
    (window as unknown as { __smritiMarkMounted?: () => void }).__smritiMarkMounted?.();
  }

  // Register PWA Service Worker only on HTTP/HTTPS web origins (never inside native Android WebView APK)
  if (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    !(window as unknown as { SmritiBridge?: unknown }).SmritiBridge &&
    window.location.hostname !== 'appassets.androidplatform.net' &&
    !window.location.pathname.includes('/assets/dist/') &&
    (window.location.protocol === 'https:' || window.location.hostname === 'localhost')
  ) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => {
        console.warn('Service worker registration skipped:', err);
      });
    });
  }
}
