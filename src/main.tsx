import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { TvNavigationProvider } from './context/TvNavigationContext.tsx';
import './index.css';

if (typeof window !== 'undefined') {
  window.addEventListener(
    'error',
    (event) => {
      const filename = event.filename || '';
      const stack = event.error instanceof Error ? event.error.stack || '' : '';
      if (
        filename.startsWith('chrome-extension://') ||
        filename.startsWith('moz-extension://') ||
        stack.includes('chrome-extension://') ||
        stack.includes('moz-extension://')
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true
  );

  window.addEventListener(
    'unhandledrejection',
    (event) => {
      const stack = event.reason instanceof Error ? event.reason.stack || '' : String(event.reason || '');
      if (stack.includes('chrome-extension://') || stack.includes('moz-extension://')) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true
  );
}

createRoot(document.getElementById('root')!).render(
  <TvNavigationProvider>
    <App />
  </TvNavigationProvider>
);
