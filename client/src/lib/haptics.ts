/** Short vibration patterns for phone cues. A no-op where vibration isn't supported (e.g. iPhone Safari) or blocked. */
export const VIBES = {
  turn: [120, 80, 120],
  win: [200, 100, 200, 100, 400],
  eliminated: [500],
  call: [60],
} as const;

export function vibrate(kind: keyof typeof VIBES) {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    // Browsers ignore vibrate() before the first user interaction; that's fine.
    if ('userActivation' in navigator && !(navigator as Navigator & { userActivation: { hasBeenActive: boolean } }).userActivation.hasBeenActive) return;
    navigator.vibrate(VIBES[kind] as unknown as number[]);
  } catch { /* ignore */ }
}
