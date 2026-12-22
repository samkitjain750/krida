import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { TableFallback } from './TableFallback';
import type { TableGames } from './tableTypes';
import { cn } from '@/lib/utils';

/**
 * Decide once whether this device gets the live 3D table. Off for: reduced motion, data saver, low
 * memory / few cores, no WebGL. `?lite=1` forces the still picture, `?3d=1` forces 3D (for testing).
 */
function want3D(): boolean {
  if (typeof window === 'undefined') return false;
  const q = new URLSearchParams(window.location.search);
  if (q.get('lite') === '1') return false;
  if (q.get('3d') === '1') return true;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  if (nav.connection?.saveData) return false;
  if ((nav.deviceMemory ?? 8) <= 2) return false;
  if ((nav.hardwareConcurrency ?? 8) <= 2) return false;
  try {
    const c = document.createElement('canvas');
    if (!(c.getContext('webgl2') || c.getContext('webgl'))) return false;
  } catch { return false; }
  return true;
}

const loadScene = () =>
  import('./TableScene3D').catch((err) => {
    console.warn('[table] 3D scene unavailable, using still picture', err);
    return {
      default: function TableSceneLoadError(): never {
        throw err instanceof Error ? err : new Error('3D scene unavailable');
      },
    };
  });

/** Kick off the three.js chunk as soon as this module loads (homepage always mounts TableHero). */
const scenePrefetch = typeof window !== 'undefined' && want3D() ? loadScene() : null;

const TableScene3D = lazy(() => scenePrefetch ?? loadScene());

class SceneErrorBoundary extends Component<{ onError: () => void; children: ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  componentDidCatch() { this.props.onError(); }
  render() { return this.state.bad ? null : this.props.children; }
}

export function TableHero({ games, className }: { games: TableGames; className?: string }) {
  const [use3d] = useState(() => want3D());
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!use3d || ready || failed) return;
    const t = window.setTimeout(() => setFailed(true), 8000);
    return () => clearTimeout(t);
  }, [use3d, ready, failed]);

  const show3d = use3d && !failed;
  const showFallback = !use3d || failed;

  return (
    <div className={cn('kt-stage', className)}>
      <div aria-hidden="true" className="kt-spot pointer-events-none absolute inset-0" />
      {showFallback && (
        <div className="absolute inset-0">
          <TableFallback games={games} />
        </div>
      )}
      {show3d && (
        <Suspense fallback={null}>
          <SceneErrorBoundary onError={() => setFailed(true)}>
            <div className={cn('absolute inset-0 transition-opacity duration-500 ease-out', ready ? 'opacity-100' : 'opacity-0')}>
              <TableScene3D games={games} onReady={() => setReady(true)} />
            </div>
          </SceneErrorBoundary>
        </Suspense>
      )}
    </div>
  );
}
