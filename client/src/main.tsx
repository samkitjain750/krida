import { StrictMode, lazy, Suspense, useEffect, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { Toaster } from 'sonner';
import './index.css';
import { Loader2 } from 'lucide-react';
// The landing and join pages are in the main bundle so a phone that scans the QR code gets them in one
// request. The live game screens (sockets, confetti) are split out; Join prefetches Play while idle.
import WelcomePage from './pages/Welcome';
import JoinPage from './pages/Join';
import NotFoundPage from './pages/NotFound';
const PlayPage = lazy(() => import('./pages/Play'));
const HostLoginPage = lazy(() => import('./pages/HostLogin'));
const HostSignupPage = lazy(() => import('./pages/HostSignup'));
const HostHomePage = lazy(() => import('./pages/HostHome'));
const AdminHomePage = lazy(() => import('./pages/AdminHome'));
// Visual test bench: development builds only (the import is dropped from production bundles).
const DemoPage = import.meta.env.DEV ? lazy(() => import('./pages/Demo')) : null;
const HostGamePage = lazy(() => import('./pages/HostGame'));
const TvPage = lazy(() => import('./pages/Tv'));
const MafiaJoinPage = lazy(() => import('./mafia/MafiaJoin'));
const MafiaPlayPage = lazy(() => import('./mafia/MafiaPlay'));
const MafiaHostHomePage = lazy(() => import('./mafia/MafiaHostHome'));
const MafiaGodPage = lazy(() => import('./mafia/MafiaGod'));
const NpatJoinPage = lazy(() => import('./npat/NpatJoin'));
const NpatPlayPage = lazy(() => import('./npat/NpatPlay'));
const NpatHostHomePage = lazy(() => import('./npat/NpatHostHome'));
const NpatHostGamePage = lazy(() => import('./npat/NpatHostGame'));
const OchoJoinPage = lazy(() => import('./ocho/OchoJoin'));
const OchoPlayPage = lazy(() => import('./ocho/OchoPlay'));
const OchoHostHomePage = lazy(() => import('./ocho/OchoHostHome'));
const OchoHostGamePage = lazy(() => import('./ocho/OchoHostGame'));

const APP = 'Krida';

/** Sets the browser tab title for a route and renders the page (lazy pages get a themed loader). */
function Page({ title, children }: { title: string; children: ReactNode }) {
  useEffect(() => { document.title = title === APP ? `${APP} – Play together online` : `${title} · ${APP}`; }, [title]);
  return <Suspense fallback={<PageLoader />}>{children}</Suspense>;
}

function PageLoader() {
  return (
    <main className="grid min-h-dvh place-items-center bg-navy-950 text-white" aria-busy="true">
      <div className="flex flex-col items-center gap-3">
        <Loader2 className="size-10 animate-spin text-gold-400" />
        <span className="text-sm uppercase tracking-[0.3em] text-gold-300/80">Loading…</span>
      </div>
    </main>
  );
}

/** Old Bingo list/game URLs → `/host/bingo…`, keeping query strings (`?id=`). */
function HostBingoLegacyRedirect({ to }: { to: string }) {
  const { search } = useLocation();
  const { id } = useParams();
  if (to.includes(':id')) return <Navigate to={id ? `/host/bingo/${id}${search}` : `/host/bingo${search}`} replace />;
  return <Navigate to={`${to}${search}`} replace />;
}

/** Old `/host/kart…` URLs → `/host/ocho…`. */
function OchoHostLegacyRedirect() {
  const { search } = useLocation();
  const { id } = useParams();
  return <Navigate to={id ? `/host/ocho/${id}${search}` : `/host/ocho${search}`} replace />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Page title="Krida"><WelcomePage /></Page>} />
        <Route path="/join" element={<Page title="Join Bingo"><JoinPage /></Page>} />
        <Route path="/recover" element={<Navigate to="/join" replace />} />
        <Route path="/play" element={<Page title="My Bingo ticket"><PlayPage /></Page>} />
        <Route path="/admin/login" element={<Page title="Admin sign in"><HostLoginPage /></Page>} />
        <Route path="/admin/signup" element={<Page title="Create host account"><HostSignupPage /></Page>} />
        <Route path="/admin" element={<Page title="Admin"><AdminHomePage /></Page>} />
        {DemoPage && <Route path="/admin/demo" element={<Page title="Test visuals"><DemoPage /></Page>} />}
        {/* Old admin URLs */}
        <Route path="/host/login" element={<Navigate to="/admin/login" replace />} />
        <Route path="/host/signup" element={<Navigate to="/admin/signup" replace />} />
        <Route path="/host" element={<Navigate to="/admin" replace />} />
        {DemoPage && <Route path="/host/demo" element={<Navigate to="/admin/demo" replace />} />}
        <Route path="/host/bingo" element={<Page title="Host – Bingo games"><HostHomePage /></Page>} />
        {/* Query-string forms (/host/bingo/game?id=, /tv?t=, …) are what the app links to: they work on a plain static host
            without an SPA fallback. The older path forms keep working where the server falls back to index.html. */}
        <Route path="/host/bingo/game" element={<Page title="Host – Bingo game"><HostGamePage /></Page>} />
        <Route path="/host/bingo/:id" element={<Page title="Host – Bingo game"><HostGamePage /></Page>} />
        <Route path="/host/game" element={<HostBingoLegacyRedirect to="/host/bingo/game" />} />
        <Route path="/host/games/:id" element={<HostBingoLegacyRedirect to="/host/bingo/:id" />} />
        <Route path="/tv" element={<Page title="Bingo TV"><TvPage /></Page>} />
        <Route path="/tv/:token" element={<Page title="Bingo TV"><TvPage /></Page>} />
        <Route path="/mafia" element={<Navigate to="/" replace />} />
        <Route path="/mafia/join" element={<Page title="Join Mafia"><MafiaJoinPage /></Page>} />
        <Route path="/mafia/play" element={<Page title="Mafia – my role"><MafiaPlayPage /></Page>} />
        <Route path="/host/mafia" element={<Page title="Host – Mafia games"><MafiaHostHomePage /></Page>} />
        <Route path="/host/mafia/game" element={<Page title="God mode"><MafiaGodPage /></Page>} />
        <Route path="/host/mafia/:id" element={<Page title="God mode"><MafiaGodPage /></Page>} />
        <Route path="/npat/join" element={<Page title="Join NPAT"><NpatJoinPage /></Page>} />
        <Route path="/npat/play" element={<Page title="NPAT"><NpatPlayPage /></Page>} />
        <Route path="/host/npat" element={<Page title="Host – NPAT"><NpatHostHomePage /></Page>} />
        <Route path="/host/npat/game" element={<Page title="Host – NPAT game"><NpatHostGamePage /></Page>} />
        <Route path="/host/npat/:id" element={<Page title="Host – NPAT game"><NpatHostGamePage /></Page>} />
        <Route path="/ocho/join" element={<Page title="Join Ocho"><OchoJoinPage /></Page>} />
        <Route path="/ocho/play" element={<Page title="Ocho"><OchoPlayPage /></Page>} />
        <Route path="/host/ocho" element={<Page title="Host – Ocho"><OchoHostHomePage /></Page>} />
        <Route path="/host/ocho/game" element={<Page title="Host – Ocho game"><OchoHostGamePage /></Page>} />
        <Route path="/host/ocho/:id" element={<Page title="Host – Ocho game"><OchoHostGamePage /></Page>} />
        {/* Legacy /kart URLs */}
        <Route path="/kart/join" element={<HostBingoLegacyRedirect to="/ocho/join" />} />
        <Route path="/kart/play" element={<HostBingoLegacyRedirect to="/ocho/play" />} />
        <Route path="/host/kart" element={<HostBingoLegacyRedirect to="/host/ocho" />} />
        <Route path="/host/kart/game" element={<HostBingoLegacyRedirect to="/host/ocho/game" />} />
        <Route path="/host/kart/:id" element={<OchoHostLegacyRedirect />} />
        <Route path="*" element={<Page title="Page not found"><NotFoundPage /></Page>} />
      </Routes>
    </BrowserRouter>
    <Toaster position="top-center" richColors toastOptions={{ style: { fontSize: '17px' } }} />
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
}
