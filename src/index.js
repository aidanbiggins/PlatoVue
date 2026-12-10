// Weeks run Monday to Sunday everywhere (first, before any module buckets a date).
import './weekStart';
// Production builds drop console.log/debug (see the file for the opt-in).
import './quietConsole';
// Back closes the top sheet: its popstate listener has to be on window before
// the router's, or the router hears a sheet's own step and undoes a choice
// written to the address while the sheet was open.
import './productivity-dashboard/components/common/overlay/overlayHistory';
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
// Bootstrap CSS removed - using Tailwind compatibility layer in index.css
// import 'bootstrap/dist/css/bootstrap.min.css';
import './index.css';
// Dev-only: log long tasks (>50ms) to console — stripped from production builds
import './productivity-dashboard/utils/devLongTaskObserver';
// Stale-deploy recovery: a tab opened before a deploy asks for hashed chunks
// that no longer exist. Reload once (guarded) instead of dying on the route.
import { installChunkErrorListener } from './productivity-dashboard/utils/lazyWithRetry';

installChunkErrorListener();

const root = createRoot(document.getElementById('root'));
root.render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
