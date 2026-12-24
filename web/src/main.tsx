import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import './index.css';
import { Spinner, Toaster } from './ui';
import Home from './public/Home';
import BusinessPage from './public/BusinessPage';
import TokenPage from './public/TokenPage';
import BookPage from './public/BookPage';
import AppointmentPage from './public/AppointmentPage';

// Staff screens and the TV display load on demand so the customer bundle stays small on phones.
const Display = lazy(() => import('./public/Display'));
const Login = lazy(() => import('./staff/Login'));
const Setup = lazy(() => import('./staff/Setup'));
const Shell = lazy(() => import('./staff/Shell'));
const Dashboard = lazy(() => import('./staff/Dashboard'));
const Queue = lazy(() => import('./staff/Queue'));
const Counter = lazy(() => import('./staff/Counter'));
const Appointments = lazy(() => import('./staff/Appointments'));
const Analytics = lazy(() => import('./staff/Analytics'));
const Settings = lazy(() => import('./staff/Settings'));
const Audit = lazy(() => import('./staff/Audit'));
const Assistant = lazy(() => import('./staff/Assistant'));

const S = (el: React.ReactNode) => <Suspense fallback={<Spinner />}>{el}</Suspense>;

const router = createBrowserRouter([
  { path: '/', element: <Home /> },
  { path: '/b/:slug', element: <BusinessPage /> },
  { path: '/b/:slug/book', element: <BookPage /> },
  { path: '/t/:pid', element: <TokenPage /> },
  { path: '/a/:pid', element: <AppointmentPage /> },
  { path: '/display/:slug', element: S(<Display />) },
  { path: '/login', element: S(<Login />) },
  { path: '/setup', element: S(<Setup />) },
  {
    path: '/app', element: S(<Shell />), children: [
      { index: true, element: S(<Dashboard />) },
      { path: 'queue', element: S(<Queue />) },
      { path: 'counter', element: S(<Counter />) },
      { path: 'appointments', element: S(<Appointments />) },
      { path: 'analytics', element: S(<Analytics />) },
      { path: 'settings', element: S(<Settings />) },
      { path: 'audit', element: S(<Audit />) },
      { path: 'assistant', element: S(<Assistant />) },
    ],
  },
  { path: '*', element: <div className="p-10 text-center"><p className="text-lg font-medium">Page not found</p><a className="text-brand-700 underline" href="/">Go home</a></div> },
]);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
    <Toaster />
  </StrictMode>,
);

// After an upgrade, an open tab may ask for chunks that no longer exist: reload once to get the new build.
window.addEventListener('vite:preloadError', () => {
  if (!sessionStorage.getItem('ql_reloaded')) { sessionStorage.setItem('ql_reloaded', '1'); location.reload(); }
});

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
