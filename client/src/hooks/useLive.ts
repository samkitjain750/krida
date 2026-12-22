import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { API_ORIGIN, ApiError } from '@/lib/api';

type Handler = (event: string, payload: any) => void;

/** Coalescing window for socket bursts: one action often emits 2–3 events. */
const DEBOUNCE_MS = 40;
/** …but never hold an update back longer than this, even under a steady stream of events. */
const MAX_WAIT_MS = 150;

/**
 * Loads state from the REST API (the database is the source of truth) and keeps it fresh
 * via Socket.IO pushes. On every (re)connect, tab focus, or network "online" event the full
 * state is re-fetched, so nothing is lost after a network drop.
 *
 * Cheap on phones: bursts of events collapse into one fetch (at most one in flight, one queued),
 * and an unchanged response does not re-render anything.
 */
export function useLive<T>(opts: { fetcher: () => Promise<T>; auth: Record<string, unknown> | null; events: string[]; onEvent?: Handler; pollMs?: number }) {
  const [data, setDataState] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(true);
  const fetcherRef = useRef(opts.fetcher);
  fetcherRef.current = opts.fetcher;
  const onEventRef = useRef(opts.onEvent);
  onEventRef.current = opts.onEvent;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstQueuedAt = useRef(0);
  const inflight = useRef(false);
  const again = useRef(false);
  const lastJson = useRef('');

  const setData = useCallback((v: T | null | ((prev: T | null) => T | null)) => { lastJson.current = ''; setDataState(v as any); }, []);

  const refresh = useCallback(async () => {
    if (inflight.current) { again.current = true; return; }
    inflight.current = true;
    try {
      const d = await fetcherRef.current();
      const json = JSON.stringify(d, (k, v) => (k === 'serverNow' ? undefined : v)); // the clock alone is not a change
      if (json !== lastJson.current) { lastJson.current = json; setDataState(d); }
      setError(null);
    } catch (e) {
      if (e instanceof ApiError) setError(e);
    } finally {
      inflight.current = false;
      setLoading(false);
      if (again.current) { again.current = false; void refresh(); }
    }
  }, []);

  const scheduleRefresh = useCallback((ms = DEBOUNCE_MS) => {
    const now = performance.now();
    if (!timer.current) firstQueuedAt.current = now;
    else clearTimeout(timer.current);
    const wait = Math.max(0, Math.min(ms, firstQueuedAt.current + MAX_WAIT_MS - now));
    timer.current = setTimeout(() => { timer.current = null; void refresh(); }, wait);
  }, [refresh]);

  const authKey = JSON.stringify(opts.auth);
  const eventsKey = opts.events.join(',');

  useEffect(() => {
    void refresh();
    if (!opts.auth) return;
    const socketOpts = {
      path: '/socket.io', auth: opts.auth, withCredentials: true,
      transports: ['websocket', 'polling'], // WebSocket first; long-polling only if a network blocks it
      reconnectionDelay: 800, reconnectionDelayMax: 5000,
    };
    const socket: Socket = API_ORIGIN ? io(API_ORIGIN, socketOpts) : io(socketOpts);
    socket.on('connect', () => { setConnected(true); scheduleRefresh(0); });
    socket.on('disconnect', () => setConnected(false));
    socket.on('connect_error', () => setConnected(false));
    for (const ev of opts.events) {
      socket.on(ev, (payload: unknown) => { onEventRef.current?.(ev, payload); scheduleRefresh(); });
    }
    const onOnline = () => { scheduleRefresh(0); if (!socket.connected) socket.connect(); };
    const onVis = () => { if (document.visibilityState === 'visible') onOnline(); };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVis);
    // Safety net only (sockets carry the updates); skipped while the tab is in the background.
    const poll = setInterval(() => { if (document.visibilityState === 'visible') scheduleRefresh(0); }, opts.pollMs ?? 20000);
    return () => {
      socket.close();
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVis);
      clearInterval(poll);
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authKey, eventsKey]);

  return { data, setData, error, connected, loading, refresh };
}
