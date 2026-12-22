import { useEffect } from 'react';

type Sentinel = { released: boolean; release: () => Promise<void>; addEventListener?: (t: string, f: () => void) => void };

/**
 * Keeps the screen on while `active` (player phones between calls, Mafia nights, TV screens).
 * Uses the Screen Wake Lock API where the browser supports it (Chrome/Android, Safari 16.4+).
 * The browser drops the lock when the tab is hidden, so it is re-acquired on `visibilitychange`.
 * Unsupported browsers or a refused request are silently ignored: the game still works.
 */
export function useWakeLock(active = true) {
  useEffect(() => {
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Sentinel> } }).wakeLock;
    if (!active || !wl) return;
    let sentinel: Sentinel | null = null;
    let stopped = false;
    const acquire = async () => {
      if (stopped || document.visibilityState !== 'visible' || (sentinel && !sentinel.released)) return;
      try {
        const s = await wl.request('screen');
        if (stopped) { void s.release().catch(() => undefined); return; }
        sentinel = s;
      } catch { /* not allowed (e.g. low battery, no user gesture yet, insecure context) */ }
    };
    const onVisible = () => { if (document.visibilityState === 'visible') void acquire(); };
    // Some browsers only grant it after a user gesture: retry on the first tap too.
    const onTap = () => void acquire();
    void acquire();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pointerdown', onTap, { passive: true });
    return () => {
      stopped = true;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pointerdown', onTap);
      if (sentinel && !sentinel.released) void sentinel.release().catch(() => undefined);
    };
  }, [active]);
}
