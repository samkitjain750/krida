/**
 * Pure countdown maths, shared by every timer in the app (and unit-tested from the server suite).
 *
 * The server sends `remainingMs` (already frozen while paused and capped at the configured length),
 * so phones never depend on their own clock or time zone. The client only measures the time elapsed
 * since it received the value, with the monotonic performance clock.
 */
export function secondsLeft(remainingMs: number | null | undefined, receivedAt: number, now: number, paused: boolean, totalMs?: number | null): number | null {
  if (remainingMs === null || remainingMs === undefined || !Number.isFinite(remainingMs)) return null;
  const elapsed = paused ? 0 : Math.max(0, now - receivedAt);
  let ms = remainingMs - elapsed;
  if (totalMs && totalMs > 0) ms = Math.min(ms, totalMs);
  return Math.max(0, Math.ceil(ms / 1000));
}

/** 2:05, 0:09, 59:59 – and 1:02:03 only from one hour up. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
